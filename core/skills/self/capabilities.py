from collections import defaultdict

from skills._common import Result, skill
from sunday.skillkit import REGISTRY


def _run(ctx) -> Result:
    by = defaultdict(list)
    for s in REGISTRY.values():
        if s.llm and s.status != "planned" and s.examples:
            by[s.category].append(s.examples[0])
    parts = [f"{c}: {', '.join(v[:3])}" for c, v in sorted(by.items())]
    return Result(True, ctx.t("I can — ", "Main ye kar sakta hoon — ") + " | ".join(parts), data=dict(by))


SKILL = skill(
    "capabilities", "self", "List what Sunday can do, with examples.", _run,
    examples=["kya kya kar sakte ho", "what can you do", "help", "tumhare features kya hain"],
    level="L0", priority=2, llm=False,
    patterns=[r"(?:what can you do|kya kya kar sakte ho|kya kar sakte ho|help|tum kya (?:kya )?kar sakte ho|what are your (?:features|skills)|(?:tumhare|your) (?:features|skills)(?: kya hain)?)"])
