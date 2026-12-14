from skills._common import E, I, Result, osa, skill


def _run(ctx, direction: str, steps: int = 3) -> Result:
    code = 144 if direction == "up" else 145
    osa("on run argv\nrepeat ((item 2 of argv) as integer) times\n"
        "tell application \"System Events\" to key code ((item 1 of argv) as integer)\n"
        "delay 0.03\nend repeat\nend run", str(code), str(steps))
    return Result(True, ctx.t(f"Brightness {direction}.", "Brightness " + ("badha di." if direction == "up" else "kam kar di.")),
                  undo={"skill": "brightness", "args": {"direction": "down" if direction == "up" else "up", "steps": steps}})


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("max"):
        return {"direction": "up", "steps": 16}
    if g.get("min"):
        return {"direction": "down", "steps": 14}
    return {"direction": "up" if g.get("up") else "down", "steps": 3}


SKILL = skill(
    "brightness", "system", "Change screen brightness up or down (steps 1-16).", _run,
    examples=["brightness badhao", "screen dim karo", "brightness kam karo", "brighter", "full brightness"],
    params={"direction": E("up", "down"), "steps": I(1, 16)}, required=["direction"], level="L0", priority=23,
    note="Uses brightness keys via System Events; needs Accessibility permission.",
    patterns=[r"(?:screen )?(?:brightness|roshni|light of screen)(?: (?:thoda|thodi))? (?:(?P<up>{UP})|{DOWN})(?: {DO})?",
              r"(?:(?P<up>brighter|increase brightness|screen bright karo)|dimmer|decrease brightness|lower brightness|screen dim karo|dim the screen)",
              r"(?:(?P<max>full|max|maximum) brightness|brightness (?P<max2>full|max) (?:karo|kar do))|(?P<min>min|minimum|lowest) brightness"],
    parse=_parse)
