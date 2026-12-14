"""Routines (A6): named sequences of skill calls, triggered by a phrase.

Define by voice: "jab main 'study mode' bolun toh Instagram band karo, Focus on karo, lofi chalao,
50 min ka timer lagao". Each step is resolved with the fast path; if any step can't be resolved
we refuse to save rather than guess.
"""
from __future__ import annotations

import json
import re
import time
from typing import Any

from . import db
from .skillkit import fast_match, normalize

BUILTIN: dict[str, dict[str, Any]] = {
    "good morning": {"triggers": ["good morning", "gm sunday", "subah ho gayi", "suprabhat"],
                     "steps": [{"skill": "briefing_now", "args": {}}]},
    "study mode": {"triggers": ["study mode", "padhai mode", "padhai shuru", "study time"],
                   "steps": [{"skill": "dnd", "args": {"on": True}},
                             {"skill": "music_mood", "args": {"mood": "lofi"}},
                             {"skill": "study_start", "args": {}},
                             {"skill": "timer_set", "args": {"seconds": 3000, "label": "Study"}}]},
    "coding mode": {"triggers": ["coding mode", "code mode", "coding shuru"],
                    "steps": [{"skill": "dnd", "args": {"on": True}},
                              {"skill": "app_open", "args": {"name": "Visual Studio Code"}},
                              {"skill": "app_open", "args": {"name": "Terminal"}}]},
    "meeting mode": {"triggers": ["meeting mode"],
                     "steps": [{"skill": "meeting_mode", "args": {"on": True}}]},
    "break": {"triggers": ["break time", "break mode", "break lena hai", "take a break"],
              "steps": [{"skill": "study_stop", "args": {}},
                        {"skill": "dnd", "args": {"on": False}},
                        {"skill": "timer_set", "args": {"seconds": 600, "label": "Break"}}]},
    "good night": {"triggers": ["good night", "gn sunday", "shubh ratri", "sone ja raha hoon"],
                   "steps": [{"skill": "night_summary", "args": {}},
                             {"skill": "dark_mode", "args": {"on": True}},
                             {"skill": "music_control", "args": {"action": "pause"}}]},
    "leaving home": {"triggers": ["leaving home", "ghar se nikal raha hoon", "bahar ja raha hoon",
                                  "main nikal raha hoon"],
                     "steps": [{"skill": "music_control", "args": {"action": "pause"}},
                               {"skill": "lock_screen", "args": {}}]},
}


def seed() -> None:
    for name, r in BUILTIN.items():
        if not db.q("SELECT 1 FROM routines WHERE name=?", (name,)):
            db.x("INSERT INTO routines(name,triggers,steps,builtin,updated) VALUES (?,?,?,1,?)",
                 (name, json.dumps(r["triggers"]), json.dumps(r["steps"]), time.time()))


def all_routines() -> list[dict[str, Any]]:
    seed()
    rows = db.q("SELECT id,name,triggers,steps,builtin,updated FROM routines ORDER BY name")
    for r in rows:
        r["triggers"] = json.loads(r["triggers"])
        r["steps"] = json.loads(r["steps"])
    return rows


def find(text: str) -> dict[str, Any] | None:
    t = normalize(text)
    t = re.sub(r"\s+(?:on|shuru|start|karo|chalu|activate)$", "", t)
    for r in all_routines():
        if t == r["name"] or t in [normalize(x) for x in r["triggers"]]:
            return r
    return None


_DEF = re.compile(
    r"^(?:jab|when|whenever|agar)\s+(?:main|mai|mein|i|me)\s+(?:(?:say|bolun|bolu|boloon|kahun|kahu|bolta hoon|bolunga)\s+)?"
    r"(?P<name>.+?)\s+(?:toh|to|then|,)\s*(?P<steps>.+)$", re.I)
_SPLIT = re.compile(r"\s*(?:,|\baur\b|\band then\b|\bthen\b|\band\b|\bphir\b|\bfir\b)\s*", re.I)


def parse_definition(text: str) -> tuple[str, list[dict[str, Any]], list[str]] | None:
    t = normalize(text)
    m = _DEF.match(t)
    if not m:
        return None
    name = m.group("name").strip(" '\"")
    name = re.sub(r"\s+(?:bolun|bolu|boloon|kahun|kahu|bolunga|bolta hoon|say)$", "", name)
    steps, failed = [], []
    for part in [p for p in _SPLIT.split(m.group("steps")) if p and p.strip()]:
        hit = fast_match(part)
        if hit is None or hit.skill.name in ("routine_define", "routine_run"):
            failed.append(part)
        else:
            steps.append({"skill": hit.skill.name, "args": hit.args})
    return name, steps, failed


def save(name: str, steps: list[dict[str, Any]], triggers: list[str] | None = None) -> int:
    name = name.strip().lower()[:60]
    if not name or not steps or len(steps) > 15:
        raise ValueError("routine needs a name and 1-15 steps")
    trig = json.dumps(triggers or [name])
    if db.q("SELECT 1 FROM routines WHERE name=?", (name,)):
        db.x("UPDATE routines SET steps=?, triggers=?, updated=? WHERE name=?",
             (json.dumps(steps), trig, time.time(), name))
        return db.q("SELECT id FROM routines WHERE name=?", (name,))[0]["id"]
    return db.x("INSERT INTO routines(name,triggers,steps,builtin,updated) VALUES (?,?,?,0,?)",
                (name, trig, json.dumps(steps), time.time()))


def delete(rid: int) -> bool:
    ok = bool(db.q("SELECT 1 FROM routines WHERE id=?", (int(rid),)))
    db.x("DELETE FROM routines WHERE id=?", (int(rid),))
    return ok
