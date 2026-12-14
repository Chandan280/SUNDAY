from skills._common import S, Result, run, safe_path, skill


def _run(ctx, path: str = "") -> Result:
    path = path or ctx.recall("file") or ""
    if not path:
        return Result(False, ctx.t("Which file?", "Kaunsi file?"))
    p = safe_path(path)
    run(["/usr/bin/open", "-R", str(p)])
    return Result(True, ctx.t(f"Showing {p.name} in Finder.", f"Finder mein {p.name} dikha di."))


SKILL = skill(
    "file_reveal", "files", "Reveal a file in Finder.", _run,
    examples=["finder mein dikhao", "show it in finder", "reveal in finder"],
    params={"path": S}, level="L0", priority=36,
    patterns=[r"(?:show|reveal) (?:it |this |that )?in finder", r"(?:{IT} )?finder (?:mein|me|pe) (?:dikhao|kholo|show karo)"],
    parse=lambda m, c: {"path": c.recall("file")} if c and c.recall("file") else None)
