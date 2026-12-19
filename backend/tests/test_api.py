"""End-to-end checks of the API with a scripted AI model."""

import json
from pathlib import Path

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
    llm.queue("DROP TABLE orders")
    llm.queue("DROP TABLE orders")
    events = ask(client, "Delete everything")
    message = events[-1]["message"]
    assert message["status"] == "error"
    assert "Only SELECT" in message["error"]
    assert message["sql"] == "DROP TABLE orders"
    assert client.get("/api/datasets").json()[0]["row_count"] == 6000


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
    uploads = tmp_path / "data" / "uploads"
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
