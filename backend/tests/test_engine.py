import pandas as pd
import pytest

from backend.app.charts import build_chart
from backend.app.engine import LoadError, QueryEngine, QueryError, table_name_for


@pytest.fixture
def engine(tmp_path):
    engine = QueryEngine(tmp_path / "test.duckdb")
    yield engine
    engine.close()


def write_csv(tmp_path, name="Sales 2025.csv"):
    path = tmp_path / name
    path.write_text(
        "region,sold_on,amount,notes\n"
        "North,2025-01-05,120.50,first\n"
        "South,2025-01-06,80.00,\n"
        "North,2025-02-01,200.25,third\n"
        "North,2025-02-01,200.25,third\n",
        encoding="utf-8",
    )
    return path


def test_table_names_are_clean_and_unique():
    assert table_name_for("Sales 2025 (final)", set()) == "sales_2025_final"
    assert table_name_for("2025 sales", set()) == "t_2025_sales"
    assert table_name_for("order", set()) == "order_data"
    assert table_name_for("sales", {"sales", "sales_2"}) == "sales_3"


def test_csv_load_profile_and_query(engine, tmp_path):
    (table,) = engine.load_file(write_csv(tmp_path))
    assert table.table_name == "sales_2025"

    profile = engine.profile(table.table_name)
    assert profile["row_count"] == 4
    assert profile["duplicate_rows"] == 1
    columns = {column["name"]: column for column in profile["columns"]}
    assert columns["amount"]["kind"] == "number"
    assert columns["sold_on"]["kind"] == "date"
    assert columns["region"]["distinct_count"] == 2
    assert columns["region"]["samples"][0] == "North"
    assert columns["notes"]["null_count"] == 1
    assert columns["notes"]["null_pct"] == 25.0

    result = engine.run(
        'SELECT region, SUM(amount) AS total FROM "sales_2025" GROUP BY 1 ORDER BY 2 DESC', max_rows=10, timeout_seconds=10
    )
    assert [column["name"] for column in result.columns] == ["region", "total"]
    assert result.rows == [["North", 521.0], ["South", 80.0]]
    assert not result.truncated


def test_results_are_capped_and_counted(engine, tmp_path):
    engine.load_file(write_csv(tmp_path))
    result = engine.run('SELECT * FROM "sales_2025"', max_rows=2, timeout_seconds=10)
    assert result.row_count == 2
    assert result.truncated
    assert result.total_rows == 4


def test_query_errors_are_reported(engine, tmp_path):
    engine.load_file(write_csv(tmp_path))
    with pytest.raises(QueryError):
        engine.run('SELECT missing_column FROM "sales_2025"', max_rows=10, timeout_seconds=10)


def test_slow_queries_are_cancelled(engine):
    with pytest.raises(QueryError, match="cancelled"):
        engine.run("SELECT COUNT(*) FROM range(100000000000) a, range(1000) b", max_rows=10, timeout_seconds=0.5)


def test_excel_sheets_become_tables(engine, tmp_path):
    path = tmp_path / "Budget.xlsx"
    with pd.ExcelWriter(path) as writer:
        pd.DataFrame({"team": ["a", "b"], "budget": [10, 20]}).to_excel(writer, sheet_name="Plan", index=False)
        pd.DataFrame({"team": ["a"], "spent": [7.5], "mixed": ["x"]}).to_excel(writer, sheet_name="Actual", index=False)
        pd.DataFrame().to_excel(writer, sheet_name="Empty", index=False)
    tables = engine.load_file(path)
    assert [(table.sheet, table.table_name) for table in tables] == [("Plan", "budget_plan"), ("Actual", "budget_actual")]
    assert engine.profile("budget_plan")["row_count"] == 2

    # Reloading keeps the names it had, even when another file wants the same one.
    again = engine.load_file(path, preferred={"Plan": "budget_plan", "Actual": "budget_actual"}, taken={"other"})
    assert [table.table_name for table in again] == ["budget_plan", "budget_actual"]


def test_latin1_csv_still_loads(engine, tmp_path):
    path = tmp_path / "cafes.csv"
    path.write_bytes("name,city\nCafé Olé,Zürich\n".encode("latin-1"))
    (table,) = engine.load_file(path)
    result = engine.run(f'SELECT name FROM "{table.table_name}"', max_rows=5, timeout_seconds=10)
    assert result.rows == [["Café Olé"]]


def test_unreadable_file_raises_load_error(engine, tmp_path):
    path = tmp_path / "broken.parquet"
    path.write_text("this is not parquet", encoding="utf-8")
    with pytest.raises(LoadError):
        engine.load_file(path)


def test_chart_follows_the_result_shape():
    columns = [{"name": "month", "kind": "date"}, {"name": "revenue", "kind": "number"}, {"name": "label", "kind": "text"}]
    rows = [["2025-01-01", 10, "a"], ["2025-02-01", 20, "b"]]

    assert build_chart("line", "MONTH", ["revenue"], "t", columns, rows) == {
        "type": "line", "x": "month", "y": ["revenue"], "title": "t",
    }
    # Unknown columns and types fall back to something the data supports.
    assert build_chart("radar", "nope", ["nope"], "", columns, rows)["type"] == "line"
    assert build_chart("scatter", "label", ["revenue"], "", columns, rows)["type"] == "bar"
    assert build_chart("bar", "month", ["revenue"], "", columns, rows[:1])["type"] == "kpi"
    assert build_chart("bar", "label", [], "", [columns[2]], rows)["type"] == "none"
    # A pie request becomes a part-to-whole bar, but only for a few positive parts.
    assert build_chart("pie", "label", ["revenue"], "", columns, rows)["type"] == "share"
    assert build_chart("share", "label", ["revenue"], "", columns, rows * 5)["type"] == "bar"
    assert build_chart("share", "label", ["revenue"], "", columns, [["2025-01-01", -5, "a"], ["2025-02-01", 9, "b"]])["type"] == "bar"
