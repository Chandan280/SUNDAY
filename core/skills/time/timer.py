import json
import time

from skills._common import I, S, Result, human_secs, num, skill, to_seconds
from sunday import db


def _run(ctx, seconds: int, label: str = "Timer") -> Result:
    jid = db.x("INSERT INTO jobs(kind,due,payload,created) VALUES (?,?,?,?)",
               ("timer", time.time() + seconds, json.dumps({"label": label[:80], "seconds": seconds}), time.time()))
    h = human_secs(seconds)
    return Result(True, ctx.t(f"{h} timer started.", f"{h} ka timer laga diya."),
                  undo={"skill": "timer_cancel", "args": {"job_id": jid}})


def _parse(m, ctx):
    g = m.groupdict()
    if g.get("half"):
        return {"seconds": 1800, "label": "Timer"}
    n = num(g.get("n"))
    if not n:
        return None
    sec = to_seconds(n, g.get("u") or "min")
    if not 1 <= sec <= 86400:
        return None
    label = (g.get("label") or "Timer").strip()[:60]
    return {"seconds": sec, "label": label.capitalize() if label != "Timer" else label}


SKILL = skill(
    "timer_set", "time", "Start a countdown timer; Sunday notifies when it ends.", _run,
    examples=["5 min ka timer lagao", "set a timer for 10 minutes", "timer 30 seconds", "aadha ghanta ka timer",
              "25 minute ka pasta timer", "5 मिनट का टाइमर लगाओ"],
    params={"seconds": I(1, 86400), "label": S}, required=["seconds"], level="L1", priority=10,
    patterns=[r"(?:start|set) an? (?P<n>{NUM}) ?(?P<u>{MIN}) timer", r"(?:set |start |laga |lagao )?(?:an? )?(?:(?P<label>[a-z]+) )?timer (?:for |of |ka |ki )?(?P<n>{NUM}) ?(?P<u>{MIN})(?: (?:ka|ki|ke liye))?(?: (?:laga do|lagao|set karo|set kardo|start karo|chalu karo|{DO}))?",
              r"(?P<n>{NUM}) ?(?P<u>{MIN})(?: (?:ka|ki|ke liye|for))?(?: (?P<label>[a-z]+))? timer(?: (?:laga do|lagao|laga|set karo|set kardo|set|start karo|start|chalu karo|{DO}))?",
              r"(?:set |start )?(?:an? )?timer (?P<n>{NUM}) ?(?P<u>{MIN})",
              r"timer (?:laga do|lagao|laga|set karo|set kar do|chalu karo) (?P<n>{NUM}) ?(?P<u>{MIN})(?: (?:ka|ki|ke liye))?",
              r"(?P<half>aadha ghanta|aadhe ghante|half an hour|half hour)(?: ka| ki)? timer(?: (?:laga do|lagao|set karo|{DO}))?",
              r"(?P<n>{NUM}) ?(?P<u>{MIN}) (?:baad|me|mein|later) (?:bata(?:na|o|dena)|alert karna|bolna|batana)"],
    parse=_parse, summary=lambda a: f"Timer {human_secs(int(a.get('seconds', 0)))}")
