"""Kill switch (T3) + power awareness (T6)."""
from __future__ import annotations

import asyncio
import re
import subprocess
import time
from typing import Callable

from . import config, db

_tasks: set[asyncio.Task] = set()
_stop_hooks: list[Callable[[], None]] = []
_generation = 0  # bumped on stop; streams compare and abort


def track(task: asyncio.Task) -> None:
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def on_stop(fn: Callable[[], None]) -> None:
    _stop_hooks.append(fn)


def generation() -> int:
    return _generation


def stop_all(by: str = "user") -> dict:
    """Cancel running tasks, stop audio, deny pending approvals. Instant."""
    global _generation
    _generation += 1
    n = 0
    for t in list(_tasks):
        if not t.done():
            t.cancel()
            n += 1
    for fn in _stop_hooks:
        try:
            fn()
        except Exception:
            pass
    c = db.conn()
    cur = c.execute("UPDATE approvals SET status='cancelled', decided_by=?, decided_ts=? WHERE status='pending'",
                    (by, time.time()))
    c.commit()
    db.emit("stop", {"by": by, "tasks": n, "approvals": cur.rowcount})
    return {"tasks": n, "approvals": cur.rowcount}


# ---------------- power (T6) ----------------
_power_cache: tuple[float, dict] = (0.0, {})
SMALL_MODEL = "qwen3:4b"


def power() -> dict:
    global _power_cache
    if time.time() - _power_cache[0] < 60:
        return _power_cache[1]
    info = {"battery": None, "ac": True, "thermal": False}
    try:
        out = subprocess.run(["/usr/bin/pmset", "-g", "batt"], capture_output=True, text=True, timeout=3).stdout
        m = re.search(r"(\d+)%", out)
        info["battery"] = int(m.group(1)) if m else None
        info["ac"] = "AC Power" in out
        th = subprocess.run(["/usr/bin/pmset", "-g", "therm"], capture_output=True, text=True, timeout=3).stdout
        # "No thermal warning level has been recorded" when fine
        info["thermal"] = bool(re.search(r"(?:CPU_Speed_Limit\s*=\s*(?:[1-8]?\d)\b)|warning level\s*=\s*[1-9]", th))
    except Exception:
        pass
    _power_cache = (time.time(), info)
    return info


def low_power() -> bool:
    p = power()
    return bool(p["thermal"] or (p["battery"] is not None and p["battery"] < 30 and not p["ac"]))


def brain_model() -> str:
    s = config.load_settings()
    if low_power():
        return s.get("small_model") or SMALL_MODEL
    return s["model"]
