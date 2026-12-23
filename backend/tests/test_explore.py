"""The column charts of the Explore page."""

from datetime import date, timedelta

import pandas as pd
import pytest

from backend.app.engine import QueryEngine
from backend.app.explore import column_charts

from .test_api import upload_samples


@pytest.fixture
def chart(tmp_path):
    """Loads one column of values and returns its chart."""
    engine = QueryEngine(tmp_path / "test.duckdb", tmp_path)

    def build(values, sql_type=None):
        engine._create_from_frame(engine._con, "t", pd.DataFrame({"my col": values, "row": range(len(values))}))
        if sql_type:
            engine._con.execute(f'ALTER TABLE t ALTER "my col" TYPE {sql_type}')
        profile = engine.profile("t")
        return column_charts(engine, {"table_name": "t", **profile}, 10)["my col"]

    yield build
    engine.close()


def pairs(chart):
    return [(bar["label"], bar["count"]) for bar in chart["bars"]]


def test_text_shows_the_most_common_values(chart):
    result = chart(["a"] * 5 + ["b"] * 4 + ["c"] * 3 + ["d"] * 2 + ["e", "f", "g", None])
    assert result["form"] == "top"
    assert pairs(result) == [("a", 5), ("b", 4), ("c", 3), ("d", 2), ("e", 1)]
    assert result["others"] == {"values": 2, "count": 2}
    assert chart(["yes", "no", "yes"])["others"] is None


def test_few_different_numbers_get_a_bar_each_in_order(chart):
    assert pairs(chart([3, 1, 3, 5, 3])) == [("1", 1), ("3", 3), ("5", 1)]


def test_many_numbers_are_grouped_into_round_ranges(chart):
    result = chart([value / 2 for value in range(0, 201)] * 2)  # 0 to 100 in halves
    assert result["form"] == "spread"
    assert pairs(result)[0] == ("0 to 10", 40) and pairs(result)[-1] == ("90 to 100", 42)
    assert sum(count for _, count in pairs(result)) == 402

    prices = chart([-3.75, -0.1, 0.1, 0.25, 0.3, 0.35, 0.7, 1.1, 1.2, 1.3, 1.45, 2.05, 2.2, 7.9])
    assert sum(count for _, count in pairs(prices)) == 14
    assert pairs(prices)[0][0] == "-4 to -3" and pairs(prices)[-1] == ("7 to 8", 1)
    assert ("3 to 4", 0) in pairs(prices)  # empty ranges stay visible


def test_dates_are_counted_in_steps_that_fit(chart):
    start = date(2025, 1, 1)
    days = pairs(chart([start + timedelta(days=n) for n in (0, 0, 3)]))
    assert days == [("1 Jan 2025", 2), ("2 Jan 2025", 0), ("3 Jan 2025", 0), ("4 Jan 2025", 1)]
    months = pairs(chart([start + timedelta(days=n) for n in range(0, 600)]))
    assert months[0] == ("Jan 2025", 31) and months[-1][0] == "Aug 2026" and len(months) == 20
    years = pairs(chart([date(year, 6, 1) for year in range(2000, 2026)]))
    assert years[0] == ("2000", 1) and len(years) == 26
    decades = pairs(chart([date(1948, 1, 1), date(1961, 1, 1), date(2003, 1, 1)]))
    assert decades[0] == ("1940s", 1) and decades[-1] == ("2000s", 1)
    hours = pairs(chart(pd.to_datetime(["2025-03-01 09:15", "2025-03-01 09:45", "2025-03-01 11:00"])))
    assert hours == [("1 Mar 2025, 09:00", 2), ("1 Mar 2025, 10:00", 0), ("1 Mar 2025, 11:00", 1)]
    zoned = chart(pd.to_datetime(["2025-03-01", "2025-05-01", "2026-02-01"]), "TIMESTAMP WITH TIME ZONE")
    assert zoned["form"] == "spread" and sum(count for _, count in pairs(zoned)) == 3


@pytest.mark.parametrize(
    ("values", "note"),
    [
        ([None, None], "empty"),
        (["same", "same"], "same value"),
        (["a", "b", "c"], "different"),
        (list(range(1, 40)), "running number"),
        ([float("inf"), 1.0, None], "too little"),
        ([date(1700, 1, 1), date(2200, 1, 1)], "Dates from"),
    ],
)
def test_columns_without_a_useful_chart_say_so(chart, values, note):
    result = chart(values)
    assert result["form"] == "none" and result["bars"] == [] and note in result["note"]


def test_charts_come_from_the_api_without_ai(client, llm):
    datasets = {dataset["table_name"]: dataset for dataset in upload_samples(client)["datasets"]}
    calls = len(llm.calls)
    charts = client.get(f"/api/datasets/{datasets['orders']['id']}/charts").json()
    assert set(charts) == {column["name"] for column in datasets["orders"]["columns"]}
    assert charts["order_id"]["note"] == "Every value is different."
    assert [bar["label"] for bar in charts["channel"]["bars"]] == ["Online", "Store", "Marketplace"]
    assert len(charts["order_date"]["bars"]) == 23 and charts["order_date"]["bars"][0]["label"] == "Jan 2025"
    for chart in charts.values():
        if chart["form"] != "none":
            others = chart["others"]["count"] if chart["others"] else 0
            assert sum(bar["count"] for bar in chart["bars"]) + others == 6000
    assert len(llm.calls) == calls
    assert client.get("/api/datasets/999/charts").status_code == 404
