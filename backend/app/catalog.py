"""One person's file catalog: their folder, and the metadata that describes each table.

The folder is the source of truth. Files are added through the app or copied in by hand,
and files() notices either way: it reports the folder as it is and has anything new,
changed or removed taken care of in the background.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

from pydantic import BaseModel
from sqlalchemy import select

from .config import Settings
from .engine import LoadError, QueryEngine
from .llm import LLMError, LLMProvider
from .storage import Database, DataFile, Dataset, iso, utcnow

logger = logging.getLogger("genquery")

# Tables are described in batches so that one AI call covers several small files.
_MAX_COLUMNS_PER_CALL = 120
_COPY_CHUNK = 1024 * 1024

# A file has to look the same for this long before it is read, so one still being copied is left alone.
_SETTLE_SECONDS = 1.5
# What other programs and unfinished copies leave in a folder.
_IGNORED_PREFIXES = (".", "~$")
_IGNORED_NAMES = {"thumbs.db", "desktop.ini"}
_IGNORED_SUFFIXES = (".part", ".tmp", ".crdownload")

_IN_USE_MESSAGE = "The file is open in another program. Close it there and try again."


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


def _is_ignored(name: str) -> bool:
    lowered = name.lower()
    return (
        lowered.startswith(_IGNORED_PREFIXES) or lowered in _IGNORED_NAMES or lowered.endswith(_IGNORED_SUFFIXES)
    )


def _signature(path: Path) -> tuple[int, int]:
    """Size and time of change: when either differs, the file has to be read again."""
    info = path.stat()
    return info.st_size, info.st_mtime_ns


class Catalog:
    def __init__(
        self,
        settings: Settings,
        db: Database,
        engine: QueryEngine,
        llm: LLMProvider | None,
        user_id: int,
        folder: Path,
    ):
        self.settings = settings
        self.db = db
        self.engine = engine
        self.llm = llm
        self.user_id = user_id
        self.folder = folder
        self._lock = threading.Lock()  # one change to the tables at a time
        self._opened = int(time.time())
        self._changes = 0
        self._watched: dict[str, tuple[tuple[int, int] | None, float]] = {}  # name -> (signature, since when)
        self._worker: threading.Thread | None = None
        self._worker_lock = threading.Lock()
        self._closing = False

    def close(self) -> None:
        self._closing = True
        if self._worker:
            self._worker.join(timeout=10)

    # ----- reading ----------------------------------------------------------------

    def list(self) -> list[dict]:
        with self.db.session() as session:
            rows = session.scalars(
                select(Dataset).where(Dataset.user_id == self.user_id).order_by(Dataset.filename, Dataset.id)
            ).all()
            return [row.to_dict() for row in rows]

    def get(self, dataset_id: int) -> dict | None:
        with self.db.session() as session:
            row = session.get(Dataset, dataset_id)
            return row.to_dict() if row and row.user_id == self.user_id else None

    def table_names(self) -> set[str]:
        with self.db.session() as session:
            return set(session.scalars(select(Dataset.table_name).where(Dataset.user_id == self.user_id)))

    def schema_context(self, datasets: list[dict] | None = None) -> str:
        datasets = self.list() if datasets is None else datasets
        return "\n\n".join(render_table(dataset) for dataset in datasets)

    # ----- the folder -------------------------------------------------------------

    def files(self) -> dict:
        """The files in the folder with their state. Starts loading whatever is new or changed.

        revision changes whenever the tables do, so the interface knows when to read them again.
        """
        entries = self._look()
        behind = [entry for entry in entries if entry["status"] in ("loading", "gone")]
        settled = [entry for entry in behind if self._settled(entry)]
        if settled:
            self._start_catching_up()
        shown = [{k: v for k, v in entry.items() if k != "signature"} for entry in entries if entry["status"] != "gone"]
        return {"revision": f"{self._opened}.{self._changes}", "files": shown}

    def _look(self) -> list[dict]:
        """Compares the folder with what was last read from it.

        status is ready, loading (new or changed, so not read yet), error, or gone
        (read before, but no longer in the folder).
        """
        on_disk = {}
        self.folder.mkdir(parents=True, exist_ok=True)
        for path in self.folder.iterdir():
            try:
                if path.is_file() and not _is_ignored(path.name):
                    on_disk[path.name] = _signature(path)
            except FileNotFoundError:
                continue  # removed while looking

        with self.db.session() as session:
            read = {
                row.filename: row
                for row in session.scalars(select(DataFile).where(DataFile.user_id == self.user_id))
            }
            tables: dict[str, list[dict]] = {}
            for filename, sheet, table_name, row_count in session.execute(
                select(Dataset.filename, Dataset.sheet, Dataset.table_name, Dataset.row_count)
                .where(Dataset.user_id == self.user_id)
                .order_by(Dataset.id)
            ):
                tables.setdefault(filename, []).append(
                    {"sheet": sheet, "table_name": table_name, "row_count": row_count}
                )
        loaded = self.engine.table_names()

        entries = []
        for name, signature in sorted(on_disk.items(), key=lambda item: item[0].lower()):
            before, own = read.get(name), tables.get(name, [])
            error = None
            if not self._is_supported(name):
                status, error = "error", self._unsupported_message()
            elif before is None or (before.size, before.modified_ns) != signature:
                status = "loading"
            elif before.error:
                status, error = "error", before.error
            elif not own or any(table["table_name"] not in loaded for table in own):
                status = "loading"  # the table itself is missing, for example after its database was deleted
            else:
                status = "ready"
            size, modified_ns = signature
            entries.append(
                {
                    "filename": name,
                    "size": size,
                    "modified_at": iso(datetime.fromtimestamp(modified_ns / 1e9, timezone.utc).replace(tzinfo=None)),
                    "loaded_at": iso(before.loaded_at) if before else None,
                    "status": status,
                    "error": error,
                    "tables": own,
                    "signature": signature,
                }
            )
        gone = (set(read) | set(tables)) - set(on_disk)
        return entries + [{"filename": name, "status": "gone", "signature": None} for name in sorted(gone)]

    def _settled(self, entry: dict) -> bool:
        """True once a file has looked the same for a moment, so a copy in progress is not read halfway."""
        now = time.monotonic()
        seen = self._watched.get(entry["filename"])
        if seen is None or seen[0] != entry["signature"]:
            seen = self._watched[entry["filename"]] = (entry["signature"], now)
        return now - seen[1] >= _SETTLE_SECONDS

    def _start_catching_up(self) -> None:
        with self._worker_lock:
            if not self._closing and (self._worker is None or not self._worker.is_alive()):
                self._worker = threading.Thread(target=self._catch_up, name="genquery-folder", daemon=True)
                self._worker.start()

    def _catch_up(self) -> None:
        """Reads new and changed files and drops the tables of removed ones."""
        try:
            with self._lock:
                # Look again: an upload or delete may have dealt with some of it while this waited.
                entries = [entry for entry in self._look() if entry["status"] in ("loading", "gone")]
                entries = [entry for entry in entries if self._settled(entry)]
                for entry in entries:
                    if entry["status"] == "gone":
                        self._forget(entry["filename"])
                names = [entry["filename"] for entry in entries if entry["status"] == "loading"]
                _, _, undescribed = self._load(names)
            self._describe(undescribed)  # can take a while, so uploads and deletes are not kept waiting for it
        except Exception:
            if not self._closing:
                logger.exception("Reading the changes in %s failed", self.folder)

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
            loaded, load_errors, undescribed = self._load(saved, keep_failed=False)
            return self._report(loaded, [], errors + load_errors, self._describe(undescribed))

    def add_samples(self) -> dict:
        """Copies the bundled sample files into the folder and loads them."""
        sample_dir = self.settings.sample_dir
        names = sorted(
            path.name
            for path in (sample_dir.iterdir() if sample_dir.exists() else [])
            if path.is_file() and self._is_supported(path.name)
        )
        if not names:
            raise CatalogError("No sample files were found in the sample_data folder.")
        with self._lock:
            for name in names:
                self._forget(self._existing_name(name) or name)
                shutil.copyfile(sample_dir / name, self.folder / name)
            loaded, errors, undescribed = self._load(names)
            return self._report(loaded, [], errors, self._describe(undescribed))

    def delete_file(self, filename: str) -> bool:
        with self._lock:
            existing = self._existing_name(filename)
            if existing is None:
                return False
            self._forget(existing, delete_file=True)
            return True

    def sync(self) -> dict:
        """Reads every file in the folder again and has the AI rewrite all descriptions.

        files() already keeps up with the folder. This is for starting over: when the
        descriptions should be written again, or a file that failed should be retried.
        """
        with self._lock:
            entries = self._look()
            removed = [entry["filename"] for entry in entries if entry["status"] == "gone"]
            for filename in removed:
                self._forget(filename)
            on_disk = [entry["filename"] for entry in entries if entry["status"] != "gone"]
            loaded, errors, _ = self._load([name for name in on_disk if self._is_supported(name)])
            # Drop tables left behind by anything that is no longer in the catalog.
            for orphan in self.engine.table_names() - self.table_names():
                self.engine.drop_table(orphan)
            everything = [dataset["id"] for dataset in self.list()]
            return self._report(loaded, removed, errors, self._describe(everything))

    # ----- internals --------------------------------------------------------------

    def _report(self, loaded: list[str], removed: list[str], errors: list[dict], ai: dict) -> dict:
        return {"datasets": self.list(), "loaded": loaded, "removed": removed, "errors": errors, "ai": ai}

    def _clean_name(self, original: str) -> str:
        name = Path(original or "").name.strip()
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
        if not name:
            raise CatalogError("The file has no name.")
        if _is_ignored(name):
            raise CatalogError("This looks like a temporary file. Rename it and add it again.")
        if not self._is_supported(name):
            raise CatalogError(self._unsupported_message())
        return name

    def _is_supported(self, name: str) -> bool:
        return Path(name).suffix.lower() in self.settings.allowed_extensions

    def _unsupported_message(self) -> str:
        supported = ", ".join(sorted(self.settings.allowed_extensions))
        return f"This file type is not supported. Supported types: {supported}."

    def _existing_name(self, filename: str) -> str | None:
        """The stored spelling of a file name, matched without regard to case."""
        wanted = filename.lower()
        names = {entry["filename"] for entry in self._look()}
        return next((name for name in names if name.lower() == wanted), None)

    def _save(self, original_name: str, stream: BinaryIO) -> str:
        name = self._clean_name(original_name)
        limit = self.settings.data.max_upload_mb * 1024 * 1024
        partial = self.folder / f"{name}.part"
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
            os.replace(partial, self.folder / name)
        except PermissionError as error:
            raise CatalogError(_IN_USE_MESSAGE) from error
        finally:
            partial.unlink(missing_ok=True)
        return name

    def _forget(self, filename: str, delete_file: bool = False) -> None:
        """Removes a file's tables and catalog rows, and optionally the file itself."""
        if delete_file:
            try:
                (self.folder / filename).unlink(missing_ok=True)
            except PermissionError as error:
                raise CatalogError(_IN_USE_MESSAGE) from error
        with self.db.session() as session:
            for row in session.scalars(self._rows_of(Dataset, filename)):
                self.engine.drop_table(row.table_name)
                session.delete(row)
            for record in session.scalars(self._rows_of(DataFile, filename)):
                session.delete(record)
        self._watched.pop(filename, None)
        self._changes += 1

    def _rows_of(self, model: type[Dataset] | type[DataFile], filename: str):
        return select(model).where(model.user_id == self.user_id, model.filename == filename)

    def _load(self, filenames: list[str], keep_failed: bool = True) -> tuple[list[str], list[dict], list[int]]:
        """(Re)loads files. Returns the names that loaded, the errors, and the tables without a description.

        A file that cannot be read stays in the folder with its error on record, unless
        keep_failed is off: then it is deleted, as for a failed upload.
        """
        loaded, errors, undescribed = [], [], []
        for filename in filenames:
            if self._closing:
                break
            reason = ""
            try:
                # Taken before reading, so a change made in the meantime is noticed next time.
                signature = _signature(self.folder / filename)
                undescribed += self._reload(filename)
            except FileNotFoundError:
                self._forget(filename)
                continue
            except LoadError as error:
                reason = str(error)
            except Exception:
                logger.exception("Loading %s failed", filename)
                reason = "The file could not be read. The terminal running the app has the details."
            if reason:
                self._forget(filename, delete_file=not keep_failed)
                errors.append({"filename": filename, "error": reason})
            else:
                loaded.append(filename)
            if keep_failed or not reason:
                self._record(filename, signature, reason)
        return loaded, errors, undescribed

    def _record(self, filename: str, signature: tuple[int, int], error: str) -> None:
        with self.db.session() as session:
            record = session.scalar(self._rows_of(DataFile, filename))
            if record is None:
                record = DataFile(user_id=self.user_id, filename=filename)
                session.add(record)
            record.size, record.modified_ns = signature
            record.error = error
            record.loaded_at = utcnow()
        self._watched.pop(filename, None)
        self._changes += 1

    def _reload(self, filename: str) -> list[int]:
        """Loads one file into its tables. Returns the tables that need a description.

        A table that still has the same columns keeps the descriptions it had, so a file
        that only got new rows costs no AI call.
        """
        path = self.folder / filename
        with self.db.session() as session:
            named = {row.sheet: row.table_name for row in session.scalars(self._rows_of(Dataset, filename))}
        others = self.table_names() - set(named.values())
        tables = self.engine.load_file(path, preferred=named, taken=others)
        profiles = {
            table.table_name: self.engine.profile(table.table_name, self.settings.metadata.sample_values_per_column)
            for table in tables
        }
        size = path.stat().st_size

        undescribed = []
        with self.db.session() as session:
            rows = {row.sheet: row for row in session.scalars(self._rows_of(Dataset, filename))}
            for sheet, row in rows.items():
                if row.table_name not in profiles:
                    self.engine.drop_table(row.table_name)
                    session.delete(row)
            session.flush()
            for table in tables:
                profile = profiles[table.table_name]
                row = rows.get(table.sheet)
                if row is None:
                    row = Dataset(user_id=self.user_id, filename=filename, sheet=table.sheet)
                    session.add(row)
                notes = {column["name"]: column["description"] for column in row.columns or []}
                if list(notes) != [column["name"] for column in profile["columns"]]:
                    notes, row.description, row.suggested_questions, row.ai_described = {}, "", [], False
                row.table_name = table.table_name
                row.file_size = size
                row.row_count = profile["row_count"]
                row.duplicate_rows = profile["duplicate_rows"]
                row.columns = [
                    {**column, "description": notes.get(column["name"], "")} for column in profile["columns"]
                ]
                row.synced_at = utcnow()
                session.flush()
                if not row.ai_described:
                    undescribed.append(row.id)
        return undescribed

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
        self._changes += 1
