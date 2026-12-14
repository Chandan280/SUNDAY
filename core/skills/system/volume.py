from skills._common import I, Result, osa, skill


def get_volume() -> int:
    return int(osa("output volume of (get volume settings)") or 0)


def set_vol(ctx, level: int) -> Result:
    level = max(0, min(100, int(level)))
    prev = int(osa("on run argv\nset p to output volume of (get volume settings)\n"
                   "set volume output volume ((item 1 of argv) as integer)\nreturn p\nend run", str(level)) or 0)
    return Result(True, ctx.t(f"Volume {level}%.", f"Volume {level}% kar diya."),
                  undo={"skill": "volume_set", "args": {"level": prev}})


def _parse(m, ctx):
    n = int(m.group("n"))
    return {"level": n} if 0 <= n <= 100 else None


SKILL = skill(
    "volume_set", "system", "Set the Mac output volume to a percentage 0-100.", set_vol,
    examples=["volume 40", "awaaz 30 pe karo", "set volume to 70%", "volume ko 50 kar do", "वॉल्यूम 20 करो"],
    params={"level": I(0, 100)}, required=["level"], level="L0", priority=20,
    patterns=[r"(?:set )?(?:the )?(?:volume|awaaz|sound)(?: level)? (?:to |ko |pe |par |at )?(?P<n>\d{1,3})(?: ?%| percent)?(?: (?:pe|par))?(?: (?:karo|kardo|kar do|set karo|rakho|kar))?",
              r"(?P<n>\d{1,3})(?: ?%| percent)? (?:volume|awaaz)(?: (?:karo|kardo|kar do|pe karo))?"],
    parse=_parse, summary=lambda a: f"Volume → {a.get('level')}%")
