"""Checks that a SQL string is one read-only query over the uploaded tables.

Every query, whether the AI wrote it or the user edited it, passes through
validate_select() before it reaches DuckDB.
"""

from __future__ import annotations

import re

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError


class SQLValidationError(ValueError):
    """The SQL is not a query this app will run. The message is safe to show."""


# Statement kinds that change data, read or write files, or change settings.
_FORBIDDEN_NODES = tuple(
    getattr(exp, name)
    for name in (
        "Insert", "Update", "Delete", "Merge", "Drop", "Create", "Alter", "TruncateTable",
        "Command", "Copy", "Attach", "Detach", "Pragma", "Set", "Use", "Into", "Install",
        "Export", "Transaction", "Commit", "Rollback",
    )
    if hasattr(exp, name)
)

# Functions that reach outside the uploaded tables (files, other databases, raw SQL strings).
_FORBIDDEN_FUNCTIONS = {"getenv", "glob", "query", "query_table", "sniff_csv", "from_substrait"}
_FORBIDDEN_PREFIXES = ("read_", "duckdb_", "pragma_", "parquet_", "sqlite_", "postgres_", "mysql_", "iceberg_", "delta_")
_FORBIDDEN_SUFFIXES = ("_scan",)


def _function_name(node: exp.Func) -> str:
    name = node.name if isinstance(node, exp.Anonymous) else node.sql_name()
    return (name or "").lower()


def _is_forbidden_function(name: str) -> bool:
    return (
        name in _FORBIDDEN_FUNCTIONS
        or name.startswith(_FORBIDDEN_PREFIXES)
        or name.endswith(_FORBIDDEN_SUFFIXES)
    )


def validate_select(sql: str, allowed_tables: set[str] | list[str]) -> str:
    """Returns the cleaned SQL, or raises SQLValidationError explaining what is wrong."""
    cleaned = (sql or "").strip().rstrip(";").strip()
    if not cleaned:
        raise SQLValidationError("The query is empty.")

    try:
        statements = [s for s in sqlglot.parse(cleaned, read="duckdb") if s is not None]
    except SqlglotError as error:
        raise SQLValidationError(f"The SQL could not be parsed: {error}") from error

    if len(statements) != 1:
        raise SQLValidationError("Only one statement can run at a time.")
    statement = statements[0]

    if not isinstance(statement, exp.Query):
        raise SQLValidationError("Only SELECT queries can run here; this statement is not a SELECT.")

    forbidden = statement.find(*_FORBIDDEN_NODES)
    if forbidden is not None:
        raise SQLValidationError(f"{type(forbidden).__name__.upper()} is not allowed; only SELECT queries can run.")

    for function in statement.find_all(exp.Func):
        name = _function_name(function)
        if _is_forbidden_function(name):
            raise SQLValidationError(f"The function {name}() is not allowed; queries can only read the uploaded tables.")

    known = {name.lower() for name in allowed_tables}
    cte_names = {cte.alias_or_name.lower() for cte in statement.find_all(exp.CTE)}
    for name in cte_names:
        # Outside its own WITH, DuckDB would take a name such as "other.csv" for a file and read it.
        if not re.fullmatch(r"[\w ]+", name):
            raise SQLValidationError(f'The name "{name}" is not allowed in WITH; use letters, numbers and underscores.')

    for table in statement.find_all(exp.Table):
        source = table.this
        if isinstance(source, exp.GenerateSeries):
            continue  # range() / generate_series() build rows without reading anything
        if not isinstance(source, exp.Identifier):
            raise SQLValidationError("Queries can only read the uploaded tables, not files or table functions.")
        name = table.name.lower()
        qualified = table.catalog or (table.db and table.db.lower() != "main")
        if qualified or (name not in known and name not in cte_names):
            listed = ", ".join(sorted(known)) or "none uploaded yet"
            raise SQLValidationError(f'Unknown table "{table.name}". Available tables: {listed}.')

    return cleaned
