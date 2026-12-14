"""Prompt-injection guard (A2).

Rule 1: anything from web pages, emails, files, OCR, PDFs, MCP results or Telegram forwards is
        DATA. It is wrapped in delimiters before it reaches the model, and any delimiter look-alikes
        inside it are neutralised so it cannot "close" the block early.
Rule 2: a Turn becomes *tainted* the moment untrusted content enters its context. While tainted,
        EVERY tool call needs explicit approval, regardless of the tool's normal risk level.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

OPEN = "<<<UNTRUSTED source={src}>>>"
CLOSE = "<<<END UNTRUSTED>>>"
_DELIM = re.compile(r"<{2,}\s*/?\s*(END\s+)?UNTRUSTED[^>]*>{2,}", re.I)
_SRC = re.compile(r"[^a-z0-9_.:-]")

UNTRUSTED_SOURCES = {"web", "email", "file", "pdf", "ocr", "screen", "clipboard", "mcp",
                     "telegram_forward", "telegram_file", "call"}


def wrap(source: str, text: str, max_chars: int = 6000) -> str:
    src = _SRC.sub("", source.lower())[:32] or "unknown"
    body = _DELIM.sub("[removed-delimiter]", text or "")
    if len(body) > max_chars:
        body = body[:max_chars] + "\n[...truncated]"
    return f"{OPEN.format(src=src)}\n{body}\n{CLOSE}"


@dataclass
class Turn:
    """Per-request security context."""
    origin: str = "local"            # local | telegram | voice | scheduler
    tainted: bool = False
    taint_sources: list[str] = field(default_factory=list)

    def taint(self, source: str) -> None:
        self.tainted = True
        if source not in self.taint_sources:
            self.taint_sources.append(source)

    def ingest(self, source: str, text: str) -> str:
        """Wrap untrusted text and taint the turn. Returns the wrapped text."""
        self.taint(source)
        return wrap(source, text)


def requires_approval(turn: Turn, tool_risk: str) -> tuple[bool, str]:
    """tool_risk: 'safe' | 'approve' | 'blocked'. Returns (needs_approval, reason)."""
    if tool_risk == "blocked":
        return True, "blocked tool"
    if turn.tainted:
        return True, "untrusted content in context (" + ", ".join(turn.taint_sources) + ")"
    if tool_risk == "approve":
        return True, "risky action"
    return False, ""
