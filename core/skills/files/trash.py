from skills._common import HOME, S, Result, osa, safe_path, skill


def _run(ctx, path: str) -> Result:
    p = safe_path(path)
    if p in (HOME, HOME / "Desktop", HOME / "Documents", HOME / "Downloads"):
        return Result(False, ctx.t("I won't trash a whole top-level folder.", "Poora main folder trash nahi karunga."))
    osa('on run argv\ntell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run', str(p))
    trashed = HOME / ".Trash" / p.name
    undo = {"skill": "file_restore", "args": {"src": str(trashed), "dst": str(p)}} if trashed.exists() else None
    return Result(True, ctx.t(f"Moved {p.name} to Trash.", f"{p.name} Trash mein daal di."), undo=undo)


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("it"):
        f = ctx.recall("file") if ctx else None
        return {"path": f} if f else None
    return None


SKILL = skill(
    "file_trash", "files", "Move a file or folder to the Trash (asks first; Undo restores it).", _run,
    examples=["isko delete karo", "delete this file", "ye file trash mein daalo"],
    params={"path": S}, required=["path"], level="L2", priority=33,
    patterns=[r"(?P<it>{IT}|wahi|this file|that file|ye file) (?:ko )?(?:delete|trash|hatao|mita do|mitao)(?: karo| kardo| kar do)?",
              r"(?:delete|trash) (?P<it>it|this|that|this file|that file)",
              r"(?P<it>{IT}|ye file) trash (?:mein|me) (?:daalo|daal do)"],
    parse=_parse, summary=lambda a: f"Move to Trash: {a.get('path')}")
