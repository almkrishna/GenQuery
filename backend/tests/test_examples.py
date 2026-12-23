"""The example answers on the landing page have to match the sample data they say they come from."""

import json
from pathlib import Path

import pytest

from backend.app.engine import QueryEngine
from backend.app.sqlguard import validate_select

ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = json.loads((ROOT / "frontend/src/components/landing/examples.json").read_text(encoding="utf-8"))
DECIMALS = {"money": 0, "percent": 1, "orders": 0}


@pytest.fixture(scope="module")
def engine(tmp_path_factory):
    engine = QueryEngine(tmp_path_factory.mktemp("examples") / "test.duckdb", ROOT / "sample_data")
    for path in sorted((ROOT / "sample_data").glob("*.csv")):
        engine.load_file(path)
    yield engine
    engine.close()


@pytest.mark.parametrize("example", [EXAMPLES["hero"], *EXAMPLES["questions"]], ids=lambda example: example["question"])
def test_example_matches_the_sample_data(engine, example):
    sql = validate_select(example["sql"], engine.table_names())
    found = engine.run(sql, 100, 30).rows
    if example["form"] == "spread":
        found = [[month[:10], value] for month, value in found]
    decimals = DECIMALS[example["unit"]]
    assert [[label, round(value, decimals)] for label, value in found] == example["rows"]
