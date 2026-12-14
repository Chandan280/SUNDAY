from datetime import datetime

from skills._common import Result, skill


def _run(ctx) -> Result:
    now = datetime.now()
    return Result(True, ctx.t(f"It's {now:%-I:%M %p}.", f"{now:%-I:%M %p} ho rahe hain."))


SKILL = skill(
    "time_now", "time", "Current local time.", _run,
    examples=["kitne baje hain", "what time is it", "time kya hua", "टाइम क्या है"],
    level="L0", priority=8, llm=False,
    patterns=[r"(?:what(?:s| is) the time(?: now)?|what time is it(?: now)?|time (?:kya|kitna) (?:hai|hua|ho gaya)|kitne baje(?: hain| hai)?|kitna baja(?: hai)?|time batao|samay kya hai|time(?: please)?|current time|abhi kya time hai)"])
