import time

from skills._common import I, Result, human_secs, skill
from sunday import db


def _run(ctx, job_id: int = 0) -> Result:
    if not job_id:
        r = db.q("SELECT id FROM jobs WHERE kind='timer' AND status='pending' ORDER BY due LIMIT 1")
        if not r:
            return Result(True, ctx.t("No timers running.", "Koi timer nahi chal raha."))
        job_id = r[0]["id"]
    db.x("UPDATE jobs SET status='cancelled' WHERE id=? AND status='pending'", (job_id,))
    return Result(True, ctx.t("Cancelled.", "Cancel kar diya."))


SKILL = skill(
    "timer_cancel", "time", "Cancel a running timer or Sunday reminder.", _run,
    examples=["timer cancel karo", "stop the timer", "timer hatao"],
    params={"job_id": I(0, 10**9)}, level="L0", priority=11,
    patterns=[r"(?:cancel|stop|delete|remove|hatao|band karo) (?:the |my )?timer", r"timer (?:cancel|stop|hatao|band) ?(?:karo|kardo|kar do)?"])
