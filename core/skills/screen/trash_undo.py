from skills._common import S, Result, osa, safe_path, skill


def _run(ctx, path: str) -> Result:
    p = safe_path(path)
    osa('on run argv\ntell application "Finder" to delete (POSIX file (item 1 of argv) as alias)\nend run', str(p))
    return Result(True, ctx.t(f"Moved {p.name} to Trash.", f"{p.name} Trash mein daal di."))


SKILL = skill("file_trash_undo", "files", "Move a file Sunday just created to Trash (Undo helper).", _run,
              params={"path": S}, required=["path"], level="L1", llm=False)
