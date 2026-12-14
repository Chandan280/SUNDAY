"""Secrets: macOS Keychain first (via keyring), .env as fallback (A4).

Store a secret:   uv run python -m sunday.secrets set TELEGRAM_BOT_TOKEN
Never log secret values. `redact()` scrubs known secrets out of any string.
"""
from __future__ import annotations

import getpass
import os
import re
import sys

SERVICE = "sunday-v2"
KNOWN = ("TELEGRAM_BOT_TOKEN", "TELEGRAM_USER_ID", "SUNDAY_API_TOKEN")

try:  # keyring is optional at import time so tests run anywhere
    import keyring  # type: ignore
except Exception:  # pragma: no cover
    keyring = None  # type: ignore


def get(name: str) -> str | None:
    if keyring is not None and os.environ.get("SUNDAY_NO_KEYCHAIN") != "1":
        try:
            v = keyring.get_password(SERVICE, name)
            if v:
                return v
        except Exception:
            pass
    v = os.environ.get(name)
    return v or None


def set_secret(name: str, value: str) -> None:
    if keyring is None:
        raise RuntimeError("keyring not available")
    keyring.set_password(SERVICE, name, value)


def delete(name: str) -> None:
    if keyring is not None:
        try:
            keyring.delete_password(SERVICE, name)
        except Exception:
            pass


_TOKEN_RE = re.compile(r"\b\d{6,12}:[A-Za-z0-9_-]{30,}\b")  # telegram bot token shape


def redact(text: str) -> str:
    text = _TOKEN_RE.sub("[REDACTED_BOT_TOKEN]", text)
    for n in KNOWN:
        v = os.environ.get(n)
        if v and len(v) > 8:
            text = text.replace(v, f"[{n}]")
    return text


def _cli() -> None:
    if len(sys.argv) < 3 or sys.argv[1] not in ("set", "delete", "check"):
        print("usage: python -m sunday.secrets set|delete|check NAME")
        sys.exit(2)
    cmd, name = sys.argv[1], sys.argv[2]
    if cmd == "set":
        val = getpass.getpass(f"{name}: ").strip()
        set_secret(name, val)
        print(f"stored {name} in Keychain (service={SERVICE})")
    elif cmd == "delete":
        delete(name)
        print("deleted")
    else:
        print(f"{name}: {'present' if get(name) else 'missing'}")


if __name__ == "__main__":
    _cli()
