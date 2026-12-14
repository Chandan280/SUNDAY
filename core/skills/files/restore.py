import shutil

from skills._common import S, Result, safe_path, skill


def _run(ctx, src: str, dst: str) -> Result:
    s = safe_path(src)
    d = safe_path(dst, must_exist=False)
    if d.exists():
        return Result(False, ctx.t("Something already exists there.", "Wahan pehle se kuch hai."))
    shutil.move(str(s), str(d))
    return Result(True, ctx.t(f"Restored {d.name}.", f"{d.name} wapas aa gayi."))


SKILL = skill("file_restore", "files", "Restore/move a file back (Undo helper).", _run,
              params={"src": S, "dst": S}, required=["src", "dst"], level="L1", llm=False)
