from skills._common import S, Result, skill
from sunday import memory


def _run(ctx, fact: str) -> Result:
    n = memory.forget_matching(fact)
    if not n:
        return Result(True, ctx.t("I didn't have anything like that saved.", "Aisa kuch yaad nahi tha."))
    return Result(True, ctx.t("Forgotten.", "Bhool gaya."))


SKILL = skill(
    "forget", "self", "Forget a saved memory (also removed from history and future training).", _run,
    examples=["bhool jao ki main coffee peeta hoon", "forget my exam date", "ye bhool jao: Rahul ka number"],
    params={"fact": S}, required=["fact"], level="L1", priority=3,
    patterns=[r"(?P<fact>.{3,}?) (?:bhool jao|bhul jao)", r"(?:forget|bhool jao|bhul jao|bhool ja|ye bhool jao)(?: that| ki| about)?\s*[:,-]?\s*(?P<fact>.{3,})"])
