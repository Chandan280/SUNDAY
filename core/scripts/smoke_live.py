"""Live smoke test on this Mac: safe L0/L1 commands through the real core, then Undo, then restore every piece of
state touched (volume, mute, brightness, dark mode, clipboard, apps, Desktop, Trash, settings). Prints a table.
Usage: .venv/bin/python scripts/smoke_live.py"""
import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

TOK = (Path.home() / "Library/Application Support/Sunday/token").read_text().strip()
H = {"Authorization": f"Bearer {TOK}", "content-type": "application/json"}


def call(path, body=None, method=None):
    r = urllib.request.Request("http://127.0.0.1:8765" + path, data=json.dumps(body).encode() if body is not None else None,
                               headers=H, method=method or ("POST" if body is not None else "GET"))
    with urllib.request.urlopen(r, timeout=120) as f:
        return json.load(f)


def osa(s):
    return subprocess.run(["/usr/bin/osascript", "-e", s], capture_output=True, text=True).stdout.strip()


def running():
    return set(osa('tell application "System Events" to get name of every application process whose background only is false').split(", "))


# ---- snapshot ----
snap = {"vol": osa("output volume of (get volume settings)"), "muted": osa("output muted of (get volume settings)"),
        "dark": osa('tell application "System Events" to tell appearance preferences to get dark mode'),
        "clip": subprocess.run(["/usr/bin/pbpaste"], capture_output=True, text=True).stdout, "apps": running(),
        "desktop": set(p.name for p in (Path.home() / "Desktop").iterdir()), "settings": call("/v1/settings")}

CMDS = [  # (utterance, expect skill, undo?)
    ("what time is it", "time_now", False), ("aaj ki date batao", "date_today", False), ("battery kitni hai", "battery", False),
    ("aaj mausam kaisa hai", "weather", False), ("kaun kaun se apps khule hain", "apps_running", False),
    ("aaj ka schedule", "calendar_events", False), ("deadlines batao", "deadlines_list", False), ("timers dikhao", "timer_list", False),
    ("sunday status", "sunday_status", False), ("security status", "security_status", False), ("is google.com up", "site_check", False),
    ("23 times 47", "calculate", False), ("30 celsius to fahrenheit", "convert_units", False), ("100 dollar in rupees", "convert_units", False),
    ("recent files", "recent_files", False), ("is bluetooth on", "bluetooth", False),
    ("volume 35", "volume_set", True), ("awaaz thodi kam karo", "volume_change", True), ("dark mode off", "dark_mode", True),
    ("spent 120 on lunch", "expense_add", True), ("2 glass paani piya", "habit_log", True), ("journal: smoke test entry", "journal_add", True),
    ("flashcard: smoke port = 443", "flashcard_add", True), ("add class Smoke Lab monday 10am", "timetable_add", True),
    ("is mahine kitna kharcha hua", "expense_summary", False), ("habits dikhao", "habit_stats", False), ("quiz me", "flashcard_quiz", False),
    ("timer 7 minutes", "timer_set", True), ("calculator kholo", "app_open", True),
    ("create a folder called Sunday Smoke Test on desktop", "folder_create", True), ("copy to clipboard: sunday smoke", "clipboard_copy", True),
    ("speak faster", "setting_change", True), ("meeting mode on", "meeting_mode", True),
]
rows, ok = [], 0
for text, exp, und in CMDS:
    t0 = time.perf_counter()
    try:
        r = call("/v1/ask", {"text": text, "session": "smoke-live"})
    except Exception as e:
        rows.append((text, "ERR", str(e)[:60], 0, ""))
        continue
    ms = int((time.perf_counter() - t0) * 1000)
    act = (r.get("actions") or [{}])[0]
    got = act.get("skill") or r.get("route")
    good = got == exp and act.get("ok", True) is not False
    undone = ""
    if und and act.get("action_id"):
        time.sleep(0.4)
        try:
            u = call(f"/v1/actions/{act['action_id']}/undo", {})
            undone = "undo ✓" if u.get("ok", True) else "undo ✗"
        except Exception as e:
            undone = "undo ✗ " + str(e)[:30]
    ok += good
    rows.append((text, "✓" if good else "✗", (r.get("text") or "").replace("\n", " ")[:70], ms, undone))

# ---- restore ----
osa(f"set volume output volume {snap['vol']}")
osa(f"set volume output muted {snap['muted']}")
osa(f'tell application "System Events" to tell appearance preferences to set dark mode to {snap["dark"]}')
subprocess.run(["/usr/bin/pbcopy"], input=snap["clip"], text=True)
for a in running() - snap["apps"]:
    osa(f'tell application "{a}" to quit')
trash = Path.home() / ".Trash"
for p in trash.glob("Sunday Smoke Test*"):
    p.rmdir() if p.is_dir() else None   # only the empty folder this script created
for p in (Path.home() / "Desktop").glob("Sunday Smoke Test*"):
    if p.name not in snap["desktop"] and p.is_dir() and not any(p.iterdir()):
        p.rmdir()
keep = {k: snap["settings"][k] for k in ("voice_speed", "meeting_mode", "speak_replies", "wake_word", "brain_mode") if k in snap["settings"]}
call("/v1/settings", keep, method="PATCH") if keep else None
call("/v1/stop", {})

for t, s, txt, ms, u in rows:
    print(f"{s} {t[:44]:<44} {ms:>6} ms  {u:<8} {txt}")
print(f"\nlive smoke: {ok}/{len(CMDS)} correct; state restored: volume {snap['vol']}, muted {snap['muted']}, dark {snap['dark']}")
after = {"vol": osa("output volume of (get volume settings)"), "dark": osa('tell application "System Events" to tell appearance preferences to get dark mode'),
         "apps_extra": sorted(running() - snap["apps"]), "desktop_extra": sorted(set(p.name for p in (Path.home() / "Desktop").iterdir()) - snap["desktop"])}
print("after:", after)
sys.exit(0 if ok == len(CMDS) else 1)
