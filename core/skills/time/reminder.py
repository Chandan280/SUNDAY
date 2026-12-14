import json
import re
import time
from datetime import datetime

from skills._common import I, S, Result, osa, skill
from skills.time._when import parse as parse_when
from sunday import db

_FILL = re.compile(r"\b(remind me|mujhe|yaad dila(?:na|o|dena|diyo)?|yaad dilaana|remind karna|remind karo|"
                   r"reminder (?:set karo|lagao|laga do|daal do)|set a reminder|add a reminder|reminder|to|ki|ke|ko|"
                   r"that|about|please|ka|mein|me|baad)\b", re.I)


def _create(ctx, text: str, due_ts: float | None) -> Result:
    text = text.strip()[:200]
    if due_ts:
        delta = int(due_ts - time.time())
        osa('on run argv\nset d to (current date) + ((item 2 of argv) as integer)\n'
            'tell application "Reminders" to make new reminder with properties {name:(item 1 of argv), due date:d, remind me date:d}\nend run',
            text, str(delta), timeout=20)
        jid = db.x("INSERT INTO jobs(kind,due,payload,created) VALUES (?,?,?,?)",
                   ("reminder", due_ts, json.dumps({"text": text}), time.time()))
        when = datetime.fromtimestamp(due_ts)
        same = when.date() == datetime.now().date()
        w = when.strftime("%-I:%M %p") if same else when.strftime("%a %-d %b, %-I:%M %p")
        return Result(True, ctx.t(f"I'll remind you at {w}: {text}.", f"{w} pe yaad dila dunga: {text}."),
                      undo={"skill": "timer_cancel", "args": {"job_id": jid}})
    osa('on run argv\ntell application "Reminders" to make new reminder with properties {name:(item 1 of argv)}\nend run',
        text, timeout=20)
    return Result(True, ctx.t(f"Added to Reminders: {text}.", f"Reminders mein daal diya: {text}."))


def _run(ctx, text: str, in_minutes: int = 0, at: str = "") -> Result:
    due = None
    if in_minutes:
        due = time.time() + in_minutes * 60
    elif at:
        dt, _ = parse_when(at)
        due = dt.timestamp() if dt else None
    return _create(ctx, text, due)


def _parse(m, ctx):
    full = m.string
    dt, rest = parse_when(full)
    what = _FILL.sub(" ", rest)
    what = re.sub(r"\s+", " ", what).strip(" ,.")
    if not what or len(what) < 2:
        if not dt:
            return None
        what = "Reminder"
    args = {"text": what}
    if dt:
        args["at"] = dt.strftime("%Y-%m-%dT%H:%M")
    return args


SKILL = skill(
    "reminder_create", "time",
    "Create an Apple Reminder (syncs to iPhone). Optional 'in_minutes' or 'at' (YYYY-MM-DDTHH:MM). Sunday also pings him when due.",
    _run,
    examples=["remind me in 10 min to call mom", "kal 5 baje yaad dilana assignment submit karna",
              "mujhe 20 minute baad chai yaad dilana", "remind me tomorrow at 9 am about the lab",
              "shaam 7 baje gym yaad dilana", "reminder: buy milk"],
    params={"text": S, "in_minutes": I(0, 525600), "at": S}, required=["text"], level="L1", priority=12,
    patterns=[r"(?:remind me|set a reminder|add a reminder|reminder(?: set karo| lagao| laga do)?)\b.*",
              r".*\b(?:yaad dila(?:na|o|dena|diyo)?|yaad dilaana|remind karna|remind karo|remind kar dena)\b.*",
              r"reminder ?[:,-] ?.+"],
    parse=_parse, summary=lambda a: f"Reminder: {a.get('text')}" + (f" at {a.get('at')}" if a.get('at') else ""))
