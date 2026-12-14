import json
import time

from skills._common import Result, human_secs, skill
from sunday import db


def _run(ctx) -> Result:
    rows = db.q("SELECT id, due, payload FROM jobs WHERE kind='timer' AND status='pending' ORDER BY due")
    if not rows:
        return Result(True, ctx.t("No timers running.", "Koi timer nahi chal raha."))
    parts = [f"{json.loads(r['payload']).get('label','Timer')}: {human_secs(max(0, int(r['due'] - time.time())))}" for r in rows]
    return Result(True, ctx.t("Left — ", "Bacha hai — ") + "; ".join(parts), data=rows)


SKILL = skill(
    "timer_list", "time", "How much time is left on running timers.", _run,
    examples=["timer mein kitna time bacha hai", "how long left on the timer", "my timers"],
    level="L0", priority=12,
    patterns=[r"(?:how (?:much|long) (?:time )?(?:is )?left on (?:the |my )?timer|timer(?: (?:mein|me))? kitna (?:time |samay )?(?:bacha|baaki)(?: hai)?|(?:my|show|list) timers|timers? (?:status|dikhao))"])
