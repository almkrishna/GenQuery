import pytest

from backend.app.sqlguard import SQLValidationError, validate_select

TABLES = {"orders", "customers"}


@pytest.mark.parametrize(
    "sql",
    [
        'SELECT * FROM "orders"',
        "select count(*) from ORDERS;",
        "WITH top AS (SELECT customer_id FROM orders LIMIT 5) SELECT * FROM top JOIN customers USING (customer_id)",
        "SELECT * FROM orders UNION ALL SELECT * FROM orders",
        "SELECT * FROM main.orders",
        "SELECT o.*, d.day FROM orders o, generate_series(1, 3) AS d(day)",
        'WITH "Top ten" AS (SELECT * FROM orders LIMIT 10) SELECT * FROM "Top ten"',
    ],
)
def test_allows_read_only_queries(sql):
    assert validate_select(sql, TABLES)


@pytest.mark.parametrize(
    "sql",
    [
        "",
        "DROP TABLE orders",
        "DELETE FROM orders",
        "UPDATE orders SET quantity = 0",
        "INSERT INTO orders SELECT * FROM orders",
        "CREATE TABLE copy AS SELECT * FROM orders",
        "SELECT 1; DROP TABLE orders",
        "COPY orders TO 'out.csv'",
        "ATTACH 'other.db'",
        "INSTALL httpfs",
        "PRAGMA table_info('orders')",
        "SELECT * FROM read_csv('secrets.csv')",
        "SELECT * FROM 'secrets.csv'",
        "SELECT * FROM glob('*')",
        # A WITH name does not reach outside its own query, so DuckDB would read the file instead.
        'SELECT y.* FROM (WITH "secrets.csv" AS (SELECT 1) SELECT * FROM "secrets.csv") x, "secrets.csv" y',
        'WITH "secrets.csv" AS (SELECT * FROM "secrets.csv") SELECT * FROM "secrets.csv"',
        "SELECT * FROM query('DROP TABLE orders')",
        "SELECT getenv('PATH')",
        "SELECT * FROM secrets",
        "SELECT * FROM information_schema.tables",
        "SELECT * FROM other_db.main.orders",
        "this is not sql",
    ],
)
def test_blocks_everything_else(sql):
    with pytest.raises(SQLValidationError):
        validate_select(sql, TABLES)


def test_strips_trailing_semicolon():
    assert validate_select("SELECT 1 AS one FROM orders ; ", TABLES) == "SELECT 1 AS one FROM orders"
