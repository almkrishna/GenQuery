"""App data kept through SQLAlchemy: accounts, the file catalog and the chat history."""

from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from sqlalchemy import (
    JSON,
    BigInteger,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    insert,
    inspect,
    select,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, sessionmaker


def utcnow() -> datetime:
    """Naive UTC timestamp, which every supported database stores the same way."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso(value: datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") + "Z" if value else None


class Base(DeclarativeBase):
    pass


class User(Base):
    """Someone who can sign in. Each person has their own files, tables and chats."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(30))
    # The name in lower case: it names the person's data folder, and makes "Ana" and "ana" one account.
    folder: Mapped[str] = mapped_column(String(30), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    def to_dict(self) -> dict:
        return {"id": self.id, "username": self.username, "folder": self.folder}


class SignIn(Base):
    """A signed-in browser. Its cookie is not stored, only a hash of it."""

    __tablename__ = "sign_ins"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime]


class DataFile(Base):
    """A file in someone's folder as it was when last read, so new and changed files stand out."""

    __tablename__ = "files"
    __table_args__ = (UniqueConstraint("user_id", "filename"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    filename: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column(BigInteger)
    modified_ns: Mapped[int] = mapped_column(BigInteger)
    error: Mapped[str] = mapped_column(Text, default="")  # why it could not be loaded, empty when it was
    loaded_at: Mapped[datetime] = mapped_column(default=utcnow)


class Dataset(Base):
    """One queryable table, loaded from an uploaded file (or one sheet of it)."""

    __tablename__ = "datasets"
    __table_args__ = (UniqueConstraint("user_id", "table_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    # Empty only for data from before there were accounts, until the first account takes it over.
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, default=None)
    filename: Mapped[str] = mapped_column(String(255), index=True)
    sheet: Mapped[str | None] = mapped_column(String(255), default=None)
    table_name: Mapped[str] = mapped_column(String(255))
    file_size: Mapped[int] = mapped_column(default=0)
    row_count: Mapped[int] = mapped_column(default=0)
    duplicate_rows: Mapped[int] = mapped_column(default=0)
    description: Mapped[str] = mapped_column(Text, default="")
    columns: Mapped[list] = mapped_column(JSON, default=list)
    suggested_questions: Mapped[list] = mapped_column(JSON, default=list)
    ai_described: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    synced_at: Mapped[datetime] = mapped_column(default=utcnow)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "filename": self.filename,
            "sheet": self.sheet,
            "table_name": self.table_name,
            "file_size": self.file_size,
            "row_count": self.row_count,
            "column_count": len(self.columns or []),
            "duplicate_rows": self.duplicate_rows,
            "description": self.description,
            "columns": self.columns or [],
            "suggested_questions": self.suggested_questions or [],
            "ai_described": self.ai_described,
            "created_at": iso(self.created_at),
            "synced_at": iso(self.synced_at),
        }


class Conversation(Base):
    __tablename__ = "conversations"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, default=None)
    title: Mapped[str] = mapped_column(String(200), default="New chat")
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow)

    messages: Mapped[list["Message"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="Message.id"
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "created_at": iso(self.created_at),
            "updated_at": iso(self.updated_at),
        }


class Message(Base):
    """One question together with everything produced to answer it."""

    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    question: Mapped[str] = mapped_column(Text)
    # answer | clarify | refuse | error
    status: Mapped[str] = mapped_column(String(20), default="answer")
    sql: Mapped[str] = mapped_column(Text, default="")
    explanation: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    chart: Mapped[dict | None] = mapped_column(JSON, default=None)
    columns: Mapped[list] = mapped_column(JSON, default=list)
    rows: Mapped[list] = mapped_column(JSON, default=list)
    row_count: Mapped[int] = mapped_column(default=0)
    total_rows: Mapped[int | None] = mapped_column(default=None)
    truncated: Mapped[bool] = mapped_column(default=False)
    edited: Mapped[bool] = mapped_column(default=False)
    elapsed_ms: Mapped[int] = mapped_column(default=0)
    pinned_at: Mapped[datetime | None] = mapped_column(default=None)
    refreshed_at: Mapped[datetime | None] = mapped_column(default=None)
    # True when a refresh changed the rows, so the written answer describes earlier data.
    summary_outdated: Mapped[bool | None] = mapped_column(default=None)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    conversation: Mapped[Conversation] = relationship(back_populates="messages")

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "conversation_id": self.conversation_id,
            "question": self.question,
            "status": self.status,
            "sql": self.sql,
            "explanation": self.explanation,
            "summary": self.summary,
            "error": self.error,
            "chart": self.chart,
            "columns": self.columns or [],
            "rows": self.rows or [],
            "row_count": self.row_count,
            "total_rows": self.total_rows,
            "truncated": self.truncated,
            "edited": self.edited,
            "elapsed_ms": self.elapsed_ms,
            "pinned_at": iso(self.pinned_at),
            "refreshed_at": iso(self.refreshed_at),
            "summary_outdated": bool(self.summary_outdated),
            "created_at": iso(self.created_at),
        }


class Database:
    def __init__(self, url: str):
        connect_args = {}
        if url.startswith("sqlite"):
            connect_args["check_same_thread"] = False
            connect_args["timeout"] = 30  # seconds to wait for another save; on a busy computer one can take a while
            path = url.split("sqlite:///", 1)[-1]
            if path and path != ":memory:":
                Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.engine = create_engine(url, connect_args=connect_args)
        self._sessions = sessionmaker(self.engine, expire_on_commit=False)
        Base.metadata.create_all(self.engine)
        self._upgrade()

    def _upgrade(self) -> None:
        """Adds the columns this version needs to tables made by an earlier one. Rows are kept."""
        existing = inspect(self.engine)
        for table in (Dataset.__table__, Conversation.__table__, Message.__table__):
            present = {column["name"] for column in existing.get_columns(table.name)}
            missing = [column for column in table.columns if column.name not in present]
            if not missing:
                continue
            with self.engine.begin() as connection:
                if self.engine.dialect.name == "sqlite":
                    connection.exec_driver_sql("BEGIN")  # otherwise SQLite commits each step on its own
                if table is Dataset.__table__:
                    # Table names were unique across the app and are now unique per person. SQLite
                    # cannot drop that rule from a table, so the table is made again with its rows.
                    # They are numbered afresh: Postgres does not count ids that it is handed.
                    columns = [c for c in table.columns if c.name in present and not c.primary_key]
                    kept = select(*columns).order_by(table.c.id)
                    rows = [dict(row) for row in connection.execute(kept).mappings()]
                    table.drop(connection)
                    table.create(connection)
                    if rows:
                        connection.execute(insert(table), rows)
                    continue
                for column in missing:
                    kind = column.type.compile(self.engine.dialect)
                    connection.execute(text(f"ALTER TABLE {table.name} ADD COLUMN {column.name} {kind}"))
                for index in table.indexes:
                    index.create(connection, checkfirst=True)

    @contextmanager
    def session(self) -> Iterator[Session]:
        """A session that commits on success and rolls back on error."""
        session = self._sessions()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def close(self) -> None:
        self.engine.dispose()
