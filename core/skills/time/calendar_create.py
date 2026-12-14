import re
from datetime import datetime

from skills._common import I, S, Result, osa, skill
from skills.time._when import parse as parse_when


def _run(ctx, title: str, start: str, minutes: int = 60) -> Result:
    try:
        st = datetime.fromisoformat(start)
    except ValueError:
        dt, _ = parse_when(start)
        if not dt:
            return Result(False, ctx.t("When should I put it?", "Kab ke liye daalun?"))
        st = dt
    delta = int((st - datetime.now()).total_seconds())
    uid = osa('''on run argv
set s to (current date) + ((item 2 of argv) as integer)
set e to s + ((item 3 of argv) as integer) * minutes
tell application "Calendar"
  set cal to first calendar whose writable is true
  set ev to make new event at end of events of cal with properties {summary:(item 1 of argv), start date:s, end date:e}
  return uid of ev
end tell
end run''', title[:120], str(delta), str(minutes), timeout=30)
    return Result(True, ctx.t(f"Added “{title}” — {st:%a %-d %b, %-I:%M %p}.", f"“{title}” daal diya — {st:%a %-d %b, %-I:%M %p}."),
                  undo={"skill": "calendar_delete", "args": {"uid": uid}})


def _parse(m, ctx):
    x = m.group("x")
    dt, rest = parse_when(x)
    rest = re.sub(r"^(?:add|schedule|put|daalo)\s+|\s+(?:on|at|ko|for)$", "", rest.strip()).strip(" ,")
    if not dt or len(rest) < 2:
        return None
    return {"title": rest[:1].upper() + rest[1:], "start": dt.isoformat(timespec="minutes")}


SKILL = skill(
    "calendar_create", "time", "Add a calendar event. start as YYYY-MM-DDTHH:MM (local).", _run,
    examples=["kal 3 baje meeting with Rahul calendar mein daalo", "add lab exam on friday 10am",
              "schedule call with professor tomorrow at 4 pm"],
    params={"title": S, "start": S, "minutes": I(5, 1440)}, required=["title", "start"], level="L1", priority=25,
    patterns=[r"(?P<x>.+?) (?:calendar|cal) (?:mein|me|main|par|pe) (?:daalo|daal do|add karo|add kardo|add|likho|likh do|save karo|{DO})",
              r"(?:add|put) (?P<x>.+?) (?:to|in|on) (?:my )?calendar",
              r"(?P<x>(?:add|schedule) .+?\b(?:on|at|tomorrow|today|kal|aaj|baje|am|pm)\b.*)"],
    parse=_parse,
    summary=lambda a: f"Calendar: {a.get('title')} at {a.get('start')}")
