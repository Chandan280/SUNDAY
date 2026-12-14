from skills._common import Result, osa, skill


def _run(ctx) -> Result:
    out = osa('set out to ""\ntell application "Reminders"\nrepeat with r in (reminders whose completed is false)\n'
              'set out to out & (name of r) & linefeed\nend repeat\nend tell\nreturn out', timeout=40)
    items = [x for x in out.splitlines() if x.strip()][:25]
    if not items:
        return Result(True, ctx.t("No open reminders.", "Koi reminder pending nahi hai."))
    return Result(True, ctx.t("Open reminders: ", "Pending reminders: ") + "; ".join(items), data=items)


SKILL = skill(
    "reminders_list", "time", "List open Apple Reminders.", _run,
    examples=["my reminders", "reminders dikhao", "kya kya reminders hain", "what are my reminders"],
    level="L0", priority=13,
    patterns=[r"(?:my reminders|show (?:me )?(?:my )?reminders|list (?:my )?reminders|what are my reminders|reminders (?:dikhao|batao|list)|mere reminders?(?: dikhao| batao)?|kya kya reminders(?: hain)?|pending reminders)"])
