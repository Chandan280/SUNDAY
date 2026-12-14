"""Per-session context (A5): last app / file / song / person / folder for ~10 minutes, so that
"isko band karo", "agla gaana", "usko bhej do", "wahi file", "thoda aur" resolve."""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

from .guard import Turn

TTL = 600  # seconds


@dataclass
class State:
    slots: dict[str, tuple[float, Any]] = field(default_factory=dict)

    def set(self, key: str, value: Any) -> None:
        self.slots[key] = (time.time(), value)

    def get(self, key: str, default: Any = None) -> Any:
        v = self.slots.get(key)
        if not v or time.time() - v[0] > TTL:
            return default
        return v[1]


_STATES: dict[str, State] = {}
GLOBAL = "global"


def state(session: str = GLOBAL) -> State:
    # Context is shared across Mac + Telegram on purpose: it is one person.
    return _STATES.setdefault(GLOBAL, State())


@dataclass
class Ctx:
    turn: Turn
    session: str = "default"
    lang: str = "english"
    st: State = field(default_factory=lambda: state())
    raw: str = ""

    @property
    def hindi(self) -> bool:
        return self.lang != "english"

    def t(self, en: str, hi: str | None = None) -> str:
        """Pick English or Hinglish wording."""
        return hi if (self.hindi and hi) else en

    def remember(self, key: str, value: Any) -> None:
        self.st.set(key, value)

    def recall(self, key: str, default: Any = None) -> Any:
        return self.st.get(key, default)
