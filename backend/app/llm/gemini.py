"""Google Gemini through the google-genai SDK (Interactions API)."""

from __future__ import annotations

from typing import Iterator

from pydantic import ValidationError

from .base import LLMError, T


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, model: str, timeout_seconds: int = 60):
        from google import genai

        self.model = model
        self._timeout = timeout_seconds
        self._client = genai.Client(api_key=api_key)

    def generate_json(self, system: str, prompt: str, schema: type[T]) -> T:
        try:
            interaction = self._client.interactions.create(
                model=self.model,
                input=prompt,
                system_instruction=system,
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": schema.model_json_schema(),
                },
                store=False,  # do not keep the conversation on Google's side
                timeout=self._timeout,
            )
        except Exception as error:
            raise _translate(error, self.model) from error

        text = _strip_code_fence(interaction.output_text or "")
        if not text:
            raise LLMError("The AI model returned an empty reply. Please try again.")
        try:
            return schema.model_validate_json(text)
        except ValidationError as error:
            raise LLMError("The AI model replied in an unexpected format. Please try again.") from error

    def stream_text(self, system: str, prompt: str) -> Iterator[str]:
        try:
            stream = self._client.interactions.create(
                model=self.model,
                input=prompt,
                system_instruction=system,
                stream=True,
                store=False,
                timeout=self._timeout,
            )
            for event in stream:
                if getattr(event, "event_type", None) != "step.delta":
                    continue
                delta = getattr(event, "delta", None)
                if getattr(delta, "type", None) == "text" and delta.text:
                    yield delta.text
        except Exception as error:
            raise _translate(error, self.model) from error


def _strip_code_fence(text: str) -> str:
    """Removes a ```json ... ``` wrapper if the model added one."""
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1] if "\n" in text else ""
        if text.rstrip().endswith("```"):
            text = text.rstrip()[:-3]
    return text.strip()


def _translate(error: Exception, model: str) -> LLMError:
    """Turns an SDK error into a message the user can act on."""
    status = getattr(error, "status_code", None)
    text = str(error)
    kind = type(error).__name__

    if status == 429 or "RESOURCE_EXHAUSTED" in text:
        return LLMError(
            "The AI model's free quota is used up for now. Wait a minute and try again, "
            "or pick another model in config/settings.yaml.",
            kind="rate_limit",
        )
    if status in (401, 403) or "API_KEY_INVALID" in text or "API key not valid" in text:
        return LLMError("The Gemini API key was rejected. Check GEMINI_API_KEY in the .env file.", kind="auth")
    if status == 404:
        return LLMError(f'The model "{model}" was not found. Check llm.model in config/settings.yaml.')
    if "Timeout" in kind:
        return LLMError("The AI model took too long to reply. Please try again.")
    if "Connection" in kind:
        return LLMError("Could not reach the Gemini API. Check your internet connection.")
    if status and status >= 500:
        return LLMError("The Gemini API is having trouble right now. Please try again in a moment.")
    detail = text if len(text) <= 300 else text[:300] + "…"
    return LLMError(f"The AI request failed: {detail}")
