"""One scheduler (B14/A6): timers, reminders, battery-low, downloads, site checks, briefing.
Quiet hours (default 23:00-08:00) silence non-urgent pings; at most 1 non-urgent ping per hour.
Timers/reminders the user set are urgent and always fire.
"""
from __future__ import annotations

import threading
import asyncio
import json
import subprocess
import time
from datetime import datetime
from pathlib import Path

from . import config, db

_last_nonurgent = 0.0


def in_quiet_hours(now: datetime | None = None) -> bool:
    now = now or datetime.now()
    a, b = config.load_settings()["quiet_hours"]
    cur = now.strftime("%H:%M")
    return (cur >= a or cur < b) if a > b else (a <= cur < b)


def notify(title: str, body: str, urgent: bool = False, kind: str = "notify", sound: bool = False) -> bool:
    """Emit a notification event (app + Telegram). Returns False if suppressed."""
    global _last_nonurgent
    s = config.load_settings()
    if not urgent:
        if in_quiet_hours() or time.time() < s.get("paused_until", 0):
            return False
        if time.time() - _last_nonurgent < 3600:
            return False
        _last_nonurgent = time.time()
    db.emit(kind, {"title": title, "body": body, "urgent": urgent})
    # native fallback so it shows even when the app isn't running
    try:
        subprocess.Popen(["/usr/bin/osascript", "-e",
                          "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)"
                          + (' sound name "Glass"' if sound else "") + "\nend run", title, body])
    except Exception:
        pass
    return True


def due_jobs() -> list[dict]:
    return db.q("SELECT id, kind, payload FROM jobs WHERE status='pending' AND due<=? ORDER BY due", (time.time(),))


def fire(job: dict) -> None:
    db.x("UPDATE jobs SET status='done' WHERE id=?", (job["id"],))
    p = json.loads(job["payload"])
    if job["kind"] == "timer":
        notify("⏱ Timer done", f"{p.get('label', 'Timer')} — time's up, Chandan.", urgent=True, kind="timer", sound=True)
    elif job["kind"] == "reminder":
        notify("🔔 Reminder", p.get("text", ""), urgent=True, kind="reminder", sound=True)


_dl_seen: set[str] = set()
_batt_alerted = False


def _check_battery() -> None:
    global _batt_alerted
    from .control import power
    p = power()
    pct = p.get("battery")
    limit = config.load_settings()["battery_alert_pct"]
    if pct is None:
        return
    if pct <= limit and not p.get("ac"):
        if not _batt_alerted:
            _batt_alerted = notify("🔋 Battery low", f"Mac battery {pct}% and not charging.", urgent=True, kind="battery")
    elif pct > limit + 5 or p.get("ac"):
        _batt_alerted = False


def _check_downloads() -> None:
    d = Path.home() / "Downloads"
    try:
        cur = {f.name for f in d.iterdir() if not f.name.startswith(".")}
    except Exception:
        return
    if not _dl_seen:
        _dl_seen.update(cur)
        return
    for name in cur - _dl_seen:
        if name.endswith((".crdownload", ".download", ".part")):
            continue
        notify("⬇️ Download finished", name, urgent=False, kind="download")
        _dl_seen.add(name)


_busy: set[str] = set()


def _bg(name: str, fn) -> None:
    """Run a blocking check in a worker thread, never on the event loop. Folder reads can hang
    on a macOS privacy prompt (e.g. ~/Downloads) and must not freeze the API."""
    if name in _busy:
        return
    _busy.add(name)

    def run():
        try:
            fn()
        except Exception:
            pass
        finally:
            _busy.discard(name)
    threading.Thread(target=run, name=f"sched-{name}", daemon=True).start()


def _check_briefing() -> None:
    """Once a day at settings.briefing_time: push the briefing (app notification + Telegram)."""
    from datetime import datetime
    s = config.load_settings()
    now = datetime.now()
    today = now.strftime("%Y-%m-%d")
    if db.kv_get("briefing_sent") == today or now.strftime("%H:%M") < s.get("briefing_time", "08:00"):
        return
    if now.hour >= 12:  # missed the morning (Mac asleep): skip today rather than brief at night
        db.kv_set("briefing_sent", today)
        return
    from . import briefing
    db.kv_set("briefing_sent", today)
    notify("☀️ Briefing", briefing.morning(), urgent=True, kind="briefing")


async def loop() -> None:
    tick = 0
    while True:
        try:
            for j in due_jobs():
                fire(j)
            if tick % 60 == 0:
                _bg("battery", _check_battery)
                _bg("briefing", _check_briefing)
            if tick % 10 == 0 and config.load_settings().get("downloads_watch"):
                _bg("downloads", _check_downloads)
        except Exception:
            pass
        tick += 1
        await asyncio.sleep(1)
