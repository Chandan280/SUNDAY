from skills._common import B, Result, skill
from sunday import config, db


def _run(ctx, on: bool) -> Result:
    config.save_settings({"meeting_mode": bool(on)})
    db.emit("state", {"meeting_mode": bool(on)})
    return Result(True, ctx.t("Meeting mode on — mic off, text only." if on else "Meeting mode off.",
                              "Meeting mode on — mic band, sirf text." if on else "Meeting mode off."),
                  undo={"skill": "meeting_mode", "args": {"on": not on}})


SKILL = skill(
    "meeting_mode", "system", "Meeting mode: pause mic and wake word, replies text-only.", _run,
    examples=["meeting mode on", "Sunday, meeting mode", "meeting khatam", "meeting mein hoon"],
    params={"on": B}, required=["on"], level="L0", priority=5,
    patterns=[r"(?P<on>meeting mode)(?: (?:{ON}))?", r"(?:{ON}) (?P<on>meeting mode)",
              r"(?P<on>meeting (?:mein|me|main) (?:hoon|hu|hun))", r"meeting mode (?:{OFF})", r"turn (?:on|off) (?P<on>meeting mode)",
              r"meeting (?:khatam|over|done|ho gayi|khatam ho gayi)"],
    parse=lambda m, c: {"on": bool(m.groupdict().get("on")) and not any(w in m.group(0) for w in (" off", " band", " hata", "khatam", "over", "done", "ho gayi"))})
