import time

from sunday import db
from skills._common import B, S, Result, human_secs, skill
from skills.time.timer import _run as timer_run


def _start(ctx, subject: str = "", pomodoro: bool = False) -> Result:
    open_ = db.q("SELECT id FROM study_sessions WHERE end IS NULL")
    if not open_:
        db.x("INSERT INTO study_sessions(start, subject) VALUES (?,?)", (time.time(), subject[:60] or None))
    msg = ctx.t("Study session started" + (f" — {subject}" if subject else "") + ".",
                "Padhai session shuru" + (f" — {subject}" if subject else "") + ".")
    if pomodoro:
        timer_run(ctx, 25 * 60, "Pomodoro")
        msg += ctx.t(" 25-minute pomodoro running.", " 25 min ka pomodoro chal raha hai.")
    return Result(True, msg, undo={"skill": "study_stop", "args": {}})


def _stop(ctx) -> Result:
    r = db.q("SELECT id, start, subject FROM study_sessions WHERE end IS NULL ORDER BY id DESC LIMIT 1")
    if not r:
        return Result(True, ctx.t("No study session running.", "Koi study session chal nahi raha."))
    db.x("UPDATE study_sessions SET end=? WHERE end IS NULL", (time.time(),))
    return Result(True, ctx.t(f"Session done: {human_secs(int(time.time() - r[0]['start']))}. Nice work.",
                              f"Session khatam: {human_secs(int(time.time() - r[0]['start']))}. Badhiya."))


def _stats(ctx, days: int = 1) -> Result:
    since = time.time() - days * 86400 if days > 1 else time.mktime(time.localtime()[:3] + (0, 0, 0, 0, 0, -1))
    rows = db.q("SELECT start, COALESCE(end, ?) AS end, subject FROM study_sessions WHERE start >= ?", (time.time(), since))
    total = sum(r["end"] - r["start"] for r in rows)
    if not rows:
        return Result(True, ctx.t("No study logged yet today.", "Aaj abhi tak koi padhai log nahi hui."))
    span = ctx.t("today", "aaj") if days == 1 else ctx.t("this week", "is hafte")
    return Result(True, ctx.t(f"You studied {human_secs(int(total))} {span} across {len(rows)} sessions.",
                              f"{span.capitalize()} {human_secs(int(total))} padhai hui, {len(rows)} sessions mein."))


START = skill(
    "study_start", "study", "Start a study session (optionally a 25-min pomodoro).", _start,
    examples=["padhai shuru karo", "start studying dbms", "pomodoro start karo"],
    params={"subject": S, "pomodoro": B}, level="L0", priority=30,
    patterns=[r"(?:start|begin) (?:a )?(?P<p>pomodoro)", r"(?P<p>pomodoro)(?: (?:start|shuru|chalu))?(?: {DO})?",
              r"(?:25 ?(?:min|minute|minutes) (?:ka |ki )?)?(?P<p>pomodoro) (?:lagao|laga do|chalao|set karo)",
              r"(?:let'?s|lets|time to) study(?: now)?", r"(?:main |mai )?padhai kar(?:ne)? (?:raha|rahi|ja raha|ja rahi) (?:hoon|hu|hun)(?: ab)?",
              r"(?:start studying|study session start|padhai shuru)(?: (?:karo|kar do|kardo))?(?: (?P<s>[a-z ]{2,30}))?"],
    parse=lambda m, c: {"subject": (m.groupdict().get("s") or "").strip(), "pomodoro": bool(m.groupdict().get("p"))})
STOP = skill(
    "study_stop", "study", "Stop the current study session and report its length.", _stop,
    examples=["padhai khatam", "stop studying", "study session band karo"],
    level="L0", priority=30,
    patterns=[r"(?:stop studying|done studying(?: for (?:today|now))?|end (?:the )?study session|padhai (?:khatam|band|ho gayi)|study session (?:band|stop|khatam))(?: {DO})?"])
STATS = skill(
    "study_stats", "study", "How long he studied today or this week.", _stats,
    examples=["aaj kitna padha", "how much did I study today", "is hafte kitna padha"],
    params={"days": {"type": "integer", "minimum": 1, "maximum": 31}}, level="L0", priority=30,
    patterns=[r"(?:aaj|today)? ?(?:kitna|kitni der|kitne ghante) padha(?: maine| main)?(?: aaj)?", r"how (?:much|long) did i study(?: (?P<w>this week)| today)?",
              r"(?P<w>is hafte|this week) kitna padha"],
    parse=lambda m, c: {"days": 7 if m.groupdict().get("w") else 1})
SKILL = START
