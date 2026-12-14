from skills._common import Result, S, run, skill
from skills.apps._resolve import resolve


def _run(ctx, name: str) -> Result:
    app = resolve(name) or name
    p = run(["/usr/bin/open", "-a", app])
    if p.returncode != 0:
        return Result(False, ctx.t(f"I couldn't find an app called {name}.", f"{name} naam ka app nahi mila."))
    ctx.remember("app", app)
    return Result(True, ctx.t(f"Opened {app}.", f"{app} khol diya."),
                  undo={"skill": "app_quit", "args": {"name": app}})


def _parse(m, ctx):
    raw = m.group("app")
    if raw.lower() in ("meeting mode", "dnd", "focus", "do not disturb", "music", "gaana", "screen",
                       "youtube", "wifi", "bluetooth", "dark mode", "timer"):
        return None
    app = resolve(raw)
    return {"name": app} if app else None


SKILL = skill(
    "app_open", "apps", "Open (launch) a Mac application by name.", _run,
    examples=["VS Code kholo", "open Safari", "chrome chalu karo", "WhatsApp khol do", "launch Spotify",
              "सफारी खोलो"],
    params={"name": S}, required=["name"], level="L0", priority=40,
    patterns=[r"{OPEN} (?P<app>.+?)(?: app)?(?: {DO})?", r"(?P<app>.+?) (?:app )?{OPEN}(?: {DO})?",
              r"(?P<app>.+?) (?:pe|par) jao", r"go to (?P<app>.+)", r"switch to (?P<app>.+)"],
    parse=_parse, summary=lambda a: f"Open {a.get('name')}")
