"""Claude bridge: the official Claude Code CLI, headless. Never automates the website/app.

    claude -p "<question>" --output-format json

Availability is checked (CLI present + a tiny authenticated call) and cached; when unavailable
(Pro inactive, not logged in, offline) callers fall back to the local brain.
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import time
from pathlib import Path

from . import config, db

_cache: tuple[float, dict] = (0.0, {})
CHECK_TTL = 15 * 60


def cli_path() -> str | None:
    p = shutil.which("claude")
    if p:
        return p
    for c in (Path.home() / ".claude/local/claude", Path("/opt/homebrew/bin/claude"),
              Path("/usr/local/bin/claude"), Path.home() / ".local/bin/claude"):
        if c.exists():
            return str(c)
    return None


def _env() -> dict:
    env = dict(os.environ)
    env.pop("ANTHROPIC_API_KEY", None)  # never silently bill an API key; use the Pro login only
    env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + env.get("PATH", "")
    return env


async def _run(prompt: str, timeout: float) -> dict:
    cli = cli_path()
    if not cli:
        return {"ok": False, "error": "claude CLI not installed"}
    config.TMP_DIR.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        cli, "-p", prompt, "--output-format", "json",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, env=_env(),
        cwd=str(config.TMP_DIR))
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout)
    except (asyncio.TimeoutError, asyncio.CancelledError):
        proc.kill()
        raise
    try:
        data = json.loads(out.decode() or "{}")
    except json.JSONDecodeError:
        return {"ok": False, "error": (err.decode() or out.decode())[:200]}
    if data.get("is_error") or proc.returncode != 0:
        return {"ok": False, "error": str(data.get("result") or err.decode())[:200]}
    return {"ok": True, "text": str(data.get("result", "")).strip(), "raw": data}


async def status(force: bool = False) -> dict:
    global _cache
    if not force and time.time() - _cache[0] < CHECK_TTL:
        return _cache[1]
    if not cli_path():
        st = {"available": False, "reason": "claude CLI not installed"}
    else:
        try:
            r = await _run("Reply with just: ok", timeout=45)
            st = {"available": r["ok"], "reason": "" if r["ok"] else r.get("error", "unavailable")}
        except asyncio.TimeoutError:
            st = {"available": False, "reason": "timeout"}
    _cache = (time.time(), st)
    return st


def cached_status() -> dict:
    return _cache[1] or {"available": False, "reason": "not checked yet"}


async def ask(question: str, lang_rule: str = "") -> dict:
    t0 = time.time()
    s = config.load_settings()
    prompt = (f"You are answering for Chandan via his assistant Sunday. Be concise and direct. "
              f"{lang_rule}\n\nQuestion: {question}")
    try:
        r = await _run(prompt, timeout=float(s["claude_timeout_s"]))
    except asyncio.TimeoutError:
        r = {"ok": False, "error": "timeout"}
    ms = int((time.time() - t0) * 1000)
    if r["ok"]:
        db.x("INSERT INTO claude_answers(ts,question,answer,ms) VALUES (?,?,?,?)",
             (time.time(), question[:4000], r["text"][:20000], ms))
    else:
        global _cache
        _cache = (time.time(), {"available": False, "reason": r.get("error", "failed")})
    r["ms"] = ms
    return r


_HARD = ("write code", "code likho", "debug", "prove", "essay", "in detail", "detail mein",
         "step by step", "step-by-step", "compare", "analyse", "analyze", "architecture", "algorithm",
         "derive", "research", "explain why", "optimi", "refactor", "write a program", "write a script")


def is_hard(text: str) -> bool:
    t = text.lower()
    return len(t) > 280 or any(k in t for k in _HARD)
