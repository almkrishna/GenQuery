"""Answers a question: write SQL, check it, run it, and describe the result."""

from __future__ import annotations

import time
from typing import Iterator

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .catalog import Catalog
from .charts import build_chart
from .config import Settings
from .engine import QueryEngine, QueryError, QueryResult
from .llm import LLMError, LLMProvider
from .sqlguard import SQLValidationError, validate_select
from .storage import Conversation, Database, Message, utcnow

NO_KEY_MESSAGE = (
    "No AI key is set yet. Open the .env file in the GenQuery folder (copy .env.example to .env "
    "if it is missing), paste your Gemini API key after GEMINI_API_KEY=, and restart the app."
)

STEP_LABELS = {
    "schema": "Reading your tables",
    "sql": "Writing the query",
    "run": "Running the query",
    "fix": "Fixing the query",
    "summary": "Writing the answer",
}

SAME_QUERY_HINT = (
    "You sent the same query again, so it failed again. Change the part the error points to. "
    "Double quotes are only for table and column names; text and date formats need single quotes.\n"
)


_MAX_TITLE = 120  # longest name a chat can be given


class ChartPlan(BaseModel):
    type: str
    x: str
    y: list[str]
    title: str


class SqlPlan(BaseModel):
    action: str
    sql: str
    explanation: str
    message: str
    chart: ChartPlan


class AssistantError(Exception):
    """A request could not be handled. The message is safe to show."""


def _step(name: str) -> dict:
    return {"type": "step", "step": name, "label": STEP_LABELS[name]}


def _result_as_text(result: QueryResult, limit: int) -> str:
    """The first rows of a result as a small pipe-separated table for the prompt."""
    header = " | ".join(column["name"] for column in result.columns)
    lines = [header]
    for row in result.rows[:limit]:
        lines.append(" | ".join("" if value is None else str(value) for value in row))
    return "\n".join(lines)


def _comparable(rows: list[list]) -> list[str]:
    """Rows without their order and the last digits of sums, which can differ between runs on the same data."""
    return sorted(repr([float(f"{v:.9g}") if isinstance(v, float) else v for v in row]) for row in rows)


def _row_note(result: QueryResult, shown: int) -> str:
    total = result.total_rows if result.total_rows is not None else result.row_count
    if total == 0:
        return "the query returned no rows."
    if shown >= total:
        return f"{total:,} row{'s' if total != 1 else ''}, all shown below."
    return f"{total:,} rows in total; the first {shown:,} are shown below."


class Assistant:
    def __init__(
        self,
        settings: Settings,
        db: Database,
        engine: QueryEngine,
        catalog: Catalog,
        llm: LLMProvider | None,
        user_id: int,
    ):
        self.settings = settings
        self.db = db
        self.engine = engine
        self.catalog = catalog
        self.llm = llm
        self.user_id = user_id

    # ----- asking -----------------------------------------------------------------

    def ask(self, question: str, conversation_id: int | None = None) -> Iterator[dict]:
        """Yields progress events while answering, ending with a "done" event.

        Every path, including failures, stores a Message and reports it in
        "done" together with its chat, so the history always matches what the
        user saw.
        """
        started = time.perf_counter()
        question = (question or "").strip()
        if not question:
            raise AssistantError("Type a question first.")

        existing = self.conversation(conversation_id) if conversation_id else None
        draft: dict = {"question": question}

        def finish(**fields) -> Iterator[dict]:
            # A new chat is only created here, so a question that is stopped midway leaves nothing behind.
            chat_id = existing["id"] if existing else self._new_conversation(question)
            draft.update(fields, conversation_id=chat_id)
            draft["elapsed_ms"] = int((time.perf_counter() - started) * 1000)
            yield {"type": "done", "message": self._store(draft), "conversation": self._touch(chat_id)}

        datasets = self.catalog.list()
        if not datasets:
            yield from finish(status="error", error="Add a file first, then ask a question about it.")
            return
        if self.llm is None:
            yield from finish(status="error", error=NO_KEY_MESSAGE)
            return

        yield _step("schema")
        schema = self.catalog.schema_context(datasets)
        tables = {dataset["table_name"] for dataset in datasets}
        history = self._history(existing["id"]) if existing else ""
        system = self.settings.prompt("sql_system")

        yield _step("sql")
        feedback, attempt, previous = "", 0, ""
        allowed = self.settings.llm.max_sql_retries
        while True:
            prompt = self.settings.prompt(
                "sql_user", schema=schema, history=history, question=question, feedback=feedback
            )
            try:
                plan = self.llm.generate_json(system, prompt, SqlPlan)
            except LLMError as error:
                yield from finish(status="error", error=str(error))
                return

            action = plan.action.strip().lower()
            if action in ("clarify", "refuse"):
                fallback = "Could you say a bit more about what you want to see?"
                yield from finish(status=action, summary=plan.message.strip() or fallback)
                return

            sql = plan.sql
            try:
                sql = validate_select(sql, tables)
                yield {"type": "sql", "sql": sql, "explanation": plan.explanation.strip()}
                yield _step("run")
                result = self.engine.run(sql, self.settings.query.max_result_rows, self.settings.query.timeout_seconds)
                break
            except (SQLValidationError, QueryError) as error:
                repeated = attempt > 0 and sql.split() == previous.split()
                if repeated and attempt == self.settings.llm.max_sql_retries:
                    allowed += 1  # nothing was fixed, so that try does not count; this can happen once
                if attempt >= allowed:
                    yield from finish(
                        status="error",
                        sql=sql,
                        explanation=plan.explanation.strip(),
                        error=f"The query could not run: {error}",
                    )
                    return
                attempt += 1
                previous = sql
                feedback = (
                    "Your previous query failed. Write a corrected query.\n"
                    f"{SAME_QUERY_HINT if repeated else ''}"
                    f"Previous query:\n{sql}\n\nError:\n{error}"
                )
                yield _step("fix")

        chart = build_chart(plan.chart.type, plan.chart.x, plan.chart.y, plan.chart.title, result.columns, result.rows)
        answer = {
            "sql": sql,
            "explanation": plan.explanation.strip(),
            "chart": chart,
            "columns": result.columns,
            "rows": result.rows,
            "row_count": result.row_count,
            "total_rows": result.total_rows,
            "truncated": result.truncated,
        }
        yield {"type": "result", **answer}

        summary = ""
        if self.settings.llm.summarize_results:
            yield _step("summary")
            try:
                for piece in self._summarize(question, result):
                    summary += piece
                    yield {"type": "summary_delta", "text": piece}
            except LLMError as error:
                # The data is already on screen; a failed write-up should not hide it.
                summary = ""
                yield {"type": "summary_reset", "note": str(error)}
        if not summary.strip():
            summary = self._plain_summary(result.row_count, result.total_rows)
            yield {"type": "summary_delta", "text": summary}

        yield from finish(status="answer", summary=summary.strip(), **answer)

    def _summarize(self, question: str, result: QueryResult) -> Iterator[str]:
        shown = min(result.row_count, self.settings.query.summary_sample_rows)
        prompt = self.settings.prompt(
            "summary_user",
            question=question,
            row_note=_row_note(result, shown),
            result=_result_as_text(result, shown),
        )
        return self.llm.stream_text(self.settings.prompt("summary_system"), prompt)

    @staticmethod
    def _plain_summary(row_count: int, total_rows: int | None) -> str:
        total = total_rows if total_rows is not None else row_count
        if total == 0:
            return "The query ran, but no rows matched."
        return f"The query returned {total:,} row{'s' if total != 1 else ''}."

    # ----- running an answer's query again ----------------------------------------

    def rerun(self, message_id: int, sql: str) -> dict:
        """Runs SQL the user edited and stores it on the message. No AI call is made."""
        return self._run_again(message_id, sql)

    def refresh(self, message_id: int) -> dict:
        """Runs an answer's own query on the data as it is now. No AI call is made."""
        return self._run_again(message_id, None)

    def _run_again(self, message_id: int, edited_sql: str | None) -> dict:
        with self.db.session() as session:
            message = self._own_message(session, message_id)
            sql = message.sql if edited_sql is None else edited_sql
            chart = message.chart or {}

        try:
            cleaned = validate_select(sql, self.catalog.table_names())
            result = self.engine.run(
                cleaned, self.settings.query.max_result_rows, self.settings.query.timeout_seconds
            )
        except (SQLValidationError, QueryError) as error:
            raise AssistantError(str(error)) from error

        chart = build_chart(
            chart.get("type") or "",
            chart.get("x") or "",
            chart.get("y") or [],
            chart.get("title") or "",
            result.columns,
            result.rows,
        )
        plain = self._plain_summary(result.row_count, result.total_rows)
        with self.db.session() as session:
            message = self._own_message(session, message_id)
            if edited_sql is not None:
                message.summary, message.edited = plain, True
                message.summary_outdated, message.refreshed_at = False, None
            else:
                # Without the AI the text cannot be rewritten, so it is kept and marked when the numbers moved on.
                if message.summary == self._plain_summary(message.row_count, message.total_rows):
                    message.summary = plain
                elif _comparable(message.rows) != _comparable(result.rows) or message.total_rows != result.total_rows:
                    message.summary_outdated = True
                message.refreshed_at = utcnow()
            message.status = "answer"
            message.sql = cleaned
            message.error = ""
            message.chart = chart
            message.columns = result.columns
            message.rows = result.rows
            message.row_count = result.row_count
            message.total_rows = result.total_rows
            message.truncated = result.truncated
            message.elapsed_ms = result.elapsed_ms
            session.flush()
            return message.to_dict()

    def _own_message(self, session: Session, message_id: int) -> Message:
        message = session.scalar(
            select(Message)
            .join(Conversation)
            .where(Message.id == message_id, Conversation.user_id == self.user_id)
        )
        if message is None:
            raise AssistantError("That answer no longer exists.")
        return message

    def export_csv(self, message_id: int) -> tuple[str, str]:
        """Re-runs a stored answer's query and returns (file name, CSV text)."""
        with self.db.session() as session:
            sql = self._own_message(session, message_id).sql
        try:
            cleaned = validate_select(sql, self.catalog.table_names())
            text = self.engine.export_csv(
                cleaned, self.settings.query.export_max_rows, self.settings.query.timeout_seconds
            )
        except (SQLValidationError, QueryError) as error:
            raise AssistantError(str(error)) from error
        return f"genquery-result-{message_id}.csv", text

    # ----- pinned answers ---------------------------------------------------------

    def pin(self, message_id: int, pinned: bool) -> dict:
        with self.db.session() as session:
            message = self._own_message(session, message_id)
            message.pinned_at = utcnow() if pinned else None
            session.flush()
            return message.to_dict()

    def pinned(self) -> list[dict]:
        """The pinned answers, newest pin first, without their results."""
        fields = ("id", "conversation_id", "question", "pinned_at", "refreshed_at", "created_at")
        with self.db.session() as session:
            rows = session.scalars(
                select(Message)
                .join(Conversation)
                .where(Conversation.user_id == self.user_id, Message.pinned_at.is_not(None))
                .order_by(Message.pinned_at.desc(), Message.id.desc())
            ).all()
            return [{name: row.to_dict()[name] for name in fields} for row in rows]

    def refresh_pinned(self) -> dict:
        """Refreshes every pinned answer. One that fails keeps its last result."""
        errors = []
        for entry in self.pinned():
            try:
                self.refresh(entry["id"])
            except AssistantError as error:
                errors.append({"question": entry["question"], "error": str(error)})
        return {"pinned": self.pinned(), "errors": errors}

    # ----- conversations ----------------------------------------------------------

    def conversations(self, search: str = "") -> list[dict]:
        """The person's chats, newest first. search looks in titles, questions and answers."""
        query = select(Conversation).where(Conversation.user_id == self.user_id)
        words = search.strip()
        if words:
            query = query.where(
                or_(
                    Conversation.title.icontains(words, autoescape=True),
                    Conversation.messages.any(
                        or_(
                            Message.question.icontains(words, autoescape=True),
                            Message.summary.icontains(words, autoescape=True),
                        )
                    ),
                )
            )
        with self.db.session() as session:
            return [row.to_dict() for row in session.scalars(query.order_by(Conversation.updated_at.desc()))]

    def conversation(self, conversation_id: int) -> dict | None:
        with self.db.session() as session:
            row = self._own_conversation(session, conversation_id)
            if row is None:
                return None
            return {**row.to_dict(), "messages": [message.to_dict() for message in row.messages]}

    def rename_conversation(self, conversation_id: int, title: str) -> dict | None:
        title = " ".join(title.split())[:_MAX_TITLE]
        if not title:
            raise AssistantError("Type a name for the chat.")
        with self.db.session() as session:
            row = self._own_conversation(session, conversation_id)
            if row is None:
                return None
            row.title = title
            return row.to_dict()

    def delete_conversation(self, conversation_id: int) -> bool:
        with self.db.session() as session:
            row = self._own_conversation(session, conversation_id)
            if row is None:
                return False
            session.delete(row)
            return True

    def _own_conversation(self, session: Session, conversation_id: int) -> Conversation | None:
        row = session.get(Conversation, conversation_id)
        return row if row and row.user_id == self.user_id else None

    def _new_conversation(self, question: str) -> int:
        title = question if len(question) <= 60 else question[:57].rstrip() + "…"
        with self.db.session() as session:
            row = Conversation(title=title, user_id=self.user_id)
            session.add(row)
            session.flush()
            return row.id

    def _touch(self, conversation_id: int) -> dict:
        with self.db.session() as session:
            row = session.get(Conversation, conversation_id)
            row.updated_at = utcnow()
            session.flush()
            return row.to_dict()

    def _store(self, draft: dict) -> dict:
        with self.db.session() as session:
            message = Message(**draft)
            session.add(message)
            session.flush()
            return message.to_dict()

    def _history(self, conversation_id: int) -> str:
        """Earlier answered questions in this chat, so follow-ups keep their context."""
        turns = self.settings.llm.history_turns
        if turns <= 0:
            return ""
        with self.db.session() as session:
            rows = session.scalars(
                select(Message)
                .where(Message.conversation_id == conversation_id, Message.status.in_(("answer", "clarify")))
                .order_by(Message.id.desc())
                .limit(turns)
            ).all()
        if not rows:
            return ""
        lines = ["Earlier in this conversation (oldest first):"]
        for row in reversed(rows):
            lines.append(f"Question: {row.question}")
            if row.status == "clarify":
                lines.append(f"You asked for clarification: {row.summary}")
            else:
                lines.append(f"Query used: {row.sql}")
                if row.summary:
                    lines.append(f"Answer given: {row.summary[:400]}")
        return "\n".join(lines) + "\n\n"
