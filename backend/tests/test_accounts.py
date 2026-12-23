"""Signing in, and keeping each person's files and chats to themselves."""

import json
import sqlite3
from datetime import timedelta

import duckdb
import pytest
from fastapi.testclient import TestClient

from backend.app import auth
from backend.app.auth import Accounts, AuthError
from backend.app.main import COOKIE, create_app
from backend.app.storage import Database, utcnow

from .conftest import PASSWORD, make_settings, sign_up, wait_for_folder
from .test_api import ask, upload_samples


def log_in(client, username, password=PASSWORD):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_first_visit_creates_the_first_account(app):
    with TestClient(app) as browser:
        assert browser.get("/api/auth/session").json() == {"user": None, "first_run": True, "allow_signup": True}
        response = browser.post("/api/auth/signup", json={"username": " Ana.K ", "password": PASSWORD})
        assert response.json() == {"user": {"id": 1, "username": "Ana.K"}, "first_run": False, "allow_signup": True}
        cookie = response.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=lax" in cookie and "max-age=2592000" in cookie
        assert browser.get("/api/datasets").status_code == 200

        stored = app_database(app)
        assert PASSWORD not in stored and browser.cookies[COOKIE] not in stored


def app_database(app):
    """Everything in the accounts tables, as text."""
    path = app.state.settings.database_url.removeprefix("sqlite:///")
    with sqlite3.connect(path) as con:
        return str(con.execute("SELECT * FROM users").fetchall() + con.execute("SELECT * FROM sign_ins").fetchall())


def test_signing_in_and_out(client, app):
    other = TestClient(app)
    assert log_in(other, "ANA").json()["user"]["username"] == "Ana"  # capitals do not matter
    assert other.get("/api/datasets").status_code == 200

    old_cookie = other.cookies[COOKIE]
    assert other.post("/api/auth/logout").json()["user"] is None
    assert other.get("/api/datasets").status_code == 401
    # The cookie is worthless after signing out, even if someone kept it. The other browser is not affected.
    other.cookies.set(COOKIE, old_cookie)
    assert other.get("/api/datasets").status_code == 401
    assert client.get("/api/datasets").status_code == 200

    wrong, unknown = log_in(other, "ana", "wrong password"), log_in(other, "nobody", PASSWORD)
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_guessing_passwords_is_slowed_down(client, app, monkeypatch):
    clock = [1000.0]
    monkeypatch.setattr(auth.time, "monotonic", lambda: clock[0])
    guesser = TestClient(app)
    for _ in range(5):
        assert log_in(guesser, "ana", "wrong password").status_code == 401
    blocked = log_in(guesser, "ana")  # even the right password has to wait now
    assert blocked.status_code == 429 and "30 seconds" in blocked.json()["detail"]
    clock[0] += 31
    assert log_in(guesser, "ana").status_code == 200


def test_a_sign_in_ends_after_the_set_time(client, monkeypatch):
    now = utcnow()
    monkeypatch.setattr(auth, "utcnow", lambda: now + timedelta(days=29))
    assert client.get("/api/datasets").status_code == 200
    monkeypatch.setattr(auth, "utcnow", lambda: now + timedelta(days=31))
    assert client.get("/api/datasets").status_code == 401


@pytest.mark.parametrize(
    ("username", "password", "status"),
    [
        ("a", PASSWORD, 400),
        ("../ana", PASSWORD, 400),
        ("ana/bob", PASSWORD, 400),
        ("bob.", PASSWORD, 400),  # Windows drops the dot, which would make it Bob's folder
        ("bob\n", "short", 400),
        ("con", PASSWORD, 400),
        ("LPT1.files", PASSWORD, 400),
        ("x" * 31, PASSWORD, 400),
        ("bob", "short", 400),
        ("bob", "x" * 201, 400),
        ("ANA", PASSWORD, 409),
    ],
)
def test_names_and_passwords_that_are_refused(client, app, username, password, status):
    response = TestClient(app).post("/api/auth/signup", json={"username": username, "password": password})
    assert response.status_code == status and response.json()["detail"]


def test_new_accounts_can_be_turned_off(tmp_path):
    settings = make_settings(tmp_path)
    settings.auth.allow_signup = False
    with TestClient(create_app(settings)) as browser:
        assert browser.get("/api/auth/session").json()["allow_signup"] is True  # someone has to be first
        sign_up(browser, "Ana")
        assert browser.get("/api/auth/session").json()["allow_signup"] is False
        response = browser.post("/api/auth/signup", json={"username": "Bob", "password": PASSWORD})
        assert response.status_code == 403


def test_every_data_route_needs_a_sign_in(client, app):
    """Goes through the API's own list of routes, so one added later is covered too."""
    public = {"/api/config", "/api/auth/session", "/api/auth/signup", "/api/auth/login", "/api/auth/logout"}
    stranger = TestClient(app)
    checked = 0
    for path, operations in app.openapi()["paths"].items():
        for method in operations:
            if path in public:
                continue
            url = path.replace("{dataset_id}", "1").replace("{conversation_id}", "1").replace("{message_id}", "1")
            options = {}
            if "upload" in path:
                options["files"] = [("files", ("a.csv", b"a\n1\n", "text/csv"))]
            elif method in ("post", "put", "patch"):
                options["json"] = {"question": "x", "sql": "SELECT 1", "title": "x", "pinned": True}
            if path == "/api/datasets/file":
                options["params"] = {"filename": "a.csv"}
            response = stranger.request(method, url, **options)
            assert response.status_code == 401, (method, path, response.status_code)
            checked += 1
    assert checked >= 18


def test_people_only_see_their_own_files_and_chats(client, app, llm, tmp_path):
    ana, bob = client, sign_up(TestClient(app), "Bob")
    upload_samples(ana, ["orders.csv"])
    llm.queue('SELECT COUNT(*) AS n FROM "orders"')
    message = ask(ana, "How many orders?")[-1]["message"]
    ana.put(f"/api/messages/{message['id']}/pin", json={"pinned": True})
    dataset = ana.get("/api/datasets").json()[0]

    assert bob.get("/api/datasets").json() == [] and bob.get("/api/files").json()["files"] == []
    assert bob.get("/api/conversations").json() == [] and bob.get("/api/pinned").json() == []
    assert bob.get("/api/conversations", params={"search": "orders"}).json() == []
    number, chat = message["id"], message["conversation_id"]
    for method, path, body in [
        ("get", f"/api/datasets/{dataset['id']}/preview", None),
        ("get", f"/api/datasets/{dataset['id']}/charts", None),
        ("delete", "/api/datasets/file?filename=orders.csv", None),
        ("get", f"/api/conversations/{chat}", None),
        ("patch", f"/api/conversations/{chat}", {"title": "Mine now"}),
        ("delete", f"/api/conversations/{chat}", None),
        ("post", f"/api/messages/{number}/run", {"sql": "SELECT 1"}),
        ("post", f"/api/messages/{number}/refresh", None),
        ("put", f"/api/messages/{number}/pin", {"pinned": False}),
        ("get", f"/api/messages/{number}/export", None),
    ]:
        response = bob.request(method, path, json=body)
        assert response.status_code in (400, 404) and "no longer exists" in response.text or "not in the" in response.text

    # The same file name is no conflict: each person has their own folder and their own table called orders.
    files = [("files", ("orders.csv", b"order_id\nB1\nB2\n", "text/csv"))]
    assert bob.post("/api/datasets/upload", files=files).json()["datasets"][0]["table_name"] == "orders"
    uploads = tmp_path / "data" / "uploads"
    assert (uploads / "ana" / "orders.csv").stat().st_size > (uploads / "bob" / "orders.csv").stat().st_size
    assert ana.get("/api/datasets").json()[0]["row_count"] == 6000
    llm.queue('SELECT COUNT(*) AS n FROM "orders"')
    events = ask(bob, "How many orders?", chat)  # asking inside Ana's chat starts a chat of his own
    assert events[-1]["message"]["rows"] == [[2]] and events[-1]["conversation"]["id"] != chat

    # Queries cannot reach across either, whatever they are made to look like.
    target = (uploads / "ana" / "orders.csv").as_posix()
    own = events[-1]["message"]["id"]
    for sql in (
        f"SELECT * FROM '{target}'",
        f'SELECT y.* FROM (WITH "{target}" AS (SELECT 1) SELECT * FROM "{target}") x, "{target}" y',
    ):
        assert bob.post(f"/api/messages/{own}/run", json={"sql": sql}).status_code == 400
    assert ana.get(f"/api/conversations/{chat}").json()["title"] == "How many orders?"


def test_other_websites_cannot_make_changes(client):
    for origin in ("cross-site", "same-site"):
        response = client.post("/api/datasets/samples", headers={"sec-fetch-site": origin})
        assert response.status_code == 403
    assert client.get("/api/datasets").json() == []
    assert client.post("/api/datasets/samples", headers={"sec-fetch-site": "same-origin"}).status_code == 200


def test_forgotten_password(client, app):
    accounts = Accounts(app.state.settings, Database(app.state.settings.database_url))
    accounts.set_password("ANA", "a new password")
    assert client.get("/api/datasets").status_code == 401  # signed out everywhere
    assert log_in(client, "ana").status_code == 401
    assert log_in(client, "ana", "a new password").status_code == 200
    with pytest.raises(AuthError, match="no account"):
        accounts.set_password("nobody", "a new password")
    with pytest.raises(AuthError, match="characters"):
        accounts.set_password("ana", "short")


# ----- coming from the version without accounts ---------------------------------------

OLD_TABLES = """
CREATE TABLE datasets (
    id INTEGER NOT NULL, filename VARCHAR(255) NOT NULL, sheet VARCHAR(255), table_name VARCHAR(255) NOT NULL,
    file_size INTEGER NOT NULL, row_count INTEGER NOT NULL, duplicate_rows INTEGER NOT NULL, description TEXT NOT NULL,
    columns JSON NOT NULL, suggested_questions JSON NOT NULL, ai_described BOOLEAN NOT NULL,
    created_at DATETIME NOT NULL, synced_at DATETIME NOT NULL, PRIMARY KEY (id), UNIQUE (table_name)
);
CREATE INDEX ix_datasets_filename ON datasets (filename);
CREATE TABLE conversations (
    id INTEGER NOT NULL, title VARCHAR(200) NOT NULL, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL,
    PRIMARY KEY (id)
);
CREATE TABLE messages (
    id INTEGER NOT NULL, conversation_id INTEGER NOT NULL, question TEXT NOT NULL, status VARCHAR(20) NOT NULL,
    sql TEXT NOT NULL, explanation TEXT NOT NULL, summary TEXT NOT NULL, error TEXT NOT NULL, chart JSON,
    columns JSON NOT NULL, rows JSON NOT NULL, row_count INTEGER NOT NULL, total_rows INTEGER, truncated BOOLEAN NOT NULL,
    edited BOOLEAN NOT NULL, elapsed_ms INTEGER NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY (id),
    FOREIGN KEY(conversation_id) REFERENCES conversations (id) ON DELETE CASCADE
);
CREATE INDEX ix_messages_conversation_id ON messages (conversation_id);
"""


def make_old_workspace(tmp_path):
    """A data folder as the previous version left it: one file, its table, and one chat."""
    uploads = tmp_path / "data" / "uploads"
    uploads.mkdir(parents=True)
    (uploads / "sales.csv").write_text("region,amount\nNorth,10\nSouth,20\n", encoding="utf-8")
    with duckdb.connect(str(tmp_path / "data" / "genquery.duckdb")) as tables:
        tables.execute("CREATE TABLE sales AS SELECT 'North' AS region, 10 AS amount UNION ALL SELECT 'South', 20")
    columns = [
        {"name": name, "type": kind, "kind": "text", "null_count": 0, "null_pct": 0.0, "distinct_count": 2, "min": None,
         "max": None, "avg": None, "samples": [], "description": f"The {name}."}
        for name, kind in (("region", "VARCHAR"), ("amount", "BIGINT"))
    ]
    now = "2026-12-01 10:00:00.000000"
    con = sqlite3.connect(tmp_path / "app.db")
    con.executescript(OLD_TABLES)
    con.execute(
        "INSERT INTO datasets VALUES (7, 'sales.csv', NULL, 'sales', 40, 2, 0, 'Sales by region.', ?, ?, 1, ?, ?)",
        (json.dumps(columns), json.dumps(["Which region sold most?"]), now, now),
    )
    con.execute("INSERT INTO conversations VALUES (3, 'Old chat', ?, ?)", (now, now))
    con.execute(
        "INSERT INTO messages VALUES (5, 3, 'Total?', 'answer', 'SELECT SUM(amount) AS total FROM sales', '', "
        "'The total is 30.', '', NULL, ?, '[[30]]', 1, NULL, 0, 0, 12, ?)",
        (json.dumps([{"name": "total", "type": "HUGEINT", "kind": "number"}]), now),
    )
    con.commit()
    con.close()


def test_the_first_account_takes_over_an_existing_workspace(tmp_path, llm):
    make_old_workspace(tmp_path)
    with TestClient(create_app(make_settings(tmp_path), llm=llm)) as ana:
        sign_up(ana, "Ana")
        (dataset,) = ana.get("/api/datasets").json()
        assert dataset["table_name"] == "sales" and dataset["description"] == "Sales by region."
        assert ana.get(f"/api/datasets/{dataset['id']}/preview").json()["rows"] == [["North", 10], ["South", 20]]
        (chat,) = ana.get("/api/conversations").json()
        assert chat["title"] == "Old chat"
        (message,) = ana.get(f"/api/conversations/{chat['id']}").json()["messages"]
        assert message["summary"] == "The total is 30." and message["pinned_at"] is None
        assert ana.post(f"/api/messages/{message['id']}/refresh").json()["rows"] == [[30]]

        # The file moved into Ana's folder and was read again there, keeping its description without an AI call.
        assert wait_for_folder(ana)["sales.csv"]["status"] == "ready"
        assert not (tmp_path / "data" / "uploads" / "sales.csv").exists()
        assert not (tmp_path / "data" / "genquery.duckdb").exists()
        assert ana.get("/api/datasets").json()[0]["description"] == "Sales by region." and llm.calls == []

        bob = sign_up(TestClient(ana.app), "Bob")
        assert bob.get("/api/datasets").json() == [] and bob.get("/api/conversations").json() == []

    # Starting again changes nothing, and tables whose database was lost come back from the files.
    (tmp_path / "data" / "tables" / "ana.duckdb").unlink()
    with TestClient(create_app(make_settings(tmp_path), llm=llm)) as ana:
        log_in(ana, "ana")
        assert wait_for_folder(ana)["sales.csv"]["tables"][0]["row_count"] == 2
        assert len(ana.get("/api/conversations").json()) == 1 and llm.calls == []
