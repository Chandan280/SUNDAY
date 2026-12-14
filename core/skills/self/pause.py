import time

from skills._common import I, Result, skill
from sunday import config, db


def _run(ctx, minutes: int = 60) -> Result:
    until = int(time.time() + minutes * 60)
    config.save_settings({"paused_until": until})
    db.emit("state", {"paused_until": until})
    return Result(True, ctx.t(f"Paused for {minutes} min. Say “resume” or tap the orb to wake me.",
                              f"{minutes} min ke liye pause. “resume” bolo ya orb dabao."),
                  undo={"skill": "resume", "args": {}})


def _parse(m, ctx):
    t = m.group(0)
    import re
    n = re.search(r"(\d+)", t)
    if "ghant" in t or "hour" in t:
        return {"minutes": int(n.group(1)) * 60 if n else 60}
    return {"minutes": int(n.group(1)) if n else 60}


SKILL = skill(
    "pause", "self", "Pause Sunday's mic and proactive pings for a while.", _run,
    examples=["1 ghante ke liye pause", "pause for an hour", "chup raho 30 min", "ek ghante ke liye chup raho"],
    params={"minutes": I(1, 1440)}, level="L0", priority=6,
    patterns=[r"(?:pause|chup raho|silent raho|quiet)(?: for)? (?:an?|ek|\d+) ?(?:hour|ghanta|ghante|min|mins|minute|minutes)",
              r"(?:ek|\d+) ?(?:ghante|ghanta|hour|min|minute)s? (?:ke liye|for) (?:pause|chup raho|silent)(?: {DO})?"],
    parse=_parse)
