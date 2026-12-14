from skills._common import B, Result, osa, skill


def _run(ctx, on: bool) -> Result:
    osa(f"set volume output muted {'true' if on else 'false'}")
    return Result(True, ctx.t("Muted." if on else "Unmuted.", "Mute kar diya." if on else "Awaaz wapas on."),
                  undo={"skill": "mute", "args": {"on": not on}})


SKILL = skill(
    "mute", "system", "Mute or unmute the Mac's sound.", _run,
    examples=["mute", "unmute", "awaaz band karo", "sound on karo", "mute kar do"],
    params={"on": B}, required=["on"], level="L0", priority=22,
    patterns=[r"(?P<on>mute)(?: (?:karo|kardo|kar do|the mac|it|sound|the sound))?", r"(?P<off>unmute)(?: (?:karo|kardo|kar do|it))?",
              r"(?:awaaz|sound|volume) (?:(?P<on2>band|off|mute)|(?P<off2>chalu|on|wapas on))(?: {DO})?"],
    parse=lambda m, c: {"on": bool(m.groupdict().get("on") or m.groupdict().get("on2"))})
