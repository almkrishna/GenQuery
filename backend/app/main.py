"""Builds the FastAPI app: the JSON API under /api and the built frontend at /."""

from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .assistant import Assistant, AssistantError
from .catalog import Catalog, CatalogError
from .config import Settings, load_settings
from .engine import QueryEngine, QueryError
from .llm import LLMProvider, build_llm
from .storage import Database

logger = logging.getLogger("genquery")

_BUILD_HINT = """<!doctype html><meta charset="utf-8"><title>{name}</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.6">
<h1>{name} is running</h1>
<p>The interface has not been built yet. In a terminal, run:</p>
<pre>cd frontend
npm install
npm run build</pre>
<p>then reload this page. The API is available under <a href="/api/docs">/api/docs</a>.</p>"""


class AskRequest(BaseModel):
    question: str
    conversation_id: int | None = None


class RunRequest(BaseModel):
    sql: str


def create_app(settings: Settings | None = None, llm: LLMProvider | None = None) -> FastAPI:
    """Creates the app. Pass llm to replace the provider built from settings (used in tests)."""
    settings = settings or load_settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)

    db = Database(settings.database_url)
    engine = QueryEngine(settings.duckdb_path)
    provider = llm or build_llm(settings)
    catalog = Catalog(settings, db, engine, provider)
    assistant = Assistant(settings, db, engine, catalog, provider)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        engine.close()
        db.close()

    app = FastAPI(title=settings.app.name, lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.include_router(_api(settings, catalog, assistant, engine, provider))
    _mount_frontend(app, settings)
    return app


def _api(
    settings: Settings,
    catalog: Catalog,
    assistant: Assistant,
    engine: QueryEngine,
    provider: LLMProvider | None,
) -> APIRouter:
    router = APIRouter(prefix="/api")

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

    # ----- files ------------------------------------------------------------------

    @router.get("/datasets")
    def list_datasets() -> list[dict]:
        return catalog.list()

    @router.post("/datasets/upload")
    def upload(files: list[UploadFile] = File(...)) -> dict:
        return catalog.add_files([(upload.filename or "", upload.file) for upload in files])

    @router.post("/datasets/samples")
    def load_samples() -> dict:
        try:
            return catalog.add_samples()
        except CatalogError as error:
            raise HTTPException(400, str(error)) from error

    @router.post("/datasets/sync")
    def sync() -> dict:
        return catalog.sync()

    @router.delete("/datasets/file")
    def delete_file(filename: str = Query(...)) -> dict:
        if not catalog.delete_file(filename):
            raise HTTPException(404, "That file is not in the workspace.")
        return {"datasets": catalog.list()}

    @router.get("/datasets/{dataset_id}/preview")
    def preview(dataset_id: int, limit: int = Query(50, ge=1, le=500)) -> dict:
        dataset = catalog.get(dataset_id)
        if dataset is None:
            raise HTTPException(404, "That table no longer exists.")
        try:
            result = engine.preview(dataset["table_name"], limit)
        except QueryError as error:
            raise HTTPException(400, str(error)) from error
        return {"columns": result.columns, "rows": result.rows}

    # ----- chat -------------------------------------------------------------------

    @router.get("/conversations")
    def list_conversations() -> list[dict]:
        return assistant.conversations()

    @router.get("/conversations/{conversation_id}")
    def get_conversation(conversation_id: int) -> dict:
        conversation = assistant.conversation(conversation_id)
        if conversation is None:
            raise HTTPException(404, "That chat no longer exists.")
        return conversation

    @router.delete("/conversations/{conversation_id}")
    def delete_conversation(conversation_id: int) -> dict:
        if not assistant.delete_conversation(conversation_id):
            raise HTTPException(404, "That chat no longer exists.")
        return {"ok": True}

    @router.post("/chat")
    def chat(body: AskRequest) -> StreamingResponse:
        if not body.question.strip():
            raise HTTPException(400, "Type a question first.")

        def events():
            try:
                for event in assistant.ask(body.question, body.conversation_id):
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
    def run_edited(message_id: int, body: RunRequest) -> dict:
        try:
            return assistant.rerun(message_id, body.sql)
        except AssistantError as error:
            raise HTTPException(400, str(error)) from error

    @router.get("/messages/{message_id}/export")
    def export(message_id: int) -> Response:
        try:
            filename, text = assistant.export_csv(message_id)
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
