"""DuckDB: loads uploaded files into tables, profiles them and runs queries."""

from __future__ import annotations

import csv
import io
import math
import re
import threading
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from datetime import time as clock_time
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4
from zipfile import BadZipFile

import duckdb


class QueryError(RuntimeError):
    """A query failed or was cancelled. The message is safe to show."""


class LoadError(RuntimeError):
    """A file could not be turned into a table. The message is safe to show."""


# Names that would need quoting everywhere if used as a table name.
_RESERVED = {
    "all", "and", "as", "by", "case", "column", "default", "end", "from", "group", "having",
    "in", "join", "limit", "not", "null", "offset", "on", "or", "order", "select", "table",
    "union", "user", "using", "values", "when", "where", "with",
}

_NUMERIC_TYPES = (
    "TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT", "UTINYINT", "USMALLINT",
    "UINTEGER", "UBIGINT", "UHUGEINT", "DECIMAL", "DOUBLE", "FLOAT", "REAL",
)

# Above this many rows, example values and distinct counts come from a sample / an estimate.
_EXACT_PROFILE_ROWS = 500_000
_SAMPLE_ROWS = 100_000
_MAX_SAFE_INTEGER = 2**53


def quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _literal(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def table_name_for(stem: str, taken: set[str]) -> str:
    """A clean, unused table name derived from a file or sheet name."""
    base = re.sub(r"[^0-9a-zA-Z]+", "_", stem).strip("_").lower()[:60] or "data"
    if base[0].isdigit():
        base = f"t_{base}"
    if base in _RESERVED:
        base = f"{base}_data"
    name, counter = base, 2
    while name in taken:
        name = f"{base}_{counter}"
        counter += 1
    return name


def kind_of(type_name: str) -> str:
    """Groups a DuckDB type into number, date, bool or text for the UI and the charts."""
    upper = type_name.upper()
    if upper.startswith(_NUMERIC_TYPES):
        return "number"
    if upper.startswith(("DATE", "TIMESTAMP")):
        return "date"
    if upper == "BOOLEAN":
        return "bool"
    return "text"


def to_jsonable(value):
    """Converts a DuckDB value to something JSON can carry."""
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return value if abs(value) <= _MAX_SAFE_INTEGER else str(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, Decimal):
        return float(value) if value.is_finite() else None
    if isinstance(value, (datetime, date, clock_time)):
        return value.isoformat()
    if isinstance(value, timedelta):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return f"<binary, {len(value)} bytes>"
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (list, tuple, set)):
        return [to_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {str(key): to_jsonable(item) for key, item in value.items()}
    return str(value)


def _unique_names(names: list[str]) -> list[str]:
    seen: dict[str, int] = {}
    result = []
    for name in names:
        count = seen.get(name.lower(), 0) + 1
        seen[name.lower()] = count
        result.append(name if count == 1 else f"{name}_{count}")
    return result


def _error_text(error: Exception) -> str:
    text = str(error).strip()
    return text if len(text) <= 800 else text[:800] + "…"


@dataclass
class LoadedTable:
    table_name: str
    sheet: str | None


@dataclass
class QueryResult:
    columns: list[dict]
    rows: list[list]
    truncated: bool
    total_rows: int | None
    elapsed_ms: int

    @property
    def row_count(self) -> int:
        return len(self.rows)


class QueryEngine:
    """One person's tables. SQL run here can read files from their folder and nowhere else."""

    def __init__(self, path: Path, folder: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._con = duckdb.connect(str(path))
        # DuckDB enforces this itself, so it holds even for a query that slips past sqlguard.
        self._con.execute(f"SET allowed_directories = [{_literal(str(folder))}]")
        self._con.execute("SET enable_external_access = false")
        self._con.execute("SET lock_configuration = true")
        self._cursor_lock = threading.Lock()
        self._write_lock = threading.Lock()

    def _cursor(self) -> duckdb.DuckDBPyConnection:
        with self._cursor_lock:
            return self._con.cursor()

    def close(self) -> None:
        self._con.close()

    # ----- tables -----------------------------------------------------------------

    def table_names(self) -> set[str]:
        cur = self._cursor()
        try:
            rows = cur.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'"
            ).fetchall()
            return {row[0] for row in rows}
        finally:
            cur.close()

    def drop_table(self, name: str) -> None:
        with self._write_lock:
            cur = self._cursor()
            try:
                cur.execute(f"DROP TABLE IF EXISTS {quote_ident(name)}")
            finally:
                cur.close()

    def load_file(
        self,
        path: Path,
        preferred: dict[str | None, str] | None = None,
        taken: set[str] | None = None,
    ) -> list[LoadedTable]:
        """Loads a file into one table (or one per sheet) and returns what was created.

        preferred maps a sheet name (None for single-table files) to the table name it
        had before, so reloading a file keeps its table names stable. taken lists names
        that belong to other files.
        """
        preferred = preferred or {}
        taken = set(taken or ())
        extension = path.suffix.lower()
        with self._write_lock:
            cur = self._cursor()
            try:
                if extension == ".xlsx":
                    return self._load_excel(cur, path, preferred, taken)
                name = preferred.get(None) or table_name_for(path.stem, taken)
                if extension == ".parquet":
                    self._create(cur, name, f"SELECT * FROM read_parquet({_literal(str(path))})")
                else:
                    self._load_delimited(cur, path, name)
                return [LoadedTable(name, None)]
            finally:
                cur.close()

    def _create(self, cur, name: str, select_sql: str) -> None:
        try:
            cur.execute(f"CREATE OR REPLACE TABLE {quote_ident(name)} AS {select_sql}")
        except duckdb.Error as error:
            raise LoadError(_error_text(error)) from error

    def _load_delimited(self, cur, path: Path, name: str) -> None:
        try:
            self._read_csv(cur, path, name)
            return
        except duckdb.Error as error:
            last_error = error
        # Rows added by another program can end differently than the rows before them, and DuckDB
        # refuses such a mix. A copy with even line ends keeps the column types the file had.
        copy = path.with_name(f"{path.name}.tmp")
        try:
            with path.open("rb") as source, copy.open("wb") as target:
                target.writelines(line[:-2] + b"\n" if line.endswith(b"\r\n") else line for line in source)
            self._read_csv(cur, copy, name)
            return
        except (duckdb.Error, OSError):
            pass
        finally:
            copy.unlink(missing_ok=True)
        # Last resort: pandas accepts some files that DuckDB does not, but leaves dates as text.
        try:
            import pandas as pd

            frame = pd.read_csv(path, sep=None, engine="python", encoding="latin-1")
        except Exception:
            raise LoadError(_error_text(last_error)) from last_error
        frame.columns = _clean_headers(list(frame.columns))
        self._create_from_frame(cur, name, frame)

    def _read_csv(self, cur, path: Path, name: str) -> None:
        """Tries the fast sniffer, then the whole file to settle column types, then text that is not UTF-8."""
        last_error = None
        for options in ("", ", sample_size=-1", ", sample_size=-1, encoding='latin-1'"):
            try:
                cur.execute(
                    f"CREATE OR REPLACE TABLE {quote_ident(name)} AS "
                    f"SELECT * FROM read_csv_auto({_literal(str(path))}{options})"
                )
                return
            except duckdb.Error as error:
                last_error = last_error or error
        raise last_error

    def _load_excel(self, cur, path: Path, preferred: dict, taken: set[str]) -> list[LoadedTable]:
        import pandas as pd

        try:
            sheets = pd.read_excel(path, sheet_name=None, engine="openpyxl")
        except (BadZipFile, KeyError) as error:
            raise LoadError(
                "This is not a readable .xlsx workbook. It may be damaged, password-protected or an older .xls file. "
                "Open it in Excel and save it as .xlsx without a password."
            ) from error
        except Exception as error:
            raise LoadError(f"The workbook could not be read: {_error_text(error)}") from error

        frames = []
        for sheet, frame in sheets.items():
            frame = frame.dropna(how="all").dropna(axis=1, how="all")
            if frame.empty or len(frame.columns) == 0:
                continue
            frame.columns = _clean_headers(list(frame.columns))
            frames.append((str(sheet), frame))
        if not frames:
            raise LoadError("The workbook has no data in any sheet.")

        loaded = []
        for sheet, frame in frames:
            stem = path.stem if len(frames) == 1 else f"{path.stem}_{sheet}"
            name = preferred.get(sheet) or table_name_for(stem, taken)
            taken.add(name)
            self._create_from_frame(cur, name, frame)
            loaded.append(LoadedTable(name, sheet))
        return loaded

    def _create_from_frame(self, cur, name: str, frame) -> None:
        view = f"_gq_frame_{uuid4().hex[:10]}"
        statement = f"CREATE OR REPLACE TABLE {quote_ident(name)} AS SELECT * FROM {view}"
        cur.register(view, frame)
        try:
            try:
                cur.execute(statement)
            except duckdb.Error:
                # Columns that mix types (text and numbers in one column) load as text.
                frame = frame.copy()
                for column in frame.columns:
                    if frame[column].dtype == object:
                        frame[column] = frame[column].map(_text_or_none)
                cur.unregister(view)
                cur.register(view, frame)
                cur.execute(statement)
        except duckdb.Error as error:
            raise LoadError(_error_text(error)) from error
        finally:
            cur.unregister(view)

    # ----- profiling --------------------------------------------------------------

    def profile(self, table: str, samples_per_column: int = 5) -> dict:
        """Row count, duplicate rows and per-column statistics with example values."""
        cur = self._cursor()
        try:
            target = quote_ident(table)
            row_count = cur.execute(f"SELECT COUNT(*) FROM {target}").fetchone()[0]

            cur.execute(f"SUMMARIZE {target}")
            fields = [item[0] for item in cur.description]
            summary = [dict(zip(fields, row)) for row in cur.fetchall()]

            exact = row_count <= _EXACT_PROFILE_ROWS
            source = target if exact else f"(SELECT * FROM {target} USING SAMPLE {_SAMPLE_ROWS} ROWS)"

            counts: dict[str, tuple[int, int | None]] = {}
            if summary:
                parts = []
                for item in summary:
                    column = quote_ident(item["column_name"])
                    parts.append(f"COUNT(*) - COUNT({column})")
                    parts.append(f"COUNT(DISTINCT {column})" if exact else "NULL")
                values = cur.execute(f"SELECT {', '.join(parts)} FROM {target}").fetchone()
                for index, item in enumerate(summary):
                    counts[item["column_name"]] = (values[index * 2], values[index * 2 + 1])

            columns = []
            for item in summary:
                name = item["column_name"]
                type_name = str(item["column_type"])
                kind = kind_of(type_name)
                null_count, distinct = counts[name]
                non_null = row_count - null_count
                if distinct is None:
                    distinct = min(int(item["approx_unique"] or 0), non_null)
                columns.append(
                    {
                        "name": name,
                        "type": type_name,
                        "kind": kind,
                        "null_count": null_count,
                        "null_pct": round(100 * null_count / row_count, 1) if row_count else 0.0,
                        "distinct_count": distinct,
                        "min": item["min"] if kind in ("number", "date") else None,
                        "max": item["max"] if kind in ("number", "date") else None,
                        "avg": _rounded(item["avg"]) if kind == "number" else None,
                        "samples": self._samples(cur, source, name, samples_per_column),
                        "description": "",
                    }
                )

            try:
                distinct_rows = cur.execute(f"SELECT COUNT(*) FROM (SELECT DISTINCT * FROM {target})").fetchone()[0]
                duplicate_rows = row_count - distinct_rows
            except duckdb.Error:
                duplicate_rows = 0

            return {"row_count": row_count, "duplicate_rows": duplicate_rows, "columns": columns}
        except duckdb.Error as error:
            raise LoadError(_error_text(error)) from error
        finally:
            cur.close()

    def _samples(self, cur, source: str, column: str, limit: int) -> list[str]:
        """The most frequent values of a column, as text."""
        if limit <= 0:
            return []
        name = quote_ident(column)
        try:
            rows = cur.execute(
                f"SELECT CAST({name} AS VARCHAR) AS value FROM {source} "
                f"WHERE {name} IS NOT NULL GROUP BY 1 ORDER BY COUNT(*) DESC, 1 LIMIT {int(limit)}"
            ).fetchall()
        except duckdb.Error:
            return []
        return [value if len(value) <= 80 else value[:80] + "…" for (value,) in rows if value is not None]

    # ----- queries ----------------------------------------------------------------

    def run(self, sql: str, max_rows: int, timeout_seconds: float) -> QueryResult:
        """Runs a validated query, returning at most max_rows rows."""
        cur = self._cursor()
        timed_out = threading.Event()

        def cancel() -> None:
            timed_out.set()
            cur.interrupt()

        timer = threading.Timer(timeout_seconds, cancel)
        timer.daemon = True
        started = time.perf_counter()
        timer.start()
        try:
            cur.execute(sql)
            description = cur.description or []
            fetched = cur.fetchmany(max_rows + 1)
            truncated = len(fetched) > max_rows
            total_rows = None
            if truncated:
                try:
                    total_rows = cur.execute(f"SELECT COUNT(*) FROM ({sql}) AS _gq_total").fetchone()[0]
                except duckdb.Error:
                    total_rows = None
        except duckdb.Error as error:
            if timed_out.is_set():
                raise QueryError(f"The query was cancelled after {timeout_seconds:g} seconds.") from error
            raise QueryError(_error_text(error)) from error
        finally:
            timer.cancel()
            cur.close()

        names = _unique_names([item[0] for item in description])
        columns = [
            {"name": name, "type": str(item[1]), "kind": kind_of(str(item[1]))}
            for name, item in zip(names, description)
        ]
        rows = [[to_jsonable(value) for value in row] for row in fetched[:max_rows]]
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return QueryResult(columns, rows, truncated, total_rows, elapsed_ms)

    def preview(self, table: str, limit: int = 50) -> QueryResult:
        return self.run(f"SELECT * FROM {quote_ident(table)} LIMIT {int(limit)}", int(limit), 30)

    def export_csv(self, sql: str, max_rows: int, timeout_seconds: float) -> str:
        """Runs a validated query and returns up to max_rows rows as CSV text."""
        cur = self._cursor()
        timer = threading.Timer(timeout_seconds, cur.interrupt)
        timer.daemon = True
        timer.start()
        try:
            cur.execute(sql)
            buffer = io.StringIO()
            writer = csv.writer(buffer, lineterminator="\n")
            writer.writerow([item[0] for item in cur.description or []])
            remaining = max_rows
            while remaining > 0:
                batch = cur.fetchmany(min(5000, remaining))
                if not batch:
                    break
                writer.writerows([_csv_value(value) for value in row] for row in batch)
                remaining -= len(batch)
            return buffer.getvalue()
        except duckdb.Error as error:
            raise QueryError(_error_text(error)) from error
        finally:
            timer.cancel()
            cur.close()


def _clean_headers(headers: list) -> list[str]:
    cleaned = []
    for index, header in enumerate(headers, start=1):
        text = str(header).strip()
        if not text or text.lower().startswith("unnamed:"):
            text = f"column_{index}"
        cleaned.append(text)
    return _unique_names(cleaned)


def _text_or_none(value):
    if value is None or (isinstance(value, float) and math.isnan(value)):
        return None
    return str(value)


def _rounded(value) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, 4) if math.isfinite(number) else None


def _csv_value(value):
    if value is None:
        return ""
    if isinstance(value, (datetime, date, clock_time)):
        return value.isoformat()
    if isinstance(value, (list, tuple, set, dict)):
        return str(to_jsonable(value))
    return value
