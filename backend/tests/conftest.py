"""Shared test setup: a throwaway workspace and a scripted stand-in for the AI model."""

from __future__ import annotations

import re
import time

import pytest
from fastapi.testclient import TestClient

from backend.app import auth, catalog
from backend.app.assistant import ChartPlan, SqlPlan
from backend.app.config import load_settings
from backend.app.llm import LLMError
from backend.app.main import create_app


class StubLLM:
    """Returns queued SQL plans and canned text instead of calling a real model."""

    name = "stub"
    model = "stub-model"

    def __init__(self):
        self.plans: list[SqlPlan | Exception] = []
        self.calls: list[tuple[str, str]] = []
        self.fail_summary = False

    def queue(self, sql: str = "", action: str = "query", message: str = "", chart: tuple = ("bar", "", [])):
        chart_type, x, y = chart
        self.plans.append(
            SqlPlan(
                action=action,
                sql=sql,
                explanation="Test plan.",
                message=message,
                chart=ChartPlan(type=chart_type, x=x, y=y, title="Test chart"),
            )
        )

    def generate_json(self, system, prompt, schema):
        self.calls.append((schema.__name__, prompt))
        if schema.__name__ == "CatalogDocs":
            tables = re.findall(r'^Table "([^"]+)"', prompt, flags=re.MULTILINE)
            return schema.model_validate(
                {
                    "tables": [
                        {
                            "table": table,
                            "description": f"Rows of {table}.",
                            "columns": [],
                            "suggested_questions": [f"How many rows are in {table}?"],
                        }
                        for table in tables
                    ]
                }
            )
        plan = self.plans.pop(0)
        if isinstance(plan, Exception):
            raise plan
        return plan

    def stream_text(self, system, prompt):
        self.calls.append(("summary", prompt))
        if self.fail_summary:
            raise LLMError("quota used up", kind="rate_limit")
        yield "Here is "
        yield "the answer."


def make_settings(tmp_path):
    settings = load_settings()
    settings.data.dir = str(tmp_path / "data")
    settings.storage.database_url = f"sqlite:///{(tmp_path / 'app.db').as_posix()}"
    settings.api_key = None
    return settings


PASSWORD = "correct horse"


def sign_up(client, username, password=PASSWORD):
    """Creates an account; the client stays signed in as that person."""
    response = client.post("/api/auth/signup", json={"username": username, "password": password})
    assert response.status_code == 200, response.text
    return client


def wait_for_folder(client, timeout=15):
    """Asks for the folder, as the interface keeps doing, until nothing in it is loading."""
    deadline = time.monotonic() + timeout
    while True:
        files = {file["filename"]: file for file in client.get("/api/files").json()["files"]}
        if all(file["status"] != "loading" for file in files.values()):
            return files
        assert time.monotonic() < deadline, files
        time.sleep(0.02)


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    """Hashing passwords is slow on purpose, and new files are left alone for a moment. Tests need neither."""
    monkeypatch.setattr(auth, "_SCRYPT_COST", {"n": 2, "r": 8, "p": 1})
    monkeypatch.setattr(catalog, "_SETTLE_SECONDS", 0)


@pytest.fixture
def llm():
    return StubLLM()


@pytest.fixture
def app(tmp_path, llm):
    return create_app(make_settings(tmp_path), llm=llm)


@pytest.fixture
def client(app):
    """A browser signed in as Ana, the first person to open the app."""
    with TestClient(app) as test_client:
        yield sign_up(test_client, "Ana")


@pytest.fixture
def client_without_ai(tmp_path):
    with TestClient(create_app(make_settings(tmp_path / "no-ai"))) as test_client:
        yield sign_up(test_client, "Ana")
