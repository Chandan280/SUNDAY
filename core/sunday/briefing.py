"""Morning briefing and night summary, composed from skills. Every part is optional."""
from __future__ import annotations

import datetime as dt
import time
from concurrent.futures import ThreadPoolExecutor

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


_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="brief")


def _gather(calls: list[tuple[str, dict]], budget: float = 8.0) -> list[str]:
    """Run parts in parallel; a part that is slow (e.g. Calendar waiting on a permission prompt) is skipped."""
    futs = [_POOL.submit(_run, n, **a) for n, a in calls]
    out = []
    deadline = time.time() + budget
    for f in futs:
        try:
            t = f.result(timeout=max(0.1, deadline - time.time()))
        except Exception:
            t = ""
        if t and not t.lower().startswith(("no ", "koi ", "nothing")):
            out.append(t.replace("\n", " "))
    return out


def morning() -> str:
    now = dt.datetime.now()
    parts = [f"Good {'morning' if now.hour < 12 else 'day'}, Chandan. It's {now:%A, %-d %B}."]
    parts += _gather([("weather", {}), ("calendar_events", {"day_offset": 0}), ("deadlines_list", {})])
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
    tom = _gather([("calendar_events", {"day_offset": 1})], budget=6.0)
    if tom:
        parts.append("Tomorrow: " + tom[0])
    dl = db.q("SELECT title FROM deadlines WHERE done=0 AND due BETWEEN ? AND ?", (time.time(), time.time() + 2 * 86400))
    if dl:
        parts.append("Due soon: " + ", ".join(d["title"] for d in dl) + ".")
    return " ".join(parts)
