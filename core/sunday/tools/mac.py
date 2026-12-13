"""Mac actions: apps, volume, brightness, DND, music, files, Calendar, Reminders, Notes, Mail,
screen, clipboard, timers, web search, file summaries, Shortcuts, terminal (approval only)."""
from __future__ import annotations

import html
import json
import re
import shutil
import subprocess
import time
from datetime import datetime, timedelta
from pathlib import Path

from .. import config, db
from .base import HOME, ToolResult, osa, run, safe_path, tool

S = {"type": "string"}
I = lambda lo, hi: {"type": "integer", "minimum": lo, "maximum": hi}  # noqa: E731

# ---------------- apps ----------------
_APP_RE = re.compile(r"^[\w .&'+-]{1,60}$")


def _app_name(name: str) -> str:
    name = name.strip()
    if not _APP_RE.match(name):
        raise ValueError("bad app name")
    return name


@tool("open_app", "Open (launch) a Mac application by name.", {"name": S}, ["name"],
      summary=lambda a: f"Open {a.get('name')}")
def open_app(name: str) -> ToolResult:
    name = _app_name(name)
    p = run(["/usr/bin/open", "-a", name])
    if p.returncode != 0:
        return ToolResult(False, f"Couldn't find an app called {name}.")
    return ToolResult(True, f"Opened {name}.", undo={"tool": "quit_app", "args": {"name": name}})


@tool("quit_app", "Quit a running Mac application by name.", {"name": S}, ["name"],
      summary=lambda a: f"Quit {a.get('name')}")
def quit_app(name: str) -> ToolResult:
    name = _app_name(name)
    osa('on run argv\ntell application (item 1 of argv) to quit\nend run', name)
    return ToolResult(True, f"Quit {name}.", undo={"tool": "open_app", "args": {"name": name}})


# ---------------- volume / brightness / dnd / music ----------------

def _get_volume() -> int:
    return int(osa("output volume of (get volume settings)") or 0)


@tool("set_volume", "Set the Mac output volume 0-100.", {"level": I(0, 100)}, ["level"],
      summary=lambda a: f"Volume → {a.get('level')}%")
def set_volume(level: int) -> ToolResult:
    prev = _get_volume()
    osa("on run argv\nset volume output volume ((item 1 of argv) as integer)\nend run", str(level))
    return ToolResult(True, f"Volume set to {level}%.",
                      undo={"tool": "set_volume", "args": {"level": prev}})


@tool("change_volume", "Raise or lower volume by a step.", {"delta": I(-100, 100)}, ["delta"],
      hidden=True)
def change_volume(delta: int) -> ToolResult:
    return set_volume(max(0, min(100, _get_volume() + delta)))


@tool("mute", "Mute or unmute the Mac.", {"on": {"type": "boolean"}}, ["on"])
def mute(on: bool) -> ToolResult:
    osa(f"set volume output muted {'true' if on else 'false'}")
    return ToolResult(True, "Muted." if on else "Unmuted.",
                      undo={"tool": "mute", "args": {"on": not on}})


@tool("brightness", "Change screen brightness: direction up/down, steps 1-16.",
      {"direction": {"type": "string", "enum": ["up", "down"]}, "steps": I(1, 16)}, ["direction"])
def brightness(direction: str, steps: int = 2) -> ToolResult:
    code = 144 if direction == "up" else 145
    osa("on run argv\nrepeat ((item 2 of argv) as integer) times\n"
        "tell application \"System Events\" to key code ((item 1 of argv) as integer)\n"
        "delay 0.02\nend repeat\nend run", str(code), str(steps))
    return ToolResult(True, f"Brightness {direction}.",
                      undo={"tool": "brightness", "args": {"direction": "down" if direction == "up" else "up", "steps": steps}})


@tool("do_not_disturb", "Turn Do Not Disturb (Focus) on or off.", {"on": {"type": "boolean"}}, ["on"])
def do_not_disturb(on: bool) -> ToolResult:
    name = "Sunday Focus On" if on else "Sunday Focus Off"
    p = run(["/usr/bin/shortcuts", "run", name], timeout=20)
    if p.returncode != 0:
        return ToolResult(False, f"I need an Apple Shortcut named “{name}” to toggle Focus "
                                 "(see MORNING.md).")
    return ToolResult(True, "Do Not Disturb on." if on else "Do Not Disturb off.",
                      undo={"tool": "do_not_disturb", "args": {"on": not on}})


@tool("music", "Control Apple Music / Spotify: play, pause, next, previous, now_playing.",
      {"action": {"type": "string", "enum": ["play", "pause", "playpause", "next", "previous", "now_playing"]}},
      ["action"])
def music(action: str) -> ToolResult:
    player = "Spotify" if run(["/usr/bin/pgrep", "-x", "Spotify"]).returncode == 0 else "Music"
    verb = {"play": "play", "pause": "pause", "playpause": "playpause", "next": "next track",
            "previous": "previous track"}.get(action)
    if action == "now_playing":
        try:
            t = osa(f'tell application "{player}" to (name of current track) & " — " & (artist of current track)')
            return ToolResult(True, f"Playing: {t}")
        except Exception:
            return ToolResult(True, "Nothing is playing.")
    osa(f'tell application "{player}" to {verb}')
    return ToolResult(True, f"{player}: {action}.")


# ---------------- files ----------------

@tool("find_files", "Find files in the home folder by name.", {"query": S}, ["query"],
      untrusted_output=True)
def find_files(query: str) -> ToolResult:
    q = query.strip()[:100]
    p = run(["/usr/bin/mdfind", "-onlyin", str(HOME), "-name", q], timeout=10)
    hits = [h for h in p.stdout.splitlines() if "/Library/" not in h][:10]
    if not hits:
        return ToolResult(True, f"No files found for “{q}”.", data=[])
    return ToolResult(True, "\n".join(hits), data=hits)


@tool("open_path", "Open a file or folder with its default app.", {"path": S}, ["path"],
      summary=lambda a: f"Open {a.get('path')}")
def open_path(path: str) -> ToolResult:
    p = safe_path(path)
    run(["/usr/bin/open", str(p)])
    return ToolResult(True, f"Opened {p.name}.")


@tool("move_file", "Move or rename a file/folder (inside home).", {"src": S, "dst": S}, ["src", "dst"],
      risk="approve", summary=lambda a: f"Move {a.get('src')} → {a.get('dst')}")
def move_file(src: str, dst: str) -> ToolResult:
    s = safe_path(src)
    d = safe_path(dst, must_exist=False)
    if d.is_dir():
        d = d / s.name
    if d.exists():
        raise FileExistsError(str(d))
    shutil.move(str(s), str(d))
    return ToolResult(True, f"Moved to {d}.", undo={"tool": "move_file", "args": {"src": str(d), "dst": str(s)}})


@tool("trash_file", "Move a file or folder to the Trash.", {"path": S}, ["path"], risk="approve",
      summary=lambda a: f"Move to Trash: {a.get('path')}")
def trash_file(path: str) -> ToolResult:
    p = safe_path(path)
    osa('on run argv\ntell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run',
        str(p))
    trashed = HOME / ".Trash" / p.name
    undo = {"tool": "move_file", "args": {"src": str(trashed), "dst": str(p)}} if trashed.exists() else None
    return ToolResult(True, f"Moved {p.name} to Trash.", undo=undo)


def _read_text(p: Path, limit: int = 20000) -> str:
    if p.suffix.lower() == ".pdf":
        from pypdf import PdfReader
        r = PdfReader(str(p))
        out = []
        for page in r.pages[:30]:
            out.append(page.extract_text() or "")
            if sum(map(len, out)) > limit:
                break
        return "\n".join(out)[:limit]
    if p.stat().st_size > 5_000_000:
        raise ValueError("file too large")
    return p.read_text(errors="ignore")[:limit]


@tool("read_file", "Read the text of a file or PDF (for summarising).", {"path": S}, ["path"],
      untrusted_output=True)
def read_file(path: str) -> ToolResult:
    p = safe_path(path)
    if p.is_dir():
        return ToolResult(False, "That's a folder.")
    return ToolResult(True, _read_text(p), data={"name": p.name})


# ---------------- calendar / reminders / notes / mail ----------------

_CAL_LIST = '''on run argv
set d0 to (current date)
set time of d0 to 0
set d0 to d0 + ((item 1 of argv) as integer) * days
set d1 to d0 + ((item 2 of argv) as integer) * days
set out to ""
tell application "Calendar"
  repeat with c in calendars
    try
      set evs to (every event of c whose start date ≥ d0 and start date < d1)
      repeat with e in evs
        set sd to start date of e
        set out to out & (sd as «class isot» as string) & "|" & (summary of e) & "|" & (name of c) & linefeed
      end repeat
    end try
  end repeat
end tell
return out
end run'''


@tool("calendar_events", "List calendar events. day_offset 0=today, 1=tomorrow; days = how many days.",
      {"day_offset": I(-30, 365), "days": I(1, 14)}, [])
def calendar_events(day_offset: int = 0, days: int = 1) -> ToolResult:
    out = osa(_CAL_LIST, str(day_offset), str(days), timeout=30)
    rows = []
    for line in out.splitlines():
        parts = line.split("|")
        if len(parts) >= 2:
            rows.append({"start": parts[0], "title": parts[1], "calendar": parts[2] if len(parts) > 2 else ""})
    rows.sort(key=lambda r: r["start"])
    if not rows:
        return ToolResult(True, "No events.", data=[])
    txt = "\n".join(f"{r['start'][11:16]} {r['title']}" for r in rows)
    return ToolResult(True, txt, data=rows)


def _parse_when(when: str) -> datetime:
    when = when.strip()
    for fmt in ("%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S"):
        try:
            return datetime.strptime(when[:19] if "S" in fmt else when[:16], fmt)
        except ValueError:
            continue
    raise ValueError("time must be YYYY-MM-DDTHH:MM")


@tool("calendar_create", "Create a calendar event. start like 2026-12-15T14:00.",
      {"title": S, "start": S, "minutes": I(5, 1440)}, ["title", "start"],
      summary=lambda a: f"Calendar: {a.get('title')} at {a.get('start')}")
def calendar_create(title: str, start: str, minutes: int = 60) -> ToolResult:
    st = _parse_when(start)
    delta = int((st - datetime.now()).total_seconds())
    script = '''on run argv
set s to (current date) + ((item 2 of argv) as integer)
set e to s + ((item 3 of argv) as integer) * minutes
tell application "Calendar"
  set cal to first calendar whose writable is true
  set ev to make new event at end of events of cal with properties {summary:(item 1 of argv), start date:s, end date:e}
  return uid of ev
end tell
end run'''
    uid = osa(script, title, str(delta), str(minutes), timeout=30)
    return ToolResult(True, f"Added “{title}” on {st:%a %d %b %H:%M}.",
                      undo={"tool": "calendar_delete", "args": {"uid": uid}})


@tool("calendar_delete", "Delete a calendar event by uid.", {"uid": S}, ["uid"], risk="approve",
      hidden=True)
def calendar_delete(uid: str) -> ToolResult:
    osa('''on run argv
tell application "Calendar"
  repeat with c in calendars
    try
      delete (every event of c whose uid is (item 1 of argv))
    end try
  end repeat
end tell
end run''', uid, timeout=30)
    return ToolResult(True, "Event deleted.")


@tool("reminders_list", "List open Apple Reminders.", {}, [])
def reminders_list() -> ToolResult:
    out = osa('''set out to ""
tell application "Reminders"
  repeat with r in (reminders whose completed is false)
    set out to out & (name of r) & linefeed
  end repeat
end tell
return out''', timeout=30)
    items = [x for x in out.splitlines() if x.strip()][:30]
    return ToolResult(True, "\n".join(items) or "No open reminders.", data=items)


@tool("create_reminder", "Create an Apple Reminder, optionally due in N minutes or at a time "
      "(YYYY-MM-DDTHH:MM). Sunday will also ping him when due.",
      {"text": S, "in_minutes": I(0, 525600), "at": S}, ["text"],
      summary=lambda a: f"Reminder: {a.get('text')}")
def create_reminder(text: str, in_minutes: int | None = None, at: str | None = None) -> ToolResult:
    due: datetime | None = None
    if at:
        due = _parse_when(at)
    elif in_minutes:
        due = datetime.now() + timedelta(minutes=in_minutes)
    if due:
        delta = int((due - datetime.now()).total_seconds())
        osa('''on run argv
set d to (current date) + ((item 2 of argv) as integer)
tell application "Reminders" to make new reminder with properties {name:(item 1 of argv), due date:d, remind me date:d}
end run''', text, str(delta), timeout=20)
        jid = db.x("INSERT INTO jobs(kind,due,payload,created) VALUES (?,?,?,?)",
                   ("reminder", due.timestamp(), json.dumps({"text": text}), time.time()))
        return ToolResult(True, f"Reminder set for {due:%a %H:%M}: {text}.",
                          undo={"tool": "cancel_job", "args": {"job_id": jid}})
    osa('on run argv\ntell application "Reminders" to make new reminder with properties {name:(item 1 of argv)}\nend run',
        text, timeout=20)
    return ToolResult(True, f"Added reminder: {text}.")


@tool("set_timer", "Start a timer; Sunday notifies when it ends.",
      {"seconds": I(1, 86400), "label": S}, ["seconds"],
      summary=lambda a: f"Timer {a.get('seconds')}s")
def set_timer(seconds: int, label: str = "Timer") -> ToolResult:
    jid = db.x("INSERT INTO jobs(kind,due,payload,created) VALUES (?,?,?,?)",
               ("timer", time.time() + seconds, json.dumps({"label": label[:80]}), time.time()))
    m, s = divmod(seconds, 60)
    human = f"{m} min" + (f" {s}s" if s else "") if m else f"{s}s"
    return ToolResult(True, f"Timer set: {human}.", undo={"tool": "cancel_job", "args": {"job_id": jid}})


@tool("cancel_job", "Cancel a scheduled timer/reminder.", {"job_id": I(1, 10**9)}, ["job_id"],
      hidden=True)
def cancel_job(job_id: int) -> ToolResult:
    db.x("UPDATE jobs SET status='cancelled' WHERE id=? AND status='pending'", (job_id,))
    return ToolResult(True, "Cancelled.")


@tool("create_note", "Create a note in Apple Notes.", {"title": S, "body": S}, ["title"],
      summary=lambda a: f"Note: {a.get('title')}")
def create_note(title: str, body: str = "") -> ToolResult:
    content = f"<h1>{html.escape(title)}</h1><div>{html.escape(body).replace(chr(10), '<br>')}</div>"
    osa('on run argv\ntell application "Notes" to make new note with properties {name:(item 1 of argv), body:(item 2 of argv)}\nend run',
        title, content, timeout=20)
    return ToolResult(True, f"Note saved: {title}.")


_EMAIL = re.compile(r"^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$")


def _mail(to: str, subject: str, body: str, send: bool) -> None:
    if not _EMAIL.match(to.strip()):
        raise ValueError("bad email address")
    osa(f'''on run argv
tell application "Mail"
  set m to make new outgoing message with properties {{subject:(item 2 of argv), content:(item 3 of argv), visible:{"false" if send else "true"}}}
  tell m to make new to recipient at end of to recipients with properties {{address:(item 1 of argv)}}
  {"send m" if send else "save m"}
end tell
end run''', to.strip(), subject, body, timeout=30)


@tool("mail_draft", "Create an email draft in Mail (not sent).", {"to": S, "subject": S, "body": S},
      ["to", "subject", "body"], summary=lambda a: f"Draft email to {a.get('to')}: {a.get('subject')}")
def mail_draft(to: str, subject: str, body: str) -> ToolResult:
    _mail(to, subject, body, send=False)
    return ToolResult(True, f"Draft ready for {to}.")


@tool("mail_send", "Send an email via Mail. Always needs approval.", {"to": S, "subject": S, "body": S},
      ["to", "subject", "body"], risk="approve",
      summary=lambda a: f"SEND email to {a.get('to')} — “{a.get('subject')}”:\n{a.get('body', '')[:400]}")
def mail_send(to: str, subject: str, body: str) -> ToolResult:
    _mail(to, subject, body, send=True)
    return ToolResult(True, f"Sent to {to}.")


# ---------------- screen / clipboard ----------------

def _shot() -> Path:
    config.ensure_dirs()
    p = config.TMP_DIR / f"shot-{int(time.time()*1000)}.png"
    r = run(["/usr/sbin/screencapture", "-x", str(p)], timeout=10)
    if r.returncode != 0 or not p.exists():
        raise RuntimeError("screen capture failed (Screen Recording permission?)")
    return p


@tool("screenshot", "Take a screenshot and save it to the Desktop.", {}, [])
def screenshot() -> ToolResult:
    p = _shot()
    dst = HOME / "Desktop" / f"Sunday Screenshot {datetime.now():%Y-%m-%d at %H.%M.%S}.png"
    shutil.move(str(p), dst)
    return ToolResult(True, f"Screenshot saved to Desktop.", data=str(dst),
                      undo={"tool": "trash_file", "args": {"path": str(dst)}})


def ocr_image(path: Path) -> str:
    import Quartz  # type: ignore
    import Vision  # type: ignore
    from Foundation import NSURL  # type: ignore

    url = NSURL.fileURLWithPath_(str(path))
    src = Quartz.CGImageSourceCreateWithURL(url, None)
    img = Quartz.CGImageSourceCreateImageAtIndex(src, 0, None)
    req = Vision.VNRecognizeTextRequest.alloc().init()
    req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
    req.setUsesLanguageCorrection_(True)
    try:
        req.setRecognitionLanguages_(["en-US", "hi-IN"])
    except Exception:
        pass
    handler = Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(img, None)
    ok, err = handler.performRequests_error_([req], None)
    if not ok:
        raise RuntimeError(f"OCR failed: {err}")
    lines = [o.topCandidates_(1)[0].string() for o in (req.results() or [])]
    return "\n".join(lines)


@tool("read_screen", "Read the text currently on screen (OCR).", {}, [], untrusted_output=True)
def read_screen() -> ToolResult:
    p = _shot()
    try:
        txt = ocr_image(p)
    finally:
        p.unlink(missing_ok=True)
    return ToolResult(True, txt[:8000] or "(no text found on screen)")


@tool("clipboard_get", "Get the clipboard text.", {}, [], untrusted_output=True)
def clipboard_get() -> ToolResult:
    return ToolResult(True, run(["/usr/bin/pbpaste"]).stdout[:8000] or "(clipboard empty)")


@tool("clipboard_set", "Copy text to the clipboard.", {"text": S}, ["text"])
def clipboard_set(text: str) -> ToolResult:
    prev = run(["/usr/bin/pbpaste"]).stdout
    run(["/usr/bin/pbcopy"], input=text)
    return ToolResult(True, "Copied.", undo={"tool": "clipboard_set", "args": {"text": prev[:2000]}})


# ---------------- web ----------------

@tool("web_search", "Search the web (DuckDuckGo). Returns titles, links and snippets.", {"query": S},
      ["query"], untrusted_output=True)
def web_search(query: str) -> ToolResult:
    try:
        from ddgs import DDGS  # type: ignore
    except ImportError:
        from duckduckgo_search import DDGS  # type: ignore
    with DDGS() as d:
        res = list(d.text(query[:200], max_results=5))
    if not res:
        return ToolResult(True, "No results.", data=[])
    txt = "\n".join(f"- {r.get('title')}: {r.get('body')} ({r.get('href')})" for r in res)
    return ToolResult(True, txt, data=res)


# ---------------- system ----------------

def battery() -> tuple[int | None, bool]:
    out = run(["/usr/bin/pmset", "-g", "batt"]).stdout
    m = re.search(r"(\d+)%", out)
    return (int(m.group(1)) if m else None), ("AC Power" in out or "charging;" in out)


@tool("battery_status", "Mac battery level and charging state.", {}, [])
def battery_status() -> ToolResult:
    pct, ac = battery()
    if pct is None:
        return ToolResult(True, "No battery info.")
    return ToolResult(True, f"Battery {pct}%{' (charging)' if ac else ''}.")


@tool("run_shortcut", "Run one of his Apple Shortcuts by exact name.", {"name": S}, ["name"],
      risk="approve", summary=lambda a: f"Run Shortcut “{a.get('name')}”")
def run_shortcut(name: str) -> ToolResult:
    p = run(["/usr/bin/shortcuts", "run", name[:100]], timeout=60)
    if p.returncode != 0:
        return ToolResult(False, f"Shortcut failed: {p.stderr.strip()[:200]}")
    return ToolResult(True, f"Ran “{name}”." + (f" Output: {p.stdout.strip()[:300]}" if p.stdout.strip() else ""))


@tool("list_shortcuts", "List his Apple Shortcuts.", {}, [])
def list_shortcuts() -> ToolResult:
    p = run(["/usr/bin/shortcuts", "list"], timeout=20)
    names = p.stdout.splitlines()[:60]
    return ToolResult(True, ", ".join(names) or "No shortcuts.", data=names)


@tool("run_terminal", "Run a terminal command. ALWAYS needs his approval; the full command is shown.",
      {"command": {"type": "string", "maxLength": 1000}}, ["command"], risk="approve",
      summary=lambda a: f"Run in Terminal:\n$ {a.get('command')}")
def run_terminal(command: str) -> ToolResult:
    p = subprocess.run(["/bin/zsh", "-lc", command], capture_output=True, text=True, timeout=120,
                       cwd=str(HOME))
    out = (p.stdout + ("\n" + p.stderr if p.stderr else "")).strip()
    return ToolResult(p.returncode == 0, f"exit {p.returncode}\n{out[-3000:]}")


@tool("set_meeting_mode", "Meeting mode: pause mic + wake word, text-only replies.",
      {"on": {"type": "boolean"}}, ["on"])
def set_meeting_mode(on: bool) -> ToolResult:
    config.save_settings({"meeting_mode": bool(on)})
    db.emit("state", {"meeting_mode": bool(on)})
    return ToolResult(True, "Meeting mode on — mic off, text only." if on else "Meeting mode off.",
                      undo={"tool": "set_meeting_mode", "args": {"on": not on}})
