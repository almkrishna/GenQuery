"""Builds the FastAPI app: the JSON API under /api and the built frontend at /."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .assistant import AssistantError
from .auth import Accounts, AuthError
from .catalog import CatalogError
from .config import Settings, load_settings
from .engine import QueryError
from .explore import column_charts
from .llm import LLMProvider, build_llm
from .storage import Database
from .workspace import Workspace, Workspaces

logger = logging.getLogger("genquery")

COOKIE = "genquery_session"

_BUILD_HINT = """<!doctype html><meta charset="utf-8"><title>{name}</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.6">
<h1>{name} is running</h1>
<p>The interface has not been built yet. In a terminal, run:</p>
<pre>cd frontend
npm install
npm run build</pre>
<p>then reload this page. The API is available under <a href="/api/docs">/api/docs</a>.</p>"""


class Credentials(BaseModel):
    username: str
    password: str


class AskRequest(BaseModel):
    question: str
    conversation_id: int | None = None


class RunRequest(BaseModel):
    sql: str


class PinRequest(BaseModel):
    pinned: bool


class RenameRequest(BaseModel):
    title: str


def create_app(settings: Settings | None = None, llm: LLMProvider | None = None) -> FastAPI:
    """Creates the app. Pass llm to replace the provider built from settings (used in tests)."""
    settings = settings or load_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)

    db = Database(settings.database_url)
    provider = llm or build_llm(settings)
    accounts = Accounts(settings, db)
    workspaces = Workspaces(settings, db, provider)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        workspaces.close()
        db.close()

    app = FastAPI(title=settings.app.name, lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.include_router(_api(settings, accounts, workspaces, provider))
    _mount_frontend(app, settings)
    return app


def _refuse_other_sites(request: Request) -> None:
    """Stops other pages open in the same browser from making changes with this person's cookie."""
    if request.method != "GET" and request.headers.get("sec-fetch-site") in ("cross-site", "same-site"):
        raise HTTPException(403, "This request came from another site.")


def _api(
    settings: Settings, accounts: Accounts, workspaces: Workspaces, provider: LLMProvider | None
) -> APIRouter:
    router = APIRouter(prefix="/api", dependencies=[Depends(_refuse_other_sites)])

    def workspace(request: Request) -> Workspace:
        """The workspace of whoever is signed in. Every route that touches data asks for it."""
        user = accounts.who(request.cookies.get(COOKIE))
        if user is None:
            raise HTTPException(401, "Sign in to continue.")
        return workspaces.of(user)

    signed_in = Depends(workspace)

    @router.get("/config")
    def get_config() -> dict:
        samples = settings.sample_dir
        return {
            "name": settings.app.name,
            "tagline": settings.app.tagline,
            "llm": {
                "provider": settings.llm.provider,
                "model": settings.llm.model,
                "configured": provider is not None,
            },
            "limits": {
                "max_upload_mb": settings.data.max_upload_mb,
                "allowed_extensions": sorted(settings.allowed_extensions),
                "max_result_rows": settings.query.max_result_rows,
            },
            "has_samples": samples.exists()
            and any(path.suffix.lower() in settings.allowed_extensions for path in samples.iterdir()),
        }

    # ----- accounts ---------------------------------------------------------------

    def session_state(user: dict | None) -> dict:
        return {
            "user": {"id": user["id"], "username": user["username"]} if user else None,
            "first_run": not accounts.any(),
            "allow_signup": accounts.open_to_new,
        }

    def sign_browser_in(request: Request, response: Response, user: dict) -> dict:
        response.set_cookie(
            COOKIE,
            accounts.remember(user["id"]),
            max_age=settings.auth.session_days * 24 * 60 * 60,
            httponly=True,
            samesite="lax",
            secure=request.url.scheme == "https",
        )
        return session_state(user)

    @router.get("/auth/session")
    def get_session(request: Request) -> dict:
        return session_state(accounts.who(request.cookies.get(COOKIE)))

    @router.post("/auth/signup")
    def sign_up(body: Credentials, request: Request, response: Response) -> dict:
        try:
            user, first = accounts.sign_up(body.username, body.password)
        except AuthError as error:
            raise HTTPException(error.status, str(error)) from error
        if first:
            workspaces.adopt(user)
        return sign_browser_in(request, response, user)

    @router.post("/auth/login")
    def sign_in(body: Credentials, request: Request, response: Response) -> dict:
        try:
            user = accounts.sign_in(body.username, body.password)
        except AuthError as error:
            raise HTTPException(error.status, str(error)) from error
        return sign_browser_in(request, response, user)

    @router.post("/auth/logout")
    def sign_out(request: Request, response: Response) -> dict:
        accounts.forget(request.cookies.get(COOKIE))
        response.delete_cookie(COOKIE)
        return session_state(None)

    # ----- files ------------------------------------------------------------------

    @router.get("/files")
    def list_files(request: Request, space: Workspace = signed_in) -> dict:
        folder = space.catalog.folder
        # The full path helps on the computer that runs the app. Elsewhere it means nothing.
        local = request.client is not None and request.client.host in ("127.0.0.1", "::1")
        shown = folder if local else folder.relative_to(settings.data_dir.parent)
        return {"folder": str(shown), **space.catalog.files()}

    @router.get("/datasets")
    def list_datasets(space: Workspace = signed_in) -> list[dict]:
        return space.catalog.list()

    @router.post("/datasets/upload")
    def upload(files: list[UploadFile] = File(...), space: Workspace = signed_in) -> dict:
        return space.catalog.add_files([(upload.filename or "", upload.file) for upload in files])

    @router.post("/datasets/samples")
    def load_samples(space: Workspace = signed_in) -> dict:
        try:
            return space.catalog.add_samples()
        except CatalogError as error:
            raise HTTPException(400, str(error)) from error

    @router.post("/datasets/sync")
    def sync(space: Workspace = signed_in) -> dict:
        return space.catalog.sync()

    @router.delete("/datasets/file")
    def delete_file(filename: str = Query(...), space: Workspace = signed_in) -> dict:
        try:
            deleted = space.catalog.delete_file(filename)
        except CatalogError as error:
            raise HTTPException(409, str(error)) from error
        if not deleted:
            raise HTTPException(404, "That file is not in the workspace.")
        return {"datasets": space.catalog.list()}

    @router.get("/datasets/{dataset_id}/preview")
    def preview(dataset_id: int, limit: int = Query(50, ge=1, le=500), space: Workspace = signed_in) -> dict:
        dataset = space.catalog.get(dataset_id)
        if dataset is None:
            raise HTTPException(404, "That table no longer exists.")
        try:
            result = space.engine.preview(dataset["table_name"], limit)
        except QueryError as error:
            raise HTTPException(400, str(error)) from error
        return {"columns": result.columns, "rows": result.rows}

    @router.get("/datasets/{dataset_id}/charts")
    def charts(dataset_id: int, space: Workspace = signed_in) -> dict:
        dataset = space.catalog.get(dataset_id)
        if dataset is None:
            raise HTTPException(404, "That table no longer exists.")
        return column_charts(space.engine, dataset, settings.query.timeout_seconds)

    # ----- chat -------------------------------------------------------------------

    @router.get("/conversations")
    def list_conversations(search: str = "", space: Workspace = signed_in) -> list[dict]:
        return space.assistant.conversations(search)

    @router.get("/conversations/{conversation_id}")
    def get_conversation(conversation_id: int, space: Workspace = signed_in) -> dict:
        conversation = space.assistant.conversation(conversation_id)
        if conversation is None:
            raise HTTPException(404, "That chat no longer exists.")
        return conversation

    @router.patch("/conversations/{conversation_id}")
    def rename_conversation(conversation_id: int, body: RenameRequest, space: Workspace = signed_in) -> dict:
        try:
            conversation = space.assistant.rename_conversation(conversation_id, body.title)
        except AssistantError as error:
            raise HTTPException(400, str(error)) from error
        if conversation is None:
            raise HTTPException(404, "That chat no longer exists.")
        return conversation

    @router.delete("/conversations/{conversation_id}")
    def delete_conversation(conversation_id: int, space: Workspace = signed_in) -> dict:
        if not space.assistant.delete_conversation(conversation_id):
            raise HTTPException(404, "That chat no longer exists.")
        return {"ok": True}

    @router.post("/chat")
    def chat(body: AskRequest, space: Workspace = signed_in) -> StreamingResponse:
        if not body.question.strip():
            raise HTTPException(400, "Type a question first.")

        def events():
            try:
                for event in space.assistant.ask(body.question, body.conversation_id):
                    yield f"data: {json.dumps(event, default=str)}\n\n"
            except Exception:
                logger.exception("Answering a question failed")
                message = "Something went wrong on the server. The terminal running the app has the details."
                yield f"data: {json.dumps({'type': 'fatal', 'message': message})}\n\n"

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @router.post("/messages/{message_id}/run")
    def run_edited(message_id: int, body: RunRequest, space: Workspace = signed_in) -> dict:
        try:
            return space.assistant.rerun(message_id, body.sql)
        except AssistantError as error:
            raise HTTPException(400, str(error)) from error

    @router.post("/messages/{message_id}/refresh")
    def refresh(message_id: int, space: Workspace = signed_in) -> dict:
        try:
            return space.assistant.refresh(message_id)
        except AssistantError as error:
            raise HTTPException(400, str(error)) from error

    @router.put("/messages/{message_id}/pin")
    def pin(message_id: int, body: PinRequest, space: Workspace = signed_in) -> dict:
        try:
            return space.assistant.pin(message_id, body.pinned)
        except AssistantError as error:
            raise HTTPException(404, str(error)) from error

    @router.get("/pinned")
    def list_pinned(space: Workspace = signed_in) -> list[dict]:
        return space.assistant.pinned()

    @router.post("/pinned/refresh")
    def refresh_pinned(space: Workspace = signed_in) -> dict:
        return space.assistant.refresh_pinned()

    @router.get("/messages/{message_id}/export")
    def export(message_id: int, space: Workspace = signed_in) -> Response:
        try:
            filename, text = space.assistant.export_csv(message_id)
        except AssistantError as error:
            raise HTTPException(400, str(error)) from error
        return Response(
            "﻿" + text,  # the BOM makes Excel read the file as UTF-8
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    return router


def _mount_frontend(app: FastAPI, settings: Settings) -> None:
    dist = settings.frontend_dist.resolve()
    index = dist / "index.html"

    if not index.exists():

        @app.get("/", include_in_schema=False)
        def not_built() -> HTMLResponse:
            return HTMLResponse(_BUILD_HINT.format(name=settings.app.name))

        return

    if (dist / "assets").exists():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(404, "Not found")
        candidate = (dist / path).resolve()
        if path and candidate.is_file() and dist in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(index)  # the React app handles its own routes
