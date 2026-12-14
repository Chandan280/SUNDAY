from skills._common import E, Result, osa, run, skill

_ACT = {"shutdown": "shut down", "restart": "restart", "logout": "log out", "sleep": "sleep"}


def _run(ctx, action: str) -> Result:
    if action == "sleep":
        run(["/usr/bin/pmset", "sleepnow"])
    elif action == "logout":
        osa('tell application "System Events" to log out')
    else:
        # System Events asks apps to quit normally, so unsaved work prompts instead of being lost
        osa(f'tell application "System Events" to {"shut down" if action == "shutdown" else "restart"}')
    return Result(True, ctx.t(f"Okay — {_ACT[action]}.", f"Theek hai — {_ACT[action]}."))


def _parse(m, ctx):
    t = m.group(0)
    for k, words in (("restart", ("restart", "reboot")), ("logout", ("log out", "logout", "sign out")),
                     ("sleep", ("sleep", "sula")), ("shutdown", ("shut", "band", "power off"))):
        if any(w in t for w in words):
            return {"action": k}
    return None


SKILL = skill(
    "power", "system", "Shut down, restart, log out or sleep the Mac. Always asks first.", _run,
    examples=["mac band karo", "restart the mac", "log out", "mac ko sula do"],
    params={"action": E(*_ACT)}, required=["action"], level="L2", priority=22, llm=False,
    patterns=[r"(?:shut ?down|power off|restart|reboot|log ?out|sign out|sleep)(?: the| my)? (?:mac|computer|laptop|system)(?: now)?",
              r"(?:shut ?down|restart|reboot|log ?out)(?: now)?",
              r"(?:mac|computer|laptop|system)(?: ko)? (?:band|shut ?down|restart|reboot|sula|sleep)(?: {DO}| kar do| karo)?"],
    parse=_parse, summary=lambda a: f"{_ACT.get(a.get('action'), '?').capitalize()} the Mac")
