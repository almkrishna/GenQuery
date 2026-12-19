"""Turns the AI's chart suggestion into a chart spec that fits the actual result."""

from __future__ import annotations

CHART_TYPES = ("bar", "line", "area", "share", "scatter")
# "share" is a part-to-whole bar; models often ask for it under these names.
_ALIASES = {"pie": "share", "donut": "share", "doughnut": "share", "column": "bar"}
_MAX_SHARE_PARTS = 6
_MAX_SERIES = 4


def build_chart(
    suggested_type: str,
    suggested_x: str,
    suggested_y: list[str],
    title: str,
    columns: list[dict],
    rows: list[list],
) -> dict:
    """Returns {"type", "x", "y", "title"}.

    type is one of CHART_TYPES, "kpi" (a single row of numbers) or "none"
    (show the table). x and y are still filled in for "none" when the result
    could be charted, so the user can switch a chart on.
    """
    title = (title or "").strip()
    names = [column["name"] for column in columns]
    kinds = {column["name"]: column["kind"] for column in columns}
    numeric = [name for name in names if kinds[name] == "number"]
    nothing = {"type": "none", "x": None, "y": [], "title": title}

    if not rows or not numeric:
        return nothing
    if len(rows) == 1:
        return {"type": "kpi", "x": None, "y": numeric[:_MAX_SERIES], "title": title}

    lookup = {name.lower(): name for name in names}
    x = lookup.get((suggested_x or "").strip().strip('"').lower())
    if x is None:
        non_numeric = [name for name in names if name not in numeric]
        x = non_numeric[0] if non_numeric else names[0]

    wanted = [lookup.get((name or "").strip().strip('"').lower()) for name in suggested_y or []]
    y = [name for name in dict.fromkeys(wanted) if name in numeric and name != x]
    if not y:
        y = [name for name in numeric if name != x]
    y = y[:_MAX_SERIES]
    if not y:
        return nothing

    chart_type = (suggested_type or "").strip().lower()
    chart_type = _ALIASES.get(chart_type, chart_type)
    if chart_type == "none":
        return {"type": "none", "x": x, "y": y, "title": title}
    if chart_type not in CHART_TYPES:
        chart_type = "line" if kinds[x] == "date" else "bar"
    if chart_type == "share" and not _splits_one_whole(names, rows, y):
        chart_type = "bar"
    if chart_type == "scatter" and kinds[x] != "number":
        chart_type = "bar"
    return {"type": chart_type, "x": x, "y": y, "title": title}


def _splits_one_whole(names: list[str], rows: list[list], y: list[str]) -> bool:
    """True when the result is a few positive parts of a single measure."""
    if len(y) != 1 or len(rows) > _MAX_SHARE_PARTS:
        return False
    index = names.index(y[0])
    values = [row[index] for row in rows]
    return all(isinstance(value, (int, float)) and value >= 0 for value in values) and sum(values) > 0
