"""AI service layer: a provider interface, key lookup and the writing features.

No fake output is ever produced. If no API key is configured, every feature raises
AINotConnected and the API reports the "not connected" state to the user.

The API key is read from the environment (POTION_AI_KEY or ANTHROPIC_API_KEY) first, then
from key_value_store under AI_KEY_NAME. It is never logged and never returned to a client;
callers only ever receive a boolean "connected" flag.
"""
from __future__ import annotations

import json
import logging
import os
import sqlite3
import urllib.error
import urllib.request
from abc import ABC, abstractmethod

log = logging.getLogger("potion.ai")

AI_KEY_NAME = "ai_api_key"          # key_value_store entry (never returned to clients)
AI_MODEL_NAME = "ai_model"          # key_value_store entry (plain model id, optional)
DEFAULT_MODEL = "claude-haiku-5-5"
MAX_INPUT_CHARS = 20_000            # upper bound for any text sent to a provider
MAX_OUTPUT_TOKENS = 2_000
TIMEOUT_SECONDS = 60
ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"


class AIError(Exception):
    """A provider call failed. The message is safe to show to the user (never contains the key)."""


class AINotConnected(AIError):
    """No API key is configured."""


class AIProvider(ABC):
    name = "base"

    @abstractmethod
    def converse(self, system: str, messages: list[dict]) -> str:
        """Return the model's text reply for a system prompt and a list of {role, content} turns."""

    def complete(self, system: str, user: str) -> str:
        """Return the model's text reply for one system + user message pair."""
        return self.converse(system, [{"role": "user", "content": user}])


class AnthropicProvider(AIProvider):
    name = "anthropic"

    def __init__(self, api_key: str, model: str = DEFAULT_MODEL):
        self._api_key = api_key
        self.model = model

    def converse(self, system: str, messages: list[dict]) -> str:
        body = json.dumps({
            "model": self.model,
            "max_tokens": MAX_OUTPUT_TOKENS,
            "system": system,
            "messages": messages,
        }).encode("utf-8")
        req = urllib.request.Request(ANTHROPIC_URL, data=body, method="POST", headers={
            "content-type": "application/json",
            "x-api-key": self._api_key,
            "anthropic-version": ANTHROPIC_VERSION,
        })
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            # Log only the status code: the response body and request headers are never logged.
            log.warning("AI provider returned HTTP %s", e.code)
            raise AIError(f"The AI provider rejected the request (HTTP {e.code}).") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            log.warning("AI provider unreachable")
            raise AIError("The AI provider could not be reached. Check the network connection.") from None
        parts = [block.get("text", "") for block in payload.get("content", []) if block.get("type") == "text"]
        text = "".join(parts).strip()
        if not text:
            raise AIError("The AI provider returned an empty reply.")
        return text


def _env_key() -> str:
    return (os.environ.get("POTION_AI_KEY") or os.environ.get("ANTHROPIC_API_KEY") or "").strip()


def _stored(conn: sqlite3.Connection, key: str) -> str:
    row = conn.execute("SELECT value FROM key_value_store WHERE key = ?", (key,)).fetchone()
    return (row[0] or "").strip() if row else ""


def get_provider(conn: sqlite3.Connection) -> AIProvider:
    """Return a configured provider, or raise AINotConnected."""
    key = _env_key() or _stored(conn, AI_KEY_NAME)
    if not key:
        raise AINotConnected("AI is not connected. Connect it in Settings.")
    model = _stored(conn, AI_MODEL_NAME) or os.environ.get("POTION_AI_MODEL", "").strip() or DEFAULT_MODEL
    return AnthropicProvider(key, model)


def status(conn: sqlite3.Connection) -> dict:
    """Connection state only. Never includes the key or any part of it."""
    if _env_key():
        source = "environment"
    elif _stored(conn, AI_KEY_NAME):
        source = "settings"
    else:
        source = None
    return {"connected": source is not None, "source": source, "provider": AnthropicProvider.name,
            "model": _stored(conn, AI_MODEL_NAME) or DEFAULT_MODEL}


def save_key(conn: sqlite3.Connection, key: str) -> None:
    conn.execute("INSERT OR REPLACE INTO key_value_store(key, value) VALUES(?, ?)", (AI_KEY_NAME, key))
    conn.commit()


def delete_key(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM key_value_store WHERE key = ?", (AI_KEY_NAME,))
    conn.commit()


# ---- writing features -------------------------------------------------------------------

LANGUAGE_RULE = "Reply in the same language as the input text. Output only the result, with no preamble."

FEATURES = {
    "summarize": (
        "You summarize notes. Produce a short summary with the key points as a brief list. "
        + LANGUAGE_RULE
    ),
    "tasks": (
        "You extract actionable tasks from notes. Return one task per line, each starting with '- '. "
        "Include only concrete actions. If there are none, reply with exactly: NONE. " + LANGUAGE_RULE
    ),
    "rewrite": (
        "You rewrite text to be clearer and more concise while keeping its meaning. " + LANGUAGE_RULE
    ),
    "grammar": (
        "You correct spelling and grammar only. Do not change meaning, tone or structure. " + LANGUAGE_RULE
    ),
    "generate": (
        "You write new content from the user's instruction. Keep it well structured. " + LANGUAGE_RULE
    ),
    "meeting": (
        "You summarize meeting notes. Produce sections: Decisions, Action items (with owner if named), "
        "Open questions. Omit empty sections. " + LANGUAGE_RULE
    ),
}


def check_key(conn: sqlite3.Connection) -> str:
    """Sends one tiny request to the provider. Returns the model name, or raises AIError."""
    provider = get_provider(conn)
    reply = provider.complete("Reply with the single word OK.", "ping")
    if not reply:
        raise AIError("The AI provider returned an empty reply.")
    return provider.model


def run_feature(conn: sqlite3.Connection, feature: str, text: str, instruction: str = "") -> str:
    if feature not in FEATURES:
        raise ValueError("unknown feature")
    provider = get_provider(conn)
    user = text if not instruction else f"Instruction: {instruction}\n\nText:\n{text}"
    return provider.complete(FEATURES[feature], user)


# ---- study chat -------------------------------------------------------------------------

CHAT_SYSTEM = (
    "You are Potion's study assistant. Explain concepts clearly and step by step, with short examples "
    "when they help. Use Markdown: headings, lists, and fenced code blocks for code. "
    "You cannot see the user's notes in this conversation, so never claim to have read them. "
    "Reply in the same language the user writes in."
)


def chat_reply(conn: sqlite3.Connection, history: list[dict]) -> str:
    """history: [{role: 'user' | 'assistant', content}], ending with the new user message."""
    provider = get_provider(conn)
    return provider.converse(CHAT_SYSTEM, history)


# ---- note summaries ---------------------------------------------------------------------

SUMMARY_RULE = (
    "Use only information found in the notes. If something needed is missing from the notes, say so "
    "explicitly instead of guessing. Reply in the language of the notes."
)

SUMMARY_TASKS = {
    "short": "Write a short summary: 3 to 6 bullet points with the most important ideas.",
    "detailed": "Write a detailed summary with a heading for each main topic, the key points under it, and examples taken from the notes.",
    "exam": "Prepare exam preparation notes: main headings, important facts, definitions, worked examples, and points likely to appear on an exam. Mark the most exam-relevant points with a star.",
    "key_concepts": "List the key concepts as bullet points, each with a one-sentence explanation.",
    "definitions": "List the important terms as '**Term**: definition' lines, using only definitions that appear in the notes.",
}


def summarize_notes(conn: sqlite3.Connection, kind: str, text: str) -> str:
    if kind not in SUMMARY_TASKS:
        raise ValueError("unknown summary kind")
    provider = get_provider(conn)
    return provider.complete(SUMMARY_TASKS[kind] + " " + SUMMARY_RULE, text)

