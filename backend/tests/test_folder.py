"""The data folder: files copied in, changed or removed by hand are noticed without pressing Sync."""

import os
import shutil
import time

import pytest

from backend.app import catalog

from .conftest import wait_for_folder


@pytest.fixture
def folder(client, tmp_path):
    client.get("/api/files")  # opens the workspace, which makes the folder
    return tmp_path / "data" / "uploads" / "ana"


def write(path, *rows):
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")


def tables(client):
    return {dataset["table_name"]: dataset for dataset in client.get("/api/datasets").json()}


def described(llm):
    return [name for name, _ in llm.calls].count("CatalogDocs")


def wait_until(condition, timeout=15):
    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def test_files_copied_into_the_folder_load_by_themselves(client, folder, llm):
    before = client.get("/api/files").json()
    assert before["files"] == [] and before["folder"].endswith("ana")

    write(folder / "regions.csv", "region,manager", "North,Ana", "South,Raj")
    files = wait_for_folder(client)
    assert files["regions.csv"]["status"] == "ready"
    assert files["regions.csv"]["tables"] == [{"sheet": None, "table_name": "regions", "row_count": 2}]
    assert files["regions.csv"]["size"] > 0 and files["regions.csv"]["loaded_at"]
    assert client.get("/api/files").json()["revision"] != before["revision"]

    # The description follows, for the new file only.
    wait_until(lambda: tables(client)["regions"]["description"] == "Rows of regions.")
    write(folder / "teams.csv", "team,size", "Red,4")
    wait_for_folder(client)
    wait_until(lambda: tables(client)["teams"]["ai_described"])
    assert described(llm) == 2 and 'Table "regions"' not in llm.calls[-1][1]


def test_new_rows_reload_without_an_ai_call_and_new_columns_with_one(client, folder, llm):
    write(folder / "sales.csv", "region,amount", "North,10")
    wait_for_folder(client)
    wait_until(lambda: tables(client)["sales"]["ai_described"])
    first = tables(client)["sales"]

    write(folder / "sales.csv", "region,amount", "North,10", "South,20", "West,30")
    assert wait_for_folder(client)["sales.csv"]["tables"][0]["row_count"] == 3
    again = tables(client)["sales"]
    assert again["id"] == first["id"] and again["description"] == "Rows of sales."
    assert again["suggested_questions"] == first["suggested_questions"]
    assert described(llm) == 1

    write(folder / "sales.csv", "region,amount,year", "North,10,2025")
    wait_for_folder(client)
    wait_until(lambda: described(llm) == 2 and tables(client)["sales"]["ai_described"])
    assert tables(client)["sales"]["column_count"] == 3


def test_removed_files_leave_the_list(client, folder):
    write(folder / "sales.csv", "region,amount", "North,10")
    write(folder / "teams.csv", "team,size", "Red,4")
    wait_for_folder(client)
    (folder / "sales.csv").unlink()
    assert set(wait_for_folder(client)) == {"teams.csv"}
    wait_until(lambda: set(tables(client)) == {"teams"})


def test_files_that_cannot_be_loaded_say_why(client, folder):
    (folder / "broken.parquet").write_bytes(b"this is not parquet")
    (folder / "notes.docx").write_bytes(b"a document")
    for ignored in ("~$budget.xlsx", ".hidden.csv", "Thumbs.db", "big.csv.part"):
        (folder / ignored).write_bytes(b"x")
    files = wait_for_folder(client)
    assert set(files) == {"broken.parquet", "notes.docx"}
    assert files["broken.parquet"]["status"] == "error" and files["broken.parquet"]["error"]
    assert files["notes.docx"]["status"] == "error" and "not supported" in files["notes.docx"]["error"]

    # A failure is not tried again and again, but a corrected file is.
    revision = client.get("/api/files").json()["revision"]
    for _ in range(5):
        client.get("/api/files")
        time.sleep(0.02)
    assert client.get("/api/files").json()["revision"] == revision
    shutil.copyfile(folder / "notes.docx", folder / "other.txt")
    assert client.delete("/api/datasets/file", params={"filename": "notes.docx"}).status_code == 200
    assert set(wait_for_folder(client)) == {"broken.parquet", "other.txt"}


def test_a_file_still_being_copied_is_left_alone(client, folder, monkeypatch):
    monkeypatch.setattr(catalog, "_SETTLE_SECONDS", 0.6)
    path = folder / "sales.csv"
    write(path, "region,amount", "North,10")
    for size in range(5):  # keeps growing for longer than the settling time
        assert client.get("/api/files").json()["files"][0]["status"] == "loading"
        time.sleep(0.2)
        with path.open("a", encoding="utf-8") as handle:
            handle.write(f"South,{size}\n")
    assert tables(client) == {}
    assert wait_for_folder(client)["sales.csv"]["tables"][0]["row_count"] == 6


def test_same_size_edits_are_noticed_by_their_time(client, folder):
    path = folder / "sales.csv"
    write(path, "region,amount", "North,10")
    wait_for_folder(client)
    write(path, "region,amount", "North,99")
    os.utime(path, ns=(time.time_ns(), path.stat().st_mtime_ns + 5_000_000))
    wait_for_folder(client)
    dataset = tables(client)["sales"]
    assert client.get(f"/api/datasets/{dataset['id']}/preview").json()["rows"] == [["North", 99]]


def test_uploading_a_file_that_is_open_elsewhere_explains_it(client, folder, monkeypatch):
    write(folder / "sales.csv", "region,amount", "North,10")
    wait_for_folder(client)

    def refuse(*_, **__):
        raise PermissionError("in use")

    monkeypatch.setattr(catalog.os, "replace", refuse)
    files = [("files", ("sales.csv", b"region,amount\nSouth,1\n", "text/csv"))]
    report = client.post("/api/datasets/upload", files=files).json()
    assert "open in another program" in report["errors"][0]["error"]
    monkeypatch.setattr(catalog.Path, "unlink", refuse)
    response = client.delete("/api/datasets/file", params={"filename": "sales.csv"})
    assert response.status_code == 409 and "open in another program" in response.json()["detail"]
    monkeypatch.undo()
    assert set(tables(client)) == {"sales"}
