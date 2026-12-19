"""The file catalog: uploads, deletes, and the metadata that describes each table."""

from __future__ import annotations

import os
import re
import shutil
import threading
from pathlib import Path
from typing import BinaryIO

from pydantic import BaseModel
from sqlalchemy import select

from .config import Settings
from .engine import LoadError, QueryEngine
from .llm import LLMError, LLMProvider
from .storage import Database, Dataset, utcnow

# Tables are described in batches so that one AI call covers several small files.
_MAX_COLUMNS_PER_CALL = 120
_COPY_CHUNK = 1024 * 1024


class CatalogError(Exception):
    """A catalog operation was refused. The message is safe to show."""


class ColumnDoc(BaseModel):
    name: str
    description: str


class TableDoc(BaseModel):
    table: str
    description: str
    columns: list[ColumnDoc]
    suggested_questions: list[str]


class CatalogDocs(BaseModel):
    tables: list[TableDoc]


def render_table(dataset: dict, with_descriptions: bool = True) -> str:
    """Describes one table as text for a prompt."""
    source = dataset["filename"] + (f', sheet "{dataset["sheet"]}"' if dataset.get("sheet") else "")
    lines = [f'Table "{dataset["table_name"]}": {dataset["row_count"]:,} rows, from file {source}']
    if with_descriptions and dataset.get("description"):
        lines.append(f"What it holds: {dataset['description']}")
    lines.append("Columns:")
    for column in dataset["columns"]:
        parts = []
        if with_descriptions and column.get("description"):
            parts.append(column["description"].rstrip(".") + ".")
        samples = column.get("samples") or []
        distinct = column.get("distinct_count") or 0
        if column["kind"] in ("number", "date") and column.get("min") is not None:
            text = f"Range {column['min']} to {column['max']}"
            if column.get("avg") is not None:
                text += f", average {column['avg']}"
            parts.append(text + ".")
        if samples:
            if distinct <= len(samples):
                parts.append("Values: " + ", ".join(samples) + ".")
            else:
                parts.append(f"Examples: {', '.join(samples)} ({distinct:,} distinct).")
        if column.get("null_pct"):
            parts.append(f"{column['null_pct']}% empty.")
        lines.append(f'  - "{column["name"]}" ({column["type"]}): {" ".join(parts)}'.rstrip(": "))
    return "\n".join(lines)


class Catalog:
    def __init__(self, settings: Settings, db: Database, engine: QueryEngine, llm: LLMProvider | None):
        self.settings = settings
        self.db = db
        self.engine = engine
        self.llm = llm
        self._lock = threading.Lock()  # one catalog change at a time
        settings.upload_dir.mkdir(parents=True, exist_ok=True)

    # ----- reading ----------------------------------------------------------------

    def list(self) -> list[dict]:
        with self.db.session() as session:
            rows = session.scalars(select(Dataset).order_by(Dataset.filename, Dataset.id)).all()
            return [row.to_dict() for row in rows]

    def get(self, dataset_id: int) -> dict | None:
        with self.db.session() as session:
            row = session.get(Dataset, dataset_id)
            return row.to_dict() if row else None

    def table_names(self) -> set[str]:
        return {dataset["table_name"] for dataset in self.list()}

    def schema_context(self, datasets: list[dict] | None = None) -> str:
        datasets = self.list() if datasets is None else datasets
        return "\n\n".join(render_table(dataset) for dataset in datasets)

    # ----- changing ---------------------------------------------------------------

    def add_files(self, files: list[tuple[str, BinaryIO]]) -> dict:
        """Saves uploaded files, loads them as tables and writes their metadata."""
        with self._lock:
            saved, errors = [], []
            for original_name, stream in files:
                try:
                    saved.append(self._save(original_name, stream))
                except CatalogError as error:
                    errors.append({"filename": original_name, "error": str(error)})
            loaded, load_errors, ai = self._refresh(saved, delete_failed_files=True)
            return self._report(loaded, [], errors + load_errors, ai)

    def add_samples(self) -> dict:
        """Copies the bundled sample files into the upload folder and loads them."""
        sample_dir = self.settings.sample_dir
        names = sorted(
            path.name
            for path in (sample_dir.iterdir() if sample_dir.exists() else [])
            if path.is_file() and path.suffix.lower() in self.settings.allowed_extensions
        )
        if not names:
            raise CatalogError("No sample files were found in the sample_data folder.")
        with self._lock:
            for name in names:
                self._forget(self._existing_name(name) or name)
                shutil.copyfile(sample_dir / name, self.settings.upload_dir / name)
            loaded, errors, ai = self._refresh(names)
            return self._report(loaded, [], errors, ai)

    def delete_file(self, filename: str) -> bool:
        with self._lock:
            existing = self._existing_name(filename)
            if existing is None:
                return False
            self._forget(existing, delete_file=True)
            return True

    def sync(self) -> dict:
        """Makes the catalog match the upload folder and rewrites all metadata.

        Files added to or removed from the folder by hand are picked up, every
        table is reloaded from its file, re-profiled and re-described.
        """
        with self._lock:
            on_disk = sorted(
                path.name
                for path in self.settings.upload_dir.iterdir()
                if path.is_file() and path.suffix.lower() in self.settings.allowed_extensions
            )
            registered = {dataset["filename"] for dataset in self.list()}
            removed = sorted(registered - set(on_disk))
            for filename in removed:
                self._forget(filename)
            loaded, errors, ai = self._refresh(on_disk)
            # Drop tables left behind by anything that is no longer in the catalog.
            for orphan in self.engine.table_names() - self.table_names():
                self.engine.drop_table(orphan)
            return self._report(loaded, removed, errors, ai)

    # ----- internals --------------------------------------------------------------

    def _report(self, loaded: list[str], removed: list[str], errors: list[dict], ai: dict) -> dict:
        return {"datasets": self.list(), "loaded": loaded, "removed": removed, "errors": errors, "ai": ai}

    def _clean_name(self, original: str) -> str:
        name = Path(original or "").name.strip()
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
        if not name:
            raise CatalogError("The file has no name.")
        if Path(name).suffix.lower() not in self.settings.allowed_extensions:
            supported = ", ".join(sorted(self.settings.allowed_extensions))
            raise CatalogError(f"This file type is not supported. Supported types: {supported}.")
        return name

    def _existing_name(self, filename: str) -> str | None:
        """The stored spelling of a file name, matched without regard to case."""
        wanted = filename.lower()
        names = {dataset["filename"] for dataset in self.list()}
        names.update(path.name for path in self.settings.upload_dir.iterdir() if path.is_file())
        return next((name for name in names if name.lower() == wanted), None)

    def _save(self, original_name: str, stream: BinaryIO) -> str:
        name = self._clean_name(original_name)
        limit = self.settings.data.max_upload_mb * 1024 * 1024
        partial = self.settings.upload_dir / f"{name}.part"
        written = 0
        try:
            with partial.open("wb") as target:
                while chunk := stream.read(_COPY_CHUNK):
                    written += len(chunk)
                    if written > limit:
                        raise CatalogError(f"The file is larger than the {self.settings.data.max_upload_mb} MB limit.")
                    target.write(chunk)
            if written == 0:
                raise CatalogError("The file is empty.")
            previous = self._existing_name(name)
            if previous and previous != name:
                self._forget(previous, delete_file=True)  # same file under a different capitalisation
            os.replace(partial, self.settings.upload_dir / name)
        finally:
            partial.unlink(missing_ok=True)
        return name

    def _forget(self, filename: str, delete_file: bool = False) -> None:
        """Removes a file's tables and catalog rows, and optionally the file itself."""
        with self.db.session() as session:
            rows = session.scalars(select(Dataset).where(Dataset.filename == filename)).all()
            for row in rows:
                self.engine.drop_table(row.table_name)
                session.delete(row)
        if delete_file:
            (self.settings.upload_dir / filename).unlink(missing_ok=True)

    def _refresh(self, filenames: list[str], delete_failed_files: bool = False) -> tuple[list[str], list[dict], dict]:
        """(Re)loads the given files, profiles their tables and describes them with AI."""
        loaded, errors, refreshed_ids = [], [], []
        for filename in filenames:
            try:
                refreshed_ids.extend(self._reload(filename))
                loaded.append(filename)
            except LoadError as error:
                self._forget(filename, delete_file=delete_failed_files)
                errors.append({"filename": filename, "error": str(error)})
        ai = self._describe(refreshed_ids)
        return loaded, errors, ai

    def _reload(self, filename: str) -> list[int]:
        path = self.settings.upload_dir / filename
        with self.db.session() as session:
            existing = session.scalars(select(Dataset).where(Dataset.filename == filename)).all()
            previous = {row.sheet: row for row in existing}
            others = set(session.scalars(select(Dataset.table_name).where(Dataset.filename != filename)).all())

        tables = self.engine.load_file(
            path,
            preferred={sheet: row.table_name for sheet, row in previous.items()},
            taken=others,
        )
        kept = {table.table_name for table in tables}
        profiles = {
            table.table_name: self.engine.profile(table.table_name, self.settings.metadata.sample_values_per_column)
            for table in tables
        }

        ids = []
        with self.db.session() as session:
            for row in session.scalars(select(Dataset).where(Dataset.filename == filename)).all():
                if row.table_name not in kept:
                    self.engine.drop_table(row.table_name)
                session.delete(row)
            session.flush()
            for table in tables:
                profile = profiles[table.table_name]
                old = previous.get(table.sheet)
                row = Dataset(
                    filename=filename,
                    sheet=table.sheet,
                    table_name=table.table_name,
                    file_size=path.stat().st_size,
                    row_count=profile["row_count"],
                    duplicate_rows=profile["duplicate_rows"],
                    columns=profile["columns"],
                    description="",
                    suggested_questions=[],
                    ai_described=False,
                    created_at=old.created_at if old else utcnow(),
                    synced_at=utcnow(),
                )
                session.add(row)
                session.flush()
                ids.append(row.id)
        return ids

    def _describe(self, dataset_ids: list[int]) -> dict:
        """Asks the AI for table and column descriptions and starter questions."""
        if not dataset_ids or not self.settings.metadata.ai_descriptions:
            return {"used": False, "message": None}
        if self.llm is None:
            return {
                "used": False,
                "message": "Files were profiled without AI descriptions because no API key is set. "
                "Add your key to the .env file, restart, then press Sync.",
            }

        datasets = [dataset for dataset in self.list() if dataset["id"] in set(dataset_ids)]
        batches: list[list[dict]] = [[]]
        for dataset in datasets:
            size = sum(d["column_count"] for d in batches[-1])
            if batches[-1] and size + dataset["column_count"] > _MAX_COLUMNS_PER_CALL:
                batches.append([])
            batches[-1].append(dataset)

        system = self.settings.prompt("metadata_system", question_count=self.settings.metadata.suggested_questions)
        try:
            for batch in batches:
                tables = "\n\n".join(render_table(dataset, with_descriptions=False) for dataset in batch)
                docs = self.llm.generate_json(system, self.settings.prompt("metadata_user", tables=tables), CatalogDocs)
                self._apply_docs(batch, docs)
        except LLMError as error:
            return {"used": False, "message": f"Files were profiled, but AI descriptions failed: {error}"}
        return {"used": True, "message": None}

    def _apply_docs(self, batch: list[dict], docs: CatalogDocs) -> None:
        by_table = {doc.table.strip().strip('"').lower(): doc for doc in docs.tables}
        limit = self.settings.metadata.suggested_questions
        with self.db.session() as session:
            for dataset in batch:
                doc = by_table.get(dataset["table_name"].lower())
                if doc is None:
                    continue
                row = session.get(Dataset, dataset["id"])
                if row is None:
                    continue
                notes = {column.name.strip().strip('"').lower(): column.description.strip() for column in doc.columns}
                row.columns = [
                    {**column, "description": notes.get(column["name"].lower(), "")} for column in row.columns
                ]
                row.description = doc.description.strip()
                row.suggested_questions = [q.strip() for q in doc.suggested_questions if q.strip()][:limit]
                row.ai_described = True
