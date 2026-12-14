from skills._common import Result, skill
from skills.apps._resolve import running


def _run(ctx) -> Result:
    apps = running()
    return Result(True, ctx.t("Open apps: ", "Khule apps: ") + ", ".join(apps), data=apps)


SKILL = skill(
    "apps_running", "apps", "List the apps that are open right now.", _run,
    examples=["what's open", "kaun kaun se apps khule hain", "which apps are running", "open apps dikhao"],
    level="L0",
    patterns=[r"(?:what(?:s| is| apps are) open|which apps are (?:open|running)|open apps(?: {SHOW})?|"
              r"(?:kaun kaun se|kaunse|kya kya) apps? (?:khule|open|chal rahe) (?:hain|hai)|(?:list |show )?(?:running|open) apps|(?:abhi )?kya (?:kya )?khula (?:hai|hua hai)|kaun (?:kaun )?se apps? (?:khule|chal rahe) (?:hain|hai))"], priority=12)
