from skills._common import B, Result, osa, skill


def _run(ctx, on: bool) -> Result:
    osa(f'tell application "System Events" to tell appearance preferences to set dark mode to {"true" if on else "false"}')
    return Result(True, ctx.t("Dark mode on." if on else "Light mode on.", "Dark mode on." if on else "Light mode on."),
                  undo={"skill": "dark_mode", "args": {"on": not on}})


SKILL = skill(
    "dark_mode", "system", "Switch macOS between dark and light mode.", _run,
    examples=["dark mode on karo", "light mode", "switch to dark mode", "dark mode band karo"],
    params={"on": B}, required=["on"], level="L0", priority=27,
    patterns=[r"(?:switch to |enable |turn on )?(?P<on>dark) mode(?: (?:on|{ON}))?(?: {DO})?",
              r"(?:switch to |enable |turn on )?light mode(?: (?:on|{ON}))?(?: {DO})?",
              r"dark mode (?:{OFF})"],
    parse=lambda m, c: {"on": bool(m.groupdict().get("on")) and not any(w in m.group(0) for w in (" off", " band", " hata"))})
