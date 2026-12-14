from skills._common import S, Result, skill
from sunday import memory


def _run(ctx, fact: str) -> Result:
    fid = memory.add(fact)
    return Result(True, ctx.t("Got it, I'll remember that.", "Theek hai, yaad rakhunga."), data={"id": fid},
                  undo={"skill": "forget", "args": {"fact": fact}})


SKILL = skill(
    "remember", "self", "Save a fact or preference about Chandan to long-term memory.", _run,
    examples=["yaad rakhna ki meri exam 20 dec ko hai", "remember that I like black coffee", "note kar lo ki Rahul ka birthday 5 march hai"],
    params={"fact": S}, required=["fact"], level="L0", priority=3,
    patterns=[r"(?:remember(?: that)?|yaad rakh(?:na|o|lena)?(?: ki)?|note kar(?:o|lo)? ki|ye yaad rakhna)\s*[:,-]?\s*(?P<fact>.{3,})",
              r"(?P<fact>.{3,}?)[ ,]+(?:yaad rakhna|yaad rakho|remember this|remember that)"])
