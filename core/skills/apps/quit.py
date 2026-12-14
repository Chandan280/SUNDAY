from skills._common import Result, S, osa, skill
from skills.apps._resolve import resolve, running


def _run(ctx, name: str) -> Result:
    app = resolve(name) or name
    if app not in running():
        return Result(True, ctx.t(f"{app} isn't running.", f"{app} chal hi nahi raha."))
    osa("on run argv\ntell application (item 1 of argv) to quit\nend run", app)
    return Result(True, ctx.t(f"Closed {app}.", f"{app} band kar diya."),
                  undo={"skill": "app_open", "args": {"name": app}})


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("it"):
        app = ctx.recall("app") if ctx else None
        return {"name": app} if app else None
    raw = g.get("app") or ""
    if raw.lower() in ("meeting mode", "dnd", "focus", "music", "gaana", "timer", "wifi", "bluetooth",
                       "awaaz", "volume", "screen", "sab", "sab apps", "all apps", "tab", "dark mode"):
        return None
    app = resolve(raw)
    return {"name": app} if app else None


SKILL = skill(
    "app_quit", "apps", "Quit a running Mac application. macOS still asks to save unsaved work.", _run,
    examples=["Safari band karo", "quit Chrome", "WhatsApp close karo", "isko band karo", "close Spotify"],
    params={"name": S}, required=["name"], level="L1", priority=41,
    patterns=[r"(?P<it>{IT}) (?:app )?(?:band karo|band kardo|band kar do|band|close karo|close|quit karo|quit)",
              r"{QUIT} (?P<app>.+?)(?: app)?",
              r"(?P<app>.+?) (?:app )?(?:band karo|band kardo|band kar do|band|bandh karo|quit karo|close karo|quit|close)"],
    parse=_parse, summary=lambda a: f"Quit {a.get('name')}")
