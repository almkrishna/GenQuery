"""Small charts of what each column holds, for the Explore page. Runs locally, without the AI."""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from .engine import QueryEngine, QueryError, quote_ident

_TOP_VALUES = 5
_MAX_SEPARATE_NUMBERS = 12  # up to this many different numbers get a bar each instead of ranges
_RANGES = 12

# Step sizes for dates, finest first, with the longest span in days each one is used for (about 40 bars).
_DATE_STEPS = [
    ("hour", 1.5), ("day", 31), ("week", 200), ("month", 1100), ("quarter", 3650), ("year", 14600), ("decade", 146000),
]


def column_charts(engine: QueryEngine, dataset: dict, timeout_seconds: float) -> dict[str, dict]:
    """A chart per column: {"form", "bars": [{"label", "count"}], "others", "note"}.

    form is "top" (the most common values, with others counting the rest), "spread"
    (numbers or dates in order) or "none" (note says why there is nothing to draw).
    """
    charts = {}
    for column in dataset["columns"]:
        try:
            charts[column["name"]] = _chart(engine, dataset, column, timeout_seconds)
        except (QueryError, ValueError, OverflowError):  # for example dates outside what Python can hold
            charts[column["name"]] = _nothing("This column could not be charted.")
    return charts


def _nothing(note: str) -> dict:
    return {"form": "none", "bars": [], "others": None, "note": note}


def _spread(bars: list[tuple[str, int]]) -> dict:
    if len(bars) < 2:
        return _nothing("There is too little here to chart.")
    return {
        "form": "spread",
        "bars": [{"label": label, "count": count} for label, count in bars],
        "others": None,
        "note": None,
    }


def _chart(engine: QueryEngine, dataset: dict, column: dict, timeout: float) -> dict:
    filled = dataset["row_count"] - column["null_count"]
    distinct = column["distinct_count"]
    if filled <= 0 or distinct <= 0:
        return _nothing("Every cell is empty.")
    if distinct == 1:
        return _nothing("Every row has the same value.")

    name = quote_ident(column["name"])
    source = f"FROM {quote_ident(dataset['table_name'])} WHERE {name} IS NOT NULL"

    def rows(sql: str) -> list[list]:
        return engine.run(sql, 1000, timeout).rows

    if column["kind"] == "date":
        return _dates(rows, name, source)
    if column["kind"] == "number":
        return _numbers(rows, name, source, distinct, filled)
    if distinct == filled:
        return _nothing("Every value is different.")

    top = rows(f"SELECT CAST({name} AS VARCHAR), COUNT(*) {source} GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT {_TOP_VALUES}")
    others = distinct - len(top)
    return {
        "form": "top",
        "bars": [{"label": label, "count": count} for label, count in top],
        "others": {"values": others, "count": filled - sum(count for _, count in top)} if others > 0 else None,
        "note": None,
    }


def _numbers(rows, name: str, source: str, distinct: int, filled: int) -> dict:
    number = f"CAST({name} AS DOUBLE)"
    source = f"{source} AND isfinite({number})"
    if distinct <= _MAX_SEPARATE_NUMBERS:
        return _spread([(_number(value), count) for value, count in rows(f"SELECT {number}, COUNT(*) {source} GROUP BY 1 ORDER BY 1")])

    low, high, whole = rows(f"SELECT MIN({number}), MAX({number}), BOOL_AND({number} = FLOOR({number})) {source}")[0]
    if low is None or low == high:
        return _nothing("There is too little here to chart.")
    if whole and distinct == filled and high - low + 1 == filled:
        return _nothing("A running number: every value is different.")

    step = _round_step((high - low) / _RANGES)
    if whole:
        step = max(1.0, step)
    start = math.floor(low / step) * step
    count = max(1, math.ceil((high - start) / step - 1e-9))
    # The highest value belongs to the last range instead of opening one of its own.
    index = f"LEAST(CAST(FLOOR(({number} - ({start!r})) / {step!r} + 1e-9) AS BIGINT), {count - 1})"
    found = dict(rows(f"SELECT {index}, COUNT(*) {source} GROUP BY 1"))
    return _spread(
        [
            (f"{_number(start + i * step)} to {_number(start + (i + 1) * step)}", found.get(i, 0))
            for i in range(count)
        ]
    )


def _dates(rows, name: str, source: str) -> dict:
    moment = f"CAST({name} AS TIMESTAMP)"
    source = f"{source} AND isfinite({moment})"
    ends = rows(f"SELECT MIN({moment}), MAX({moment}) {source}")[0]
    if ends[0] is None or ends[0] == ends[1]:
        return _nothing("There is too little here to chart.")
    first, last = (datetime.fromisoformat(value) for value in ends)
    days = (last - first) / timedelta(days=1)
    unit = next((unit for unit, longest in _DATE_STEPS if days <= longest), None)
    if unit is None:
        return _nothing(f"Dates from {_day(first)} to {_day(last)}.")

    # Steps without any rows are kept as empty bars, so gaps in time stay visible.
    steps = rows(
        f"WITH ends AS (SELECT date_trunc('{unit}', MIN({moment})) AS low, date_trunc('{unit}', MAX({moment})) AS high {source}), "
        f"steps AS (SELECT UNNEST(generate_series(low, high, INTERVAL 1 {unit})) AS step FROM ends), "
        f"found AS (SELECT date_trunc('{unit}', {moment}) AS step, COUNT(*) AS n {source} GROUP BY 1) "
        "SELECT CAST(steps.step AS TIMESTAMP), COALESCE(found.n, 0) FROM steps LEFT JOIN found USING (step) ORDER BY 1"
    )
    return _spread([(_date_label(datetime.fromisoformat(value), unit), count) for value, count in steps])


def _round_step(rough: float) -> float:
    """The next step of 1, 2, 2.5 or 5 times a power of ten, so ranges end on round numbers."""
    magnitude = 10 ** math.floor(math.log10(rough))
    return next(factor * magnitude for factor in (1, 2, 2.5, 5, 10) if factor * magnitude >= rough * (1 - 1e-9))


def _number(value: float) -> str:
    value = float(f"{value:.10g}")  # drops the noise of adding up decimal steps
    if value.is_integer():
        return f"{int(value):,}" if abs(value) >= 10_000 else str(int(value))
    return f"{value:,.4g}" if abs(value) < 1 else f"{value:,.2f}".rstrip("0").rstrip(".")


def _day(moment: datetime) -> str:
    return f"{moment.day} {moment:%b %Y}"


def _date_label(moment: datetime, unit: str) -> str:
    if unit == "hour":
        return f"{_day(moment)}, {moment:%H:%M}"
    if unit == "week":
        return f"Week of {_day(moment)}"
    if unit == "month":
        return f"{moment:%b %Y}"
    if unit == "quarter":
        return f"Q{(moment.month + 2) // 3} {moment.year}"
    if unit == "decade":
        return f"{moment.year}s"
    return str(moment.year) if unit == "year" else _day(moment)
