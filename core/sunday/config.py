"""Paths, settings and runtime config for SUNDAY core.

Settings live in ~/Library/Application Support/Sunday/settings.json (user-editable via the
API / dashboard). Secrets never live here: see secrets.py.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(REPO_ROOT / ".env")

APP_DIR = Path(os.environ.get("SUNDAY_HOME", Path.home() / "Library/Application Support/Sunday"))
LOG_DIR = APP_DIR / "logs"
DB_PATH = APP_DIR / "sunday.db"
TOKEN_PATH = APP_DIR / "token"
SETTINGS_PATH = APP_DIR / "settings.json"
MODELS_DIR = APP_DIR / "models"
TMP_DIR = APP_DIR / "tmp"

HOST = "127.0.0.1"  # never bind anything else
PORT = int(os.environ.get("SUNDAY_PORT", "8765"))
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")

DEFAULTS: dict[str, Any] = {
    "user_name": "Chandan",
    "model": "qwen3:8b",
    "brain_mode": "auto",          # auto | local | claude
    "voice": "bm_george",            # Kokoro voice id
    "voice_speed": 1.05,
    "speak_replies": True,
    "wake_word": True,
    "meeting_mode": False,
    "paused_until": 0,              # epoch seconds; 0 = not paused
    "hotkey": "Alt+Space",
    "briefing_time": "08:00",
    "voice_id": False,               # on after enrollment: unknown voices may only do L0 things
    "voice_id_threshold": 0.5,
    "remote_allow": [],              # Tailscale logins allowed through `sunday remote on` (empty = none)
    "quiet_hours": ["23:00", "08:00"],
    "battery_alert_pct": 15,
    "missed_calls": False,          # feature flag, OFF by default
    "missed_calls_answer": False,   # experimental auto-answer, OFF
    "claude_timeout_s": 90,
    "stt_model": "mayank-dubey-ai/whisper-large-v3-turbo-hinglish-mlx",
    "downloads_watch": True,
    # A3: MCP servers must be explicitly allow-listed here. Example:
    # {"name": "fs", "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "/tmp/x"],
    #  "tools": {"read_file": "auto", "write_file": "approve"}}
    "mcp_servers": [],
    "location": {"name": "Dehradun", "lat": 30.3165, "lon": 78.0322},
    "small_model": "qwen3:4b-instruct-2507-q4_K_M",
    "speaker_id": False,
    "tailscale": False,
    "watch_sites": ["https://bunkr.co.in"],
    "finetune": False,
}

_lock = threading.Lock()


def ensure_dirs() -> None:
    for d in (APP_DIR, LOG_DIR, MODELS_DIR, TMP_DIR):
        d.mkdir(parents=True, exist_ok=True)
    os.chmod(APP_DIR, 0o700)


def load_settings() -> dict[str, Any]:
    ensure_dirs()
    data: dict[str, Any] = {}
    if SETTINGS_PATH.exists():
        try:
            data = json.loads(SETTINGS_PATH.read_text())
        except json.JSONDecodeError:
            data = {}
    return {**DEFAULTS, **data}


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        cur = load_settings()
        for k, v in patch.items():
            if k not in DEFAULTS:
                raise KeyError(f"unknown setting: {k}")
            if DEFAULTS[k] is not None and not isinstance(v, type(DEFAULTS[k])) and not (
                isinstance(DEFAULTS[k], float) and isinstance(v, int)
            ):
                raise TypeError(f"bad type for {k}")
            cur[k] = v
        tmp = SETTINGS_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(cur, indent=2, ensure_ascii=False))
        os.chmod(tmp, 0o600)
        tmp.replace(SETTINGS_PATH)
        return cur
