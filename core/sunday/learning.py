"""Learning loop (Addendum 4): corrections, learned fast-path phrases, preference learning.

Everything is local SQLite and visible/removable from the Dashboard.
"""
from __future__ import annotations

import json
import re
import time
from typing import Any

from . import db
from .skillkit import normalize

LEARN_AFTER = 3          # successes before an utterance becomes a fast-path pattern
CORRECTION_WINDOW = 120  # seconds after an action in which "nahi/galat" counts as a correction

_CORR = re.compile(
    r"^(?:nahi|nahin|no|nope|galat|wrong|not that|ye nahi|yeh nahi|maine (?:ye|yeh) nahi kaha|"
    r"i meant|mera matlab|matlab|i said|maine kaha)\b[\s,:-]*(?P<rest>.*)$", re.I)


def is_correction(text: str) -> tuple[bool, str]:
    m = _CORR.match(normalize(text))
    if not m:
        return False, ""
    return True, (m.group("rest") or "").strip()


def record_correction(input_text: str, wrong: str | None, right: str | None, kind: str = "correction") -> None:
    db.x("INSERT INTO feedback(ts,input,wrong,right,kind) VALUES (?,?,?,?,?)",
         (time.time(), input_text[:500], wrong, right, kind))
    # a corrected utterance must never be auto-learned for the wrong skill
    if wrong:
        db.x("DELETE FROM learned WHERE utterance=? AND skill=?", (normalize(input_text), wrong))


def similar_corrections(text: str, k: int = 3) -> list[dict[str, Any]]:
    rows = db.q("SELECT input, wrong, right FROM feedback WHERE right IS NOT NULL ORDER BY id DESC LIMIT 200")
    if not rows:
        return []
    try:
        from rapidfuzz import fuzz
    except ImportError:
        return rows[:k]
    t = normalize(text)
    scored = sorted(rows, key=lambda r: -fuzz.token_set_ratio(t, normalize(r["input"])))
    return [r for r in scored[:k] if fuzz.token_set_ratio(t, normalize(r["input"])) >= 60]


def few_shot(text: str) -> str:
    ex = similar_corrections(text)
    if not ex:
        return ""
    lines = [f'- "{e["input"]}" → use {e["right"]} (not {e["wrong"]})' for e in ex]
    return "Past corrections from him:\n" + "\n".join(lines)


# ---------- learned fast-path ----------

def note_success(text: str, skill: str, args: dict[str, Any], via: str) -> None:
    """Called after a skill ran OK. Only LLM-routed hits are worth learning (fast path already knows)."""
    if via != "llm":
        return
    from .skillkit import REGISTRY
    s = REGISTRY.get(skill)
    # only deterministic actions become shortcuts: never web/screen lookups (their answer changes
    # and the LLM's choice to search may itself be the mistake), never anything above L1
    if not s or s.untrusted_output or s.level not in ("L0", "L1") or s.category in ("web", "screen"):
        return
    u = normalize(text)
    if not u or len(u) > 120:
        return
    a = json.dumps(args, ensure_ascii=False, sort_keys=True)
    row = db.q("SELECT id, skill, args, hits FROM learned WHERE utterance=?", (u,))
    if row and (row[0]["skill"] != skill or row[0]["args"] != a):
        db.x("UPDATE learned SET skill=?, args=?, hits=1, active=0, updated=? WHERE id=?",
             (skill, a, time.time(), row[0]["id"]))
        return
    if row:
        hits = row[0]["hits"] + 1
        db.x("UPDATE learned SET hits=?, active=?, updated=? WHERE id=?",
             (hits, 1 if hits >= LEARN_AFTER else 0, time.time(), row[0]["id"]))
    else:
        db.x("INSERT INTO learned(utterance,skill,args,hits,active,updated) VALUES (?,?,?,1,0,?)",
             (u, skill, a, time.time()))


def learned_match(text: str) -> tuple[str, dict[str, Any]] | None:
    r = db.q("SELECT skill, args FROM learned WHERE utterance=? AND active=1", (normalize(text),))
    return (r[0]["skill"], json.loads(r[0]["args"])) if r else None


def learned_list() -> list[dict[str, Any]]:
    return db.q("SELECT id, utterance, skill, args, hits, active, updated FROM learned ORDER BY hits DESC")


def learned_remove(lid: int) -> None:
    db.x("DELETE FROM learned WHERE id=?", (int(lid),))


# ---------- preferences ----------

def note_pref(key: str, value: str) -> None:
    """Count choices; the most frequent (with recency tie-break) becomes the default."""
    r = db.q("SELECT counts FROM prefs WHERE k=?", (key,))
    counts = json.loads(r[0]["counts"]) if r else {}
    counts[value] = counts.get(value, 0) + 1
    best = max(counts.items(), key=lambda kv: (kv[1], kv[0] == value))[0]
    db.x("INSERT INTO prefs(k,v,counts,updated) VALUES (?,?,?,?) ON CONFLICT(k) DO UPDATE SET "
         "v=excluded.v, counts=excluded.counts, updated=excluded.updated",
         (key, best, json.dumps(counts), time.time()))


def pref(key: str, default: str | None = None) -> str | None:
    r = db.q("SELECT v FROM prefs WHERE k=?", (key,))
    return r[0]["v"] if r else default


def prefs_list() -> list[dict[str, Any]]:
    return db.q("SELECT k, v, counts, updated FROM prefs ORDER BY k")


def pref_forget(key: str) -> None:
    db.x("DELETE FROM prefs WHERE k=?", (key,))
