from skills._common import B, Result, run, skill


def _run(ctx, on: bool) -> Result:
    name = "Sunday Focus On" if on else "Sunday Focus Off"
    p = run(["/usr/bin/shortcuts", "run", name], timeout=20)
    if p.returncode != 0:
        return Result(False, ctx.t(f"I need an Apple Shortcut named “{name}” for this — see MORNING.md.",
                                   f"Iske liye “{name}” naam ka Shortcut chahiye — MORNING.md dekho."))
    return Result(True, ctx.t("Do Not Disturb on." if on else "Do Not Disturb off.",
                              "DND on kar diya." if on else "DND band kar diya."),
                  undo={"skill": "dnd", "args": {"on": not on}})


SKILL = skill(
    "dnd", "system", "Turn Do Not Disturb (Focus) on or off.", _run,
    examples=["DND on karo", "do not disturb off", "focus mode on", "disturb mat karna"],
    params={"on": B}, required=["on"], level="L1", priority=24, status="partial",
    note="Needs two Apple Shortcuts named 'Sunday Focus On' / 'Sunday Focus Off' (macOS has no Focus CLI).",
    patterns=[r"(?:dnd|do not disturb|focus(?: mode)?) (?:(?P<on>{ON})|{OFF})",
              r"(?:(?P<on>{ON})|{OFF}) (?:dnd|do not disturb|focus(?: mode)?)",
              r"turn (?:(?P<on>on)|off) (?:dnd|do not disturb|focus(?: mode)?)", r"(?P<on>disturb mat karna|dont disturb me|don't disturb me)"],
    parse=lambda m, c: {"on": bool(m.groupdict().get("on"))})
