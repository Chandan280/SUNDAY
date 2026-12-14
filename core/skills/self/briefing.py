from sunday import briefing
from skills._common import Result, skill


BRIEF = skill(
    "briefing_now", "self", "Give the morning briefing now (weather, calendar, deadlines).",
    lambda ctx: Result(True, briefing.morning()),
    examples=["briefing do", "aaj ka briefing", "morning briefing"], level="L0", priority=26,
    patterns=[r"(?:morning |daily |aaj ka |today'?s )?briefing(?: do| de do| sunao| please| batao)?", r"(?:brief me(?: for today)?|what'?s my day(?: going to)?(?: look)? like(?: today)?|aaj ka din kaisa hai)"])
NIGHT = skill(
    "night_summary", "self", "End-of-day summary: actions done, study time, tomorrow's plan, deadlines.",
    lambda ctx: Result(True, briefing.night()),
    examples=["aaj ka summary", "day summary"], level="L0", priority=26,
    patterns=[r"(?:aaj ka|today'?s|day|daily|night) summary(?: do| batao| sunao)?", r"how was my day|aaj din kaisa raha|summari[sz]e (?:my |the )?day"])
SKILL = BRIEF
