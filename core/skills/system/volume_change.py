from skills._common import I, Result, skill
from skills.system.volume import get_volume, set_vol


def _run(ctx, delta: int) -> Result:
    return set_vol(ctx, get_volume() + delta)


def _parse(m, ctx):
    up = bool(m.groupdict().get("up"))
    more = bool(m.groupdict().get("more"))
    step = 10 if more else 15
    return {"delta": step if up else -step}


SKILL = skill(
    "volume_change", "system", "Turn the volume up or down a step.", _run,
    examples=["volume badhao", "awaaz kam karo", "louder", "turn it down", "thoda aur tez", "volume up"],
    params={"delta": I(-100, 100)}, required=["delta"], level="L0", priority=21, llm=False,
    patterns=[r"(?:(?P<more>thoda(?: aur)?|a bit|little) )?(?:volume|awaaz|sound|aawaz)(?: (?:thoda|thodi))? (?:(?P<up>{UP})|{DOWN})(?: {DO})?",
              r"(?:make it |thodi )?(?:(?P<up>louder|turn (?:it|the volume|volume) up|increase (?:the )?volume|raise (?:the )?volume)|quieter|turn (?:it|the volume|volume) down|lower (?:the )?volume(?: a bit| a little)?|decrease (?:the )?volume|reduce (?:the )?volume)",
              r"(?P<more>thoda) (?:aur )?(?:(?P<up>tez|zyada|louder)|dheere|kam)(?: {DO})?"],
    parse=_parse)
