"""One workspace per person: their own folder, tables and chats."""

from __future__ import annotations

import logging
import os
import threading
from dataclasses import dataclass

from sqlalchemy import update

from .assistant import Assistant
from .catalog import Catalog
from .config import Settings
from .engine import QueryEngine
from .llm import LLMProvider
from .storage import Conversation, Database, Dataset

logger = logging.getLogger("genquery")


@dataclass
class Workspace:
    engine: QueryEngine
    catalog: Catalog
    assistant: Assistant


class Workspaces:
    def __init__(self, settings: Settings, db: Database, llm: LLMProvider | None):
        self.settings = settings
        self.db = db
        self.llm = llm
        self._open: dict[int, Workspace] = {}
        self._lock = threading.Lock()

    def of(self, user: dict) -> Workspace:
        """The person's workspace, opened on first use and kept open."""
        with self._lock:
            workspace = self._open.get(user["id"])
            if workspace is None:
                folder = self.settings.upload_dir / user["folder"]
                folder.mkdir(parents=True, exist_ok=True)
                engine = QueryEngine(self.settings.tables_dir / f"{user['folder']}.duckdb", folder)
                catalog = Catalog(self.settings, self.db, engine, self.llm, user["id"], folder)
                assistant = Assistant(self.settings, self.db, engine, catalog, self.llm, user["id"])
                workspace = self._open[user["id"]] = Workspace(engine, catalog, assistant)
            return workspace

    def close(self) -> None:
        for workspace in self._open.values():
            workspace.catalog.close()
            workspace.engine.close()

    def adopt(self, user: dict) -> None:
        """Gives the files and chats from before there were accounts to the first account."""
        with self.db.session() as session:
            for model in (Dataset, Conversation):
                session.execute(update(model).where(model.user_id.is_(None)).values(user_id=user["id"]))

        uploads = self.settings.upload_dir
        folder = uploads / user["folder"]
        folder.mkdir(parents=True, exist_ok=True)
        for path in list(uploads.iterdir()):
            if path.is_file():
                self._move(path, folder / path.name)

        # The tables move along. Were this to fail, they would be loaded again from the files.
        old, new = self.settings.data_dir / "genquery.duckdb", self.settings.tables_dir / f"{user['folder']}.duckdb"
        new.parent.mkdir(parents=True, exist_ok=True)
        if self._move(old, new):
            self._move(old.with_name(f"{old.name}.wal"), new.with_name(f"{new.name}.wal"))

    @staticmethod
    def _move(source, target) -> bool:
        if not source.exists() or target.exists():
            return False
        try:
            os.replace(source, target)
        except OSError as error:
            logger.warning("Could not move %s to %s: %s", source, target, error)
            return False
        return True
