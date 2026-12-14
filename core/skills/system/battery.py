import re

from skills._common import Result, run, skill


def read() -> dict:
    out = run(["/usr/bin/pmset", "-g", "batt"]).stdout
    m = re.search(r"(\d+)%", out)
    t = re.search(r"(\d+:\d+) remaining", out)
    return {"pct": int(m.group(1)) if m else None, "ac": "AC Power" in out,
            "charging": "charging;" in out and "discharging" not in out, "remaining": t.group(1) if t else None}


def _run(ctx) -> Result:
    b = read()
    if b["pct"] is None:
        return Result(True, ctx.t("No battery info.", "Battery info nahi mili."))
    extra = ""
    if b["charging"]:
        extra = ctx.t(", charging", ", charge ho rahi hai")
    elif b["ac"]:
        extra = ctx.t(", plugged in", ", plugged in hai")
    elif b["remaining"]:
        extra = ctx.t(f", about {b['remaining']} left", f", lagbhag {b['remaining']} bachi hai")
    return Result(True, ctx.t(f"Battery is at {b['pct']}%{extra}.", f"Battery {b['pct']}% hai{extra}."), data=b)


SKILL = skill(
    "battery", "system", "Battery percentage, charging state and time remaining.", _run,
    examples=["battery kitni hai", "how much battery", "battery status", "charge kitna hai", "बैटरी कितनी है"],
    level="L0", priority=25,
    patterns=[r"(?:battery|charge|charging)(?: (?:kitni|kitna) (?:hai|bachi hai|bacha hai|hai abhi))?(?: status| level| percentage| left)?",
              r"(?:how much|kitni|kitna) (?:battery|charge)(?: (?:is left|left|do i have|hai|bachi hai|bacha hai))?",
              r"what(?:s| is) (?:my |the )?battery(?: at| level)?", r"(?:is (?:the )?mac charging|charge ho raha hai kya|charging ho rahi hai kya)"])
