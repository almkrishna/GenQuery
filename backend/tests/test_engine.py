import pandas as pd
import pytest

from backend.app.charts import build_chart
from backend.app.engine import LoadError, QueryEngine, QueryError, table_name_for


@pytest.fixture
def engine(tmp_path):
    engine = QueryEngine(tmp_path / "test.duckdb", tmp_path)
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


def test_sql_can_only_read_files_in_its_own_folder(tmp_path):
    own, other = tmp_path / "ann", tmp_path / "anna"  # one name starts with the other on purpose
    own.mkdir()
    other.mkdir()
    write_csv(own)
    secret = write_csv(other, "secret.csv").as_posix()
    engine = QueryEngine(tmp_path / "ann.duckdb", own)
    try:
        engine.load_file(own / "Sales 2025.csv")
        for sql in (
            f"SELECT * FROM read_csv('{secret}')",
            f"SELECT * FROM '{secret}'",
            f"SELECT * FROM '{own.as_posix()}/../anna/secret.csv'",
            f"COPY sales_2025 TO '{other.as_posix()}/copy.csv'",
            f"ATTACH '{other.as_posix()}/other.duckdb'",
            "SET enable_external_access = true",
            "SET allowed_directories = []",
        ):
            with pytest.raises(QueryError):
                engine.run(sql, max_rows=10, timeout_seconds=10)
        assert sorted(path.name for path in other.iterdir()) == ["secret.csv"]
    finally:
        engine.close()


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


def test_rows_added_with_other_line_ends_keep_the_column_types(engine, tmp_path):
    path = tmp_path / "log.csv"
    path.write_bytes(b"day,amount,name\r\n" + b"2026-01-05,10,Ana\r\n" * 30)
    engine.load_file(path)
    before = [(column["name"], column["type"]) for column in engine.profile("log")["columns"]]

    with path.open("ab") as handle:
        handle.write('2026-02-01,20,"Zoë,\nLee"\n'.encode())
    engine.load_file(path)
    after = engine.profile("log")
    assert [(column["name"], column["type"]) for column in after["columns"]] == before
    assert after["row_count"] == 31
    assert engine.run("SELECT day, amount, name FROM log WHERE amount = 20", 5, 10).rows == [["2026-02-01", 20, "Zoë,\nLee"]]
    assert [entry.name for entry in tmp_path.glob("*.tmp")] == []


def test_latin1_csv_still_loads(engine, tmp_path):
    path = tmp_path / "cafes.csv"
    path.write_bytes("name,city,opened\nCafé Olé,Zürich,2025-03-01\n".encode("latin-1"))
    (table,) = engine.load_file(path)
    result = engine.run(f'SELECT name, opened FROM "{table.table_name}"', max_rows=5, timeout_seconds=10)
    assert result.rows == [["Café Olé", "2025-03-01"]]
    assert result.columns[1]["kind"] == "date"


def test_unreadable_file_raises_load_error(engine, tmp_path):
    path = tmp_path / "broken.parquet"
    path.write_text("this is not parquet", encoding="utf-8")
    with pytest.raises(LoadError):
        engine.load_file(path)

    path = tmp_path / "locked.xlsx"
    path.write_bytes(bytes.fromhex("D0CF11E0A1B11AE1") + bytes(2000))  # how a password-protected workbook starts
    with pytest.raises(LoadError, match="not a readable .xlsx workbook"):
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
