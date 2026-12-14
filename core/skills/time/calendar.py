from datetime import datetime

from skills._common import I, Result, osa, skill

SCRIPT = '''on run argv
set d0 to (current date)
set time of d0 to 0
set d0 to d0 + ((item 1 of argv) as integer) * days
set d1 to d0 + ((item 2 of argv) as integer) * days
set out to ""
tell application "Calendar"
  repeat with c in calendars
    try
      set evs to (every event of c whose start date ≥ d0 and start date < d1)
      repeat with e in evs
        set out to out & ((start date of e) as «class isot» as string) & "|" & (summary of e) & "|" & ((end date of e) as «class isot» as string) & linefeed
      end repeat
    end try
  end repeat
end tell
return out
end run'''


def events(day_offset: int = 0, days: int = 1) -> list[dict]:
    out = osa(SCRIPT, str(day_offset), str(days), timeout=45)
    rows = []
    for line in out.splitlines():
        p = line.split("|")
        if len(p) >= 2:
            rows.append({"start": p[0], "title": p[1], "end": p[2] if len(p) > 2 else ""})
    rows.sort(key=lambda r: r["start"])
    return rows


def _run(ctx, day_offset: int = 0, days: int = 1) -> Result:
    rows = events(day_offset, days)
    label = {0: ctx.t("today", "aaj"), 1: ctx.t("tomorrow", "kal")}.get(day_offset, ctx.t("then", "us din"))
    if days > 1:
        label = ctx.t("this week", "is hafte")
    if not rows:
        return Result(True, ctx.t(f"Nothing on your calendar {label}.", f"{label.capitalize()} calendar khaali hai."), data=[])
    def fmt(r):
        d = datetime.fromisoformat(r["start"])
        return (d.strftime("%a %-I:%M %p") if days > 1 else d.strftime("%-I:%M %p")) + " " + r["title"]
    body = "; ".join(fmt(r) for r in rows[:12])
    return Result(True, ctx.t(f"{label.capitalize()}: {body}.", f"{label.capitalize()}: {body}."), data=rows)


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("week"):
        return {"day_offset": 0, "days": 7}
    if g.get("tom"):
        return {"day_offset": 1, "days": 1}
    if g.get("parso"):
        return {"day_offset": 2, "days": 1}
    return {"day_offset": 0, "days": 1}


SKILL = skill(
    "calendar_events", "time", "What's on the calendar: day_offset 0=today, 1=tomorrow; days=1..14.", _run,
    examples=["aaj ka schedule", "kal ka schedule batao", "what's on my calendar today", "tomorrow's meetings",
              "is hafte kya hai", "कल का शेड्यूल"],
    params={"day_offset": I(-30, 365), "days": I(1, 14)}, level="L0", priority=14,
    note="Reads Calendar.app via AppleScript (recurring events may show only their first occurrence).",
    patterns=[r"(?:(?P<tom>kal|tomorrow)|(?P<parso>parso)|aaj|today)(?:'?s| ka| ki| ke)? (?:schedule|plan|calendar|meetings?|events?|classes|agenda)(?: (?:kya hai|batao|dikhao|bata do|kya hain))?",
              r"(?:what(?:s| is) on )?(?:my )?(?:schedule|calendar|agenda)(?: for)?(?: (?:(?P<tom2>tomorrow)|today|(?P<week>this week)))?",
              r"(?:what(?:s| is) my|show(?: me)?(?: my)?) (?:(?P<tom3>tomorrow)(?:\'?s)? |today\'?s )?schedule(?: (?P<tom4>tomorrow)| today)?", r"aaj kya kya (?:meetings|classes) (?:hain|hai)", r"(?:what(?:s| is) on my calendar|what do i have|do i have (?:any )?(?:meetings|classes))(?: (?P<tom>tomorrow)| today| (?P<week>this week))?",
              r"(?:(?P<tom>kal)|aaj) (?:kya (?:kya )?(?:hai|plan hai)|ki meetings|ki classes|kya schedule hai)",
              r"(?P<week>is (?:hafte|week)) (?:ka schedule|kya hai|ki meetings)"],
    parse=lambda m, c: _parse(m, c) if not m.groupdict().get("tom2") else {"day_offset": 1, "days": 1})
