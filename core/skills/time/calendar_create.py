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


SKILL = skill(
    "calendar_create", "time", "Add a calendar event. start as YYYY-MM-DDTHH:MM (local).", _run,
    examples=["kal 3 baje meeting with Rahul calendar mein daalo", "add lab exam on friday 10am",
              "schedule call with professor tomorrow at 4 pm"],
    params={"title": S, "start": S, "minutes": I(5, 1440)}, required=["title", "start"], level="L1", priority=60,
    summary=lambda a: f"Calendar: {a.get('title')} at {a.get('start')}")
