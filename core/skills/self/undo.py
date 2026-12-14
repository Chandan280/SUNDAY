from skills._common import Result, skill


def _run(ctx) -> Result:
    from sunday import approvals
    return approvals.undo(None, ctx)


SKILL = skill(
    "undo", "self", "Undo the last change Sunday made.", _run,
    examples=["undo", "wapas karo", "undo that", "pehle jaisa karo", "वापस करो"],
    level="L0", priority=1, llm=False,
    patterns=[r"(?:undo|wapas karo|wapas kar do|wapas|revert|pehle jaisa karo|pehle jaisa kar do|undo (?:that|it|karo|kar do)|cancel (?:that|it|last))"])
