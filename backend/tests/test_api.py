"""End-to-end checks of the API with a scripted AI model."""

import json
from pathlib import Path

from backend.app.storage import Database

SAMPLES = Path(__file__).resolve().parents[2] / "sample_data"

REVENUE_BY_CATEGORY = """
SELECT p."category" AS category, ROUND(SUM(o."quantity" * o."unit_price"), 2) AS revenue
FROM "orders" o JOIN "products" p ON o."product_id" = p."product_id"
GROUP BY 1 ORDER BY 2 DESC
"""


def ask(client, question, conversation_id=None):
    """Posts a question and returns the list of streamed events."""
    response = client.post("/api/chat", json={"question": question, "conversation_id": conversation_id})
    assert response.status_code == 200
    return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]


def upload_samples(client, names=("orders.csv", "products.csv", "customers.csv")):
    files = [("files", (name, (SAMPLES / name).read_bytes(), "text/csv")) for name in names]
    response = client.post("/api/datasets/upload", files=files)
    assert response.status_code == 200
    return response.json()


def test_config_reports_ai_state(client, client_without_ai):
    assert client.get("/api/config").json()["llm"]["configured"] is True
    config = client_without_ai.get("/api/config").json()
    assert config["llm"]["configured"] is False
    assert config["name"] == "GenQuery"
    assert config["has_samples"] is True


def test_upload_profiles_and_describes_files(client, llm):
    report = upload_samples(client)
    assert report["errors"] == []
    assert report["ai"] == {"used": True, "message": None}
    assert sorted(report["loaded"]) == ["customers.csv", "orders.csv", "products.csv"]

    datasets = {dataset["table_name"]: dataset for dataset in report["datasets"]}
    assert set(datasets) == {"orders", "products", "customers"}
    assert datasets["orders"]["row_count"] == 6000
    assert datasets["orders"]["column_count"] == 10
    assert datasets["orders"]["description"] == "Rows of orders."
    assert datasets["orders"]["suggested_questions"] == ["How many rows are in orders?"]
    # Three small files are described in a single AI call.
    assert [name for name, _ in llm.calls] == ["CatalogDocs"]

    preview = client.get(f"/api/datasets/{datasets['products']['id']}/preview?limit=5").json()
    assert len(preview["rows"]) == 5
    assert preview["columns"][0]["name"] == "product_id"


def test_upload_rejects_bad_files(client):
    files = [
        ("files", ("notes.txt", b"hello", "text/plain")),
        ("files", ("empty.csv", b"", "text/csv")),
        ("files", ("broken.parquet", b"not parquet", "application/octet-stream")),
    ]
    report = client.post("/api/datasets/upload", files=files).json()
    assert report["datasets"] == []
    assert {error["filename"] for error in report["errors"]} == {"notes.txt", "empty.csv", "broken.parquet"}


def test_question_to_answer(client, llm):
    upload_samples(client)
    llm.queue(REVENUE_BY_CATEGORY, chart=("bar", "category", ["revenue"]))
    events = ask(client, "Revenue by category?")

    assert events[-1]["type"] == "done"
    chat_id = events[-1]["conversation"]["id"]
    assert [event["step"] for event in events if event["type"] == "step"] == ["schema", "sql", "run", "summary"]

    message = events[-1]["message"]
    assert message["status"] == "answer"
    assert message["summary"] == "Here is the answer."
    assert message["chart"] == {"type": "bar", "x": "category", "y": ["revenue"], "title": "Test chart"}
    assert [column["name"] for column in message["columns"]] == ["category", "revenue"]
    assert message["row_count"] == 6
    assert message["rows"][0][1] >= message["rows"][-1][1]

    # The prompt carried the schema, and the summary saw the result rows.
    sql_prompt = next(prompt for name, prompt in llm.calls if name == "SqlPlan")
    assert 'Table "orders": 6,000 rows' in sql_prompt and "Question: Revenue by category?" in sql_prompt
    summary_prompt = next(prompt for name, prompt in llm.calls if name == "summary")
    assert "category | revenue" in summary_prompt

    # A follow-up in the same chat sees the earlier question.
    llm.queue('SELECT COUNT(*) AS orders FROM "orders"')
    follow_up = ask(client, "And how many orders?", chat_id)
    assert follow_up[-1]["conversation"]["id"] == chat_id
    assert follow_up[-1]["message"]["chart"]["type"] == "kpi"
    assert "Question: Revenue by category?" in llm.calls[-2][1]

    conversation = client.get(f"/api/conversations/{chat_id}").json()
    assert [m["question"] for m in conversation["messages"]] == ["Revenue by category?", "And how many orders?"]
    assert client.get("/api/conversations").json()[0]["title"] == "Revenue by category?"


def test_failing_query_is_retried_once(client, llm):
    upload_samples(client, ["orders.csv"])
    llm.queue('SELECT "nope" FROM "orders"')
    llm.queue('SELECT COUNT(*) AS n FROM "orders"')
    events = ask(client, "How many orders?")
    assert "fix" in [event.get("step") for event in events]
    assert events[-1]["message"]["status"] == "answer"
    assert "Your previous query failed" in llm.calls[-2][1]

    # Two failures in a row end with an error that keeps the SQL for the user to fix.
    llm.queue("DELETE FROM orders")
    llm.queue("DROP TABLE orders")
    events = ask(client, "Delete everything")
    message = events[-1]["message"]
    assert message["status"] == "error"
    assert "Only SELECT" in message["error"]
    assert message["sql"] == "DROP TABLE orders"
    assert client.get("/api/datasets").json()[0]["row_count"] == 6000


def test_a_fix_that_changes_nothing_gets_one_more_try(client, llm):
    upload_samples(client, ["orders.csv"])
    wrong = 'SELECT COUNT(*) AS n FROM "orders" WHERE strftime("%Y", "order_date") = \'2026\''
    llm.queue(wrong)
    llm.queue(wrong.replace(" WHERE", "\nWHERE"))  # the same query, only laid out differently
    llm.queue('SELECT COUNT(*) AS n FROM "orders" WHERE strftime("order_date", \'%Y\') = \'2026\'')
    events = ask(client, "How many orders in 2026?")
    assert events[-1]["message"]["status"] == "answer"
    first, second, third = [prompt for name, prompt in llm.calls if name == "SqlPlan"]
    assert "Your previous query failed" not in first
    assert "Your previous query failed" in second and "You sent the same query again" not in second
    assert "You sent the same query again" in third

    # It happens once: the third time the same query fails, the error is shown.
    for _ in range(3):
        llm.queue(wrong)
    message = ask(client, "How many orders in 2026?")[-1]["message"]
    assert message["status"] == "error" and message["sql"] == wrong
    assert not llm.plans


def test_clarify_and_failures_are_stored_as_messages(client, llm):
    upload_samples(client, ["orders.csv"])
    llm.queue(action="clarify", message="Do you mean by month or by year?")
    events = ask(client, "Show me the trend")
    assert events[-1]["message"]["status"] == "clarify"
    assert events[-1]["message"]["summary"] == "Do you mean by month or by year?"

    # A summary that fails still leaves the result on screen with a plain sentence.
    llm.fail_summary = True
    llm.queue('SELECT "channel", COUNT(*) AS n FROM "orders" GROUP BY 1')
    events = ask(client, "Orders by channel")
    assert events[-1]["message"]["status"] == "answer"
    assert events[-1]["message"]["summary"] == "The query returned 3 rows."
    assert any(event["type"] == "summary_reset" for event in events)


def test_no_key_and_no_files_give_clear_errors(client_without_ai, client):
    assert "Add a file first" in ask(client, "Anything?")[-1]["message"]["error"]

    report = upload_samples(client_without_ai, ["products.csv"])
    assert report["ai"]["used"] is False and "no API key" in report["ai"]["message"]
    assert report["datasets"][0]["row_count"] == 30
    assert "GEMINI_API_KEY" in ask(client_without_ai, "Anything?")[-1]["message"]["error"]

    assert client.post("/api/chat", json={"question": "   "}).status_code == 400


def test_edit_sql_and_export(client, llm):
    upload_samples(client, ["orders.csv"])
    llm.queue('SELECT "channel", COUNT(*) AS n FROM "orders" GROUP BY 1', chart=("bar", "channel", ["n"]))
    message = ask(client, "Orders by channel")[-1]["message"]

    edited = client.post(
        f"/api/messages/{message['id']}/run",
        json={"sql": 'SELECT "status", COUNT(*) AS n FROM "orders" GROUP BY 1 ORDER BY 2 DESC'},
    )
    assert edited.status_code == 200
    body = edited.json()
    assert body["edited"] is True and body["row_count"] == 4
    assert body["chart"]["x"] == "status"
    assert body["rows"][0][0] == "Delivered"

    blocked = client.post(f"/api/messages/{message['id']}/run", json={"sql": "DELETE FROM orders"})
    assert blocked.status_code == 400

    export = client.get(f"/api/messages/{message['id']}/export")
    assert export.status_code == 200
    lines = export.text.lstrip("﻿").strip().splitlines()
    assert lines[0] == "status,n" and len(lines) == 5


def test_delete_and_sync(client, tmp_path):
    upload_samples(client, ["orders.csv", "products.csv"])
    assert client.delete("/api/datasets/file", params={"filename": "orders.csv"}).status_code == 200
    assert [d["table_name"] for d in client.get("/api/datasets").json()] == ["products"]
    assert client.delete("/api/datasets/file", params={"filename": "orders.csv"}).status_code == 404

    # A file dropped into the folder by hand appears after Sync; one removed by hand disappears.
    uploads = tmp_path / "data" / "uploads" / "ana"
    (uploads / "regions.csv").write_text("region,manager\nNorth,Ana\nSouth,Raj\n", encoding="utf-8")
    (uploads / "products.csv").unlink()
    report = client.post("/api/datasets/sync").json()
    assert report["loaded"] == ["regions.csv"]
    assert report["removed"] == ["products.csv"]
    assert [d["table_name"] for d in report["datasets"]] == ["regions"]
    assert report["datasets"][0]["description"] == "Rows of regions."


def test_sample_data_button(client):
    report = client.post("/api/datasets/samples").json()
    assert sorted(report["loaded"]) == ["customers.csv", "orders.csv", "products.csv"]
    assert len(report["datasets"]) == 3


def test_pinned_answers_refresh_with_the_current_data(client, llm, tmp_path):
    folder = tmp_path / "data" / "uploads" / "ana"
    (folder / "sales.csv").write_text("region,amount\nNorth,10\nSouth,20\n", encoding="utf-8")
    client.post("/api/datasets/sync")
    llm.queue('SELECT "region", SUM("amount") AS total FROM "sales" GROUP BY 1', chart=("bar", "region", ["total"]))
    message = ask(client, "Sales by region?")[-1]["message"]
    assert message["pinned_at"] is None and client.get("/api/pinned").json() == []

    assert client.put(f"/api/messages/{message['id']}/pin", json={"pinned": True}).json()["pinned_at"]
    (pinned,) = client.get("/api/pinned").json()
    assert pinned["question"] == "Sales by region?" and pinned["conversation_id"] == message["conversation_id"]

    # The same data again: the written answer still holds.
    calls = len(llm.calls)
    same = client.post(f"/api/messages/{message['id']}/refresh").json()
    assert same["refreshed_at"] and same["summary_outdated"] is False

    # New data: the rows follow, and the text is kept but marked as written for the earlier rows.
    (folder / "sales.csv").write_text("region,amount\nNorth,10\nSouth,20\nWest,99\n", encoding="utf-8")
    client.post("/api/datasets/sync")
    calls = len(llm.calls)
    report = client.post("/api/pinned/refresh").json()
    assert report["errors"] == [] and report["pinned"][0]["refreshed_at"]
    fresh = client.get(f"/api/conversations/{message['conversation_id']}").json()["messages"][0]
    assert sorted(row[0] for row in fresh["rows"]) == ["North", "South", "West"]
    assert fresh["summary"] == "Here is the answer." and fresh["summary_outdated"] is True
    assert fresh["edited"] is False and fresh["chart"]["type"] == "bar"
    assert len(llm.calls) == calls  # refreshing never asks the AI

    # A pinned answer whose table is gone keeps its last result and says why.
    client.delete("/api/datasets/file", params={"filename": "sales.csv"})
    report = client.post("/api/pinned/refresh").json()
    assert report["errors"][0]["question"] == "Sales by region?" and "Unknown table" in report["errors"][0]["error"]
    assert client.get(f"/api/conversations/{message['conversation_id']}").json()["messages"][0]["row_count"] == 3

    client.put(f"/api/messages/{message['id']}/pin", json={"pinned": False})
    assert client.get("/api/pinned").json() == []


def test_chats_can_be_searched_and_renamed(client, llm):
    upload_samples(client, ["orders.csv"])
    llm.queue('SELECT COUNT(*) AS n FROM "orders"')
    first = ask(client, "How many orders are there?")[-1]["conversation"]
    llm.queue('SELECT "channel", COUNT(*) AS n FROM "orders" GROUP BY 1')
    ask(client, "Split that by channel, 100% of them", first["id"])
    llm.queue('SELECT MAX("quantity") AS most FROM "orders"')
    second = ask(client, "Biggest quantity?")[-1]["conversation"]

    def found(words):
        return [chat["id"] for chat in client.get("/api/conversations", params={"search": words}).json()]

    assert found("") == [second["id"], first["id"]]
    assert found("  BIGGEST ") == [second["id"]]
    assert found("split that") == [first["id"]]  # a later question, not the title
    assert found("100%") == [first["id"]] and found("%") == [first["id"]]  # taken literally, not as a wildcard
    assert found("nothing like this") == []

    renamed = client.patch(f"/api/conversations/{first['id']}", json={"title": "  Order   counts "}).json()
    assert renamed["title"] == "Order counts" and found("order counts") == [first["id"]]
    assert client.patch(f"/api/conversations/{first['id']}", json={"title": "  "}).status_code == 400
    assert client.patch("/api/conversations/999", json={"title": "x"}).status_code == 404


def test_a_slow_save_is_waited_for(app):
    """On a busy computer one save can take seconds. Everything else waits for it instead of failing."""
    database = Database(app.state.settings.database_url)
    with database.engine.connect() as connection:
        assert connection.exec_driver_sql("PRAGMA busy_timeout").scalar() == 30_000  # milliseconds
    database.close()
