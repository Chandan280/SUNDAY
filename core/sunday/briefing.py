"""Morning briefing and night summary, composed from skills. Every part is optional."""
from __future__ import annotations

import datetime as dt
import time

from . import db


def _run(name: str, **args) -> str:
    from .context import Ctx, State
    from .guard import Turn
    from .skillkit import REGISTRY, load_all
    load_all()
    s = REGISTRY.get(name)
    if not s:
        return ""
    try:
        r = s.run(Ctx(Turn(origin="app"), st=State()), **args)
        return r.text if r.ok else ""
    except Exception:
        return ""


def morning() -> str:
    now = dt.datetime.now()
    parts = [f"Good {'morning' if now.hour < 12 else 'day'}, Chandan. It's {now:%A, %-d %B}."]
    for name, args in (("weather", {}), ("calendar_events", {"day_offset": 0}), ("deadlines_list", {})):
        t = _run(name, **args)
        if t and not t.lower().startswith(("no ", "koi ")):
            parts.append(t.replace("\n", " "))
    text = " ".join(parts)
    db.kv_set("briefing_today", {"ts": time.time(), "text": text})
    return text


def night() -> str:
    start = dt.datetime.combine(dt.date.today(), dt.time()).timestamp()
    done = db.q("SELECT COUNT(*) AS n FROM actions WHERE ts>=? AND status LIKE 'done%'", (start,))[0]["n"]
    study = db.q("SELECT COALESCE(SUM(COALESCE(end, ?) - start), 0) AS s FROM study_sessions WHERE start>=?",
                 (time.time(), start))[0]["s"]
    parts = [f"Good night, Chandan. Today I handled {done} actions for you."]
    if study > 60:
        parts.append(f"You studied {int(study // 3600)}h {int(study % 3600 // 60)}m.")
    tom = _run("calendar_events", day_offset=1)
    if tom and not tom.lower().startswith(("no ", "koi ", "nothing")):
        parts.append("Tomorrow: " + tom.replace("\n", " "))
    dl = db.q("SELECT title FROM deadlines WHERE done=0 AND due BETWEEN ? AND ?", (time.time(), time.time() + 2 * 86400))
    if dl:
        parts.append("Due soon: " + ", ".join(d["title"] for d in dl) + ".")
    return " ".join(parts)
