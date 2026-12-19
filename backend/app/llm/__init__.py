from __future__ import annotations

from ..config import Settings
from .base import LLMError, LLMProvider

__all__ = ["LLMError", "LLMProvider", "build_llm"]


def build_llm(settings: Settings) -> LLMProvider | None:
    """Returns the configured provider, or None when no API key is set."""
    if not settings.api_key:
        return None
    provider = settings.llm.provider.lower()
    if provider == "gemini":
        from .gemini import GeminiProvider

        return GeminiProvider(settings.api_key, settings.llm.model, settings.llm.timeout_seconds)
    raise ValueError(f'Unknown llm.provider "{settings.llm.provider}" in config/settings.yaml. Supported: gemini.')
