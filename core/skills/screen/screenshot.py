from datetime import datetime

from skills._common import HOME, E, Result, run, skill


def _run(ctx, mode: str = "full") -> Result:
    dst = HOME / "Desktop" / f"Screenshot {datetime.now():%Y-%m-%d at %H.%M.%S}.png"
    flags = {"full": ["-x"], "window": ["-x", "-w"], "area": ["-x", "-i"]}[mode]
    r = run(["/usr/sbin/screencapture", *flags, str(dst)], timeout=60)
    if r.returncode != 0 or not dst.exists():
        return Result(False, ctx.t("Screenshot failed — Screen Recording permission?", "Screenshot nahi hua — Screen Recording permission chahiye."))
    ctx.remember("file", str(dst))
    return Result(True, ctx.t("Screenshot saved to Desktop.", "Screenshot Desktop pe save ho gaya."), file=str(dst),
                  undo={"skill": "file_trash_undo", "args": {"path": str(dst)}})


def _parse(m, ctx):
    t = m.group(0)
    return {"mode": "window" if "window" in t else "area" if ("area" in t or "part" in t or "select" in t) else "full"}


SKILL = skill(
    "screenshot", "screen", "Take a screenshot (full, window or area) and save to Desktop.", _run,
    examples=["screenshot lo", "take a screenshot", "window ka screenshot", "screenshot le lo", "स्क्रीनशॉट लो"],
    params={"mode": E("full", "window", "area")}, level="L1", priority=19,
    patterns=[r"(?:take |le |lo |ek )?(?:a |an )?(?:(?:window|area|part of screen|selected area)(?: ka| ki)? )?screenshot(?: (?:lo|le lo|le|lena|lelo|khicho|khich lo|karo|kar lo|please|now|of (?:the )?(?:screen|window)))?",
              r"capture (?:the )?(?:screen|window)"],
    parse=_parse)
