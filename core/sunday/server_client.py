"""Tiny client for CLI tools (doctor, diag) to call the running core."""
from __future__ import annotations

import httpx

from . import config


def _h() -> dict:
    return {"authorization": "Bearer " + config.TOKEN_PATH.read_text().strip()}


def get(path: str, timeout: float = 10) -> dict:
    r = httpx.get(f"http://{config.HOST}:{config.PORT}{path}", headers=_h(), timeout=timeout)
    r.raise_for_status()
    return r.json()


def post(path: str, body: dict | None = None, timeout: float = 60) -> dict:
    r = httpx.post(f"http://{config.HOST}:{config.PORT}{path}", headers=_h(), json=body or {}, timeout=timeout)
    r.raise_for_status()
    return r.json()
