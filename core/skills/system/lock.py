from skills._common import Result, osa, skill


def _run(ctx) -> Result:
    osa('tell application "System Events" to keystroke "q" using {control down, command down}')
    return Result(True, ctx.t("Locked.", "Lock kar diya."))


SKILL = skill(
    "lock_screen", "system", "Lock the Mac screen.", _run,
    examples=["lock karo", "lock the screen", "screen lock kar do", "mac lock karo"],
    level="L0", priority=26, note="Sends ⌃⌘Q; needs Accessibility.",
    patterns=[r"(?:lock(?: the)?(?: screen| mac| my mac| computer| laptop)?|(?:screen|mac|laptop) lock (?:karo|kardo|kar do))(?: {DO})?"])
