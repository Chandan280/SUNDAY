from skills._common import Result, osa, skill


def _run(ctx) -> Result:
    n = osa('tell application "Finder" to count items of trash')
    osa('tell application "Finder" to empty trash', timeout=120)
    return Result(True, ctx.t(f"Trash emptied ({n} items). This can't be undone.", f"Trash khaali kar diya ({n} items)."))


SKILL = skill(
    "empty_trash", "files", "Permanently empty the Trash. Always asks first; cannot be undone.", _run,
    examples=["trash khaali karo", "empty the trash"],
    level="L2", priority=21, llm=False,
    patterns=[r"empty (?:the |my )?(?:trash|bin|recycle bin)", r"(?:trash|dustbin|bin) (?:khaali|khali|saaf|empty) (?:karo|kardo|kar do)"],
    summary=lambda a: "Permanently empty the Trash (cannot be undone)")
