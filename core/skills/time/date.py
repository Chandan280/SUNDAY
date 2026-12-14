from datetime import datetime

from skills._common import Result, skill


def _run(ctx) -> Result:
    now = datetime.now()
    return Result(True, ctx.t(f"Today is {now:%A, %-d %B %Y}.", f"Aaj {now:%A, %-d %B %Y} hai."))


SKILL = skill(
    "date_today", "time", "Today's date and day.", _run,
    examples=["aaj kya date hai", "what's the date", "aaj kaunsa din hai", "what day is it"],
    level="L0", priority=9, llm=False,
    patterns=[r"(?:what(?:s| is) (?:the |today'?s )?date(?: today)?|today'?s date|aaj (?:ki )?(?:kya )?(?:date|tareekh|tarikh|taarikh)(?: kya)?(?: hai| batao| bata do)?|date (?:batao|kya hai)|aaj kaun ?sa din hai|aaj kya din hai|what day is (?:it|today)(?: today)?|aaj ki date batao|date batao)"])
