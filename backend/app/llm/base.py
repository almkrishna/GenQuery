"""The small interface the rest of the app uses to talk to an AI model.

To add another provider, implement these two methods in a new module and
return it from build_llm() in __init__.py.
"""

from __future__ import annotations

from typing import Iterator, Protocol, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    """An AI call failed. The message is written for the person using the app.

    kind is one of: not_configured, auth, rate_limit, error.
    """

    def __init__(self, message: str, kind: str = "error"):
        super().__init__(message)
        self.kind = kind


class LLMProvider(Protocol):
    name: str
    model: str

    def generate_json(self, system: str, prompt: str, schema: type[T]) -> T:
        """One call that returns an object matching the given schema."""
        ...

    def stream_text(self, system: str, prompt: str) -> Iterator[str]:
        """One call that yields the reply as pieces of text."""
        ...
