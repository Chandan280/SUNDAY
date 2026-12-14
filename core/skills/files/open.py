from pathlib import Path

from skills._common import S, Result, run, safe_path, skill


def _run(ctx, path: str = "") -> Result:
    if not path or path in ("it", "this", "that", "last"):
        path = ctx.recall("file") or ""
    if not path:
        return Result(False, ctx.t("Which file?", "Kaunsi file?"))
    p = safe_path(path)
    run(["/usr/bin/open", str(p)])
    ctx.remember("file", str(p))
    return Result(True, ctx.t(f"Opened {p.name}.", f"{p.name} khol di."))


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("n"):
        files = ctx.recall("files") if ctx else None
        idx = {"pehli": 0, "first": 0, "1": 0, "dusri": 1, "second": 1, "2": 1, "teesri": 2, "third": 2, "3": 2}.get(g["n"])
        if files and idx is not None and idx < len(files):
            return {"path": files[idx]}
        return None
    f = ctx.recall("file") if ctx else None
    return {"path": f} if f else None


SKILL = skill(
    "file_open", "files", "Open a file or folder (path inside home) with its default app.", _run,
    examples=["isko kholo", "wahi file kholo", "open it", "pehli wali kholo", "open the second one"],
    params={"path": S}, level="L0", priority=35,
    patterns=[r"(?:{IT}|wahi|wohi|same) (?:file|pdf|wali file)? ?(?:kholo|khol do|open karo|open)",
              r"open (?:it|that|this|that file|the file)",
              r"(?P<n>pehli|dusri|teesri|first|second|third|1|2|3)(?: wali| one| file)? (?:kholo|khol do|open karo|open)",
              r"open the (?P<n>first|second|third)(?: one| file)?"],
    parse=_parse, summary=lambda a: f"Open {Path(a.get('path','')).name}")
