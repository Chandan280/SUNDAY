from skills._common import HOME, Result, S, run, skill

FOLDERS = {"downloads": "Downloads", "download": "Downloads", "desktop": "Desktop", "documents": "Documents",
           "docs": "Documents", "pictures": "Pictures", "music": "Music", "movies": "Movies", "home": ""}


def _run(ctx, name: str) -> Result:
    sub = FOLDERS.get(name.lower())
    if sub is None:
        p = HOME / "Desktop" / name
        if not p.is_dir():
            return Result(False, ctx.t(f"No folder called {name}.", f"{name} folder nahi mila."))
    else:
        p = HOME / sub
    run(["/usr/bin/open", str(p)])
    ctx.remember("folder", str(p))
    return Result(True, ctx.t(f"Opened {p.name or 'Home'}.", f"{p.name or 'Home'} khol diya."))


def _parse(m, ctx):
    n = m.group("f").strip()
    return {"name": n} if n.lower() in FOLDERS else None


SKILL = skill(
    "folder_open", "files", "Open a standard folder (Downloads, Desktop, Documents...) in Finder.", _run,
    examples=["downloads kholo", "open my desktop folder", "documents folder kholo"],
    params={"name": S}, required=["name"], level="L0", priority=34,
    patterns=[r"{OPEN} (?:my |the )?(?P<f>[a-z]+)(?: folder)?", r"(?P<f>[a-z]+)(?: folder)? {OPEN}"],
    parse=_parse)
