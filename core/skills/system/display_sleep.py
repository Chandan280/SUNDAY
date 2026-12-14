from skills._common import Result, run, skill


def _run(ctx) -> Result:
    run(["/usr/bin/pmset", "displaysleepnow"])
    return Result(True, ctx.t("Display off.", "Screen band kar di."))


SKILL = skill(
    "display_sleep", "system", "Turn the display off now (the Mac keeps running).", _run,
    examples=["screen band karo", "turn off the display", "display off"],
    level="L0", priority=23,
    patterns=[r"(?:turn off|switch off) (?:the )?(?:display|screen|monitor)", r"(?:display|screen|monitor) (?:off|band|sula)(?: {DO}| kar do| karo)?",
              r"(?:display|screen) ko (?:band|sula)(?: {DO}| kar do| karo| do)?"])
