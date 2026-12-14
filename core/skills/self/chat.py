from datetime import datetime

from skills._common import Result, skill


def _greet(ctx, kind: str = "hi") -> Result:
    h = datetime.now().hour
    if kind == "thanks":
        return Result(True, ctx.t("Anytime, Chandan.", "Koi baat nahi, Chandan."))
    if kind == "how":
        return Result(True, ctx.t("All systems fine, Chandan. You?", "Sab badhiya, Chandan. Aap batao?"))
    part = "morning" if h < 12 else "afternoon" if h < 17 else "evening"
    return Result(True, ctx.t(f"Good {part}, Chandan. What do you need?", "Haan Chandan, bolo?"))


def _parse(m, ctx):
    t = m.group(0)
    if any(w in t for w in ("thank", "shukriya", "dhanyavaad", "dhanyawad", "thx", "ty")):
        return {"kind": "thanks"}
    if any(w in t for w in ("kaise", "how are", "kya haal", "kaisa")):
        return {"kind": "how"}
    return {"kind": "hi"}


SKILL = skill(
    "smalltalk", "self", "Greetings and thanks (instant, no LLM).", _greet,
    examples=["hi", "hello sunday", "kaise ho", "thanks", "shukriya"],
    params={"kind": {"type": "string", "enum": ["hi", "thanks", "how"]}}, level="L0", priority=4, llm=False,
    patterns=[r"(?:hi|hello|hey|namaste|namaskar|yo|sup|hii+|helo)(?: there| sunday)?",
              r"(?:kaise ho|kaisa hai|kya haal hai|kya haal chaal|how are you|how r u|how are u)(?: doing)?",
              r"(?:thanks|thank you|thank u|thanku|shukriya|dhanyavaad|dhanyawad|thx|ty)(?: so much| a lot| bhai| yaar)?"],
    parse=_parse)
