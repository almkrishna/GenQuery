"""Loads config/settings.yaml, config/prompts.yaml and .env into one Settings object."""

from __future__ import annotations

import os
from pathlib import Path

import yaml
from dotenv import load_dotenv
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parents[2]


class AppSettings(BaseModel):
    name: str = "GenQuery"
    tagline: str = "Ask your data anything"
    host: str = "127.0.0.1"
    port: int = 8000
    open_browser: bool = True


class AuthSettings(BaseModel):
    allow_signup: bool = True
    session_days: int = 30


class LLMSettings(BaseModel):
    provider: str = "gemini"
    model: str = "gemini-3.5-flash-lite"
    api_key_env: str = "GEMINI_API_KEY"
    timeout_seconds: int = 60
    max_sql_retries: int = 1
    summarize_results: bool = True
    history_turns: int = 4


class StorageSettings(BaseModel):
    database_url: str = "sqlite:///data/genquery.db"


class DataSettings(BaseModel):
    dir: str = "data"
    max_upload_mb: int = 100
    allowed_extensions: list[str] = [".csv", ".tsv", ".xlsx", ".parquet"]


class QuerySettings(BaseModel):
    max_result_rows: int = 1000
    timeout_seconds: int = 30
    summary_sample_rows: int = 30
    export_max_rows: int = 100_000


class MetadataSettings(BaseModel):
    ai_descriptions: bool = True
    sample_values_per_column: int = 5
    suggested_questions: int = 4


class Settings(BaseModel):
    root: Path = ROOT
    app: AppSettings = AppSettings()
    auth: AuthSettings = AuthSettings()
    llm: LLMSettings = LLMSettings()
    storage: StorageSettings = StorageSettings()
    data: DataSettings = DataSettings()
    query: QuerySettings = QuerySettings()
    metadata: MetadataSettings = MetadataSettings()
    prompts: dict[str, str] = {}
    api_key: str | None = None

    @property
    def data_dir(self) -> Path:
        path = Path(self.data.dir)
        return path if path.is_absolute() else self.root / path

    @property
    def upload_dir(self) -> Path:
        """Holds one folder of data files per person."""
        return self.data_dir / "uploads"

    @property
    def tables_dir(self) -> Path:
        """Holds one DuckDB file per person."""
        return self.data_dir / "tables"

    @property
    def sample_dir(self) -> Path:
        return self.root / "sample_data"

    @property
    def frontend_dist(self) -> Path:
        return self.root / "frontend" / "dist"

    @property
    def database_url(self) -> str:
        """The SQLAlchemy URL, with a relative SQLite path resolved against the project root."""
        url = self.storage.database_url
        prefix = "sqlite:///"
        if url.startswith(prefix) and not url.startswith(prefix + "/"):
            path = Path(url[len(prefix):])
            if not path.is_absolute():
                path = self.root / path
            return prefix + path.as_posix()
        return url

    @property
    def allowed_extensions(self) -> set[str]:
        return {ext.lower() if ext.startswith(".") else f".{ext.lower()}" for ext in self.data.allowed_extensions}

    def prompt(self, name: str, **values: object) -> str:
        """Returns a prompt from prompts.yaml with its {{placeholders}} filled in."""
        text = self.prompts[name]
        values.setdefault("app_name", self.app.name)
        for key, value in values.items():
            text = text.replace("{{" + key + "}}", str(value))
        return text.strip()


def _read_yaml(path: Path) -> dict:
    if not path.exists():
        return {}
    with path.open(encoding="utf-8") as handle:
        return yaml.safe_load(handle) or {}


def load_settings(root: Path = ROOT) -> Settings:
    load_dotenv(root / ".env")
    raw = _read_yaml(root / "config" / "settings.yaml")
    prompts = _read_yaml(root / "config" / "prompts.yaml")
    settings = Settings(root=root, prompts=prompts, **raw)
    key = os.environ.get(settings.llm.api_key_env, "").strip()
    settings.api_key = key or None
    return settings
