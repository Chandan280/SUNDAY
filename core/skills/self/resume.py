from skills._common import Result, skill
from sunday import config, db


def _run(ctx) -> Result:
    config.save_settings({"paused_until": 0})
    db.emit("state", {"paused_until": 0})
    return Result(True, ctx.t("I'm back.", "Wapas aa gaya."))


SKILL = skill("resume", "self", "Resume after a pause.", _run, examples=["resume", "wapas aao", "unpause"],
              level="L0", priority=6, llm=False, patterns=[r"(?:resume|unpause|wapas aao|wake up|jaago)"])
