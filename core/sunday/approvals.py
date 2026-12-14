"""Approvals + activity log + undo (A3, C3).

decide_level() is THE security gate. Everything that runs a skill goes through run_skill().
"""
from __future__ import annotations

import json
import secrets as pysecrets
import time
from typing import Any

from . import db
from .context import Ctx
from .guard import Turn
from .secrets import redact
from .skillkit import REGISTRY, Result, Skill, load_all, max_level, validate_args

APPROVAL_TTL = 15 * 60


def decide_level(s: Skill, args: dict[str, Any], turn: Turn) -> tuple[str, str]:
    """Returns (level, reason). Tainted turns force L2 for any skill (A4)."""
    lvl = s.effective_level(args)
    if lvl == "NEVER":
        return "NEVER", "not allowed"
    if turn.tainted:
        return "L2", "untrusted content in context (" + ", ".join(turn.taint_sources) + ")"
    if turn.origin == "scheduler" and lvl == "L2":
        return "L2", "scheduled job"
    return lvl, {"L2": "risky action", "L1": "", "L0": ""}[lvl]


def log_action(name: str, args: dict[str, Any], res: Result, origin: str, level: str) -> int:
    aid = db.x(
        "INSERT INTO actions(ts,tool,args,status,result,undo,origin) VALUES (?,?,?,?,?,?,?)",
        (time.time(), name, redact(json.dumps(args, ensure_ascii=False))[:2000],
         ("done" if res.ok else "failed") + f":{level}",
         "[private]" if res.private else redact(res.text)[:2000],
         json.dumps(res.undo) if res.undo else None, origin))
    s = REGISTRY.get(name)
    db.emit("action", {"id": aid, "skill": name, "ok": res.ok, "level": level,
                       "summary": s.describe(args) if s else name,
                       "text": "[shown on Mac]" if res.private else redact(res.text)[:300],
                       "undo": bool(res.undo), "origin": origin})
    return aid


def execute(name: str, args: dict[str, Any], ctx: Ctx, level: str = "L0") -> tuple[int, Result]:
    """Run now (gate already passed) and log. Read-only L0 results are logged too (cheap)."""
    load_all()
    s = REGISTRY.get(name)
    if s is None:
        return 0, Result(False, f"Unknown skill {name}.")
    try:
        args = validate_args(s, args)
        res = s.run(ctx, **args)
    except Exception as e:
        res = Result(False, ctx.t(f"That didn't work: {redact(str(e))[:200]}",
                                  f"Nahi ho paaya: {redact(str(e))[:200]}"))
    aid = log_action(name, args, res, ctx.turn.origin, level)
    if res.undo and res.ok:
        ctx.remember("last_undo", aid)
    return aid, res


def request(name: str, args: dict[str, Any], reason: str, ctx: Ctx) -> dict[str, Any]:
    s = REGISTRY[name]
    aid = pysecrets.token_urlsafe(8)
    summary = s.describe(args)
    db.x("INSERT INTO approvals(id,ts,tool,args,summary,reason) VALUES (?,?,?,?,?,?)",
         (aid, time.time(), name, json.dumps(args, ensure_ascii=False), summary, reason))
    payload = {"id": aid, "skill": name, "summary": summary, "reason": reason,
               "origin": ctx.turn.origin, "session": ctx.session, "lang": ctx.lang}
    db.emit("approval", payload)
    return payload


def pending() -> list[dict[str, Any]]:
    cutoff = time.time() - APPROVAL_TTL
    db.x("UPDATE approvals SET status='expired' WHERE status='pending' AND ts<?", (cutoff,))
    return db.q("SELECT id,ts,tool,summary,reason FROM approvals WHERE status='pending' ORDER BY ts")


def decide(aid: str, approve: bool, by: str) -> dict[str, Any]:
    rows = db.q("SELECT * FROM approvals WHERE id=?", (aid,))
    if not rows:
        return {"ok": False, "error": "not found"}
    a = rows[0]
    if a["status"] != "pending":
        return {"ok": False, "error": f"already {a['status']}"}
    if time.time() - a["ts"] > APPROVAL_TTL:
        db.x("UPDATE approvals SET status='expired' WHERE id=?", (aid,))
        return {"ok": False, "error": "expired"}
    # atomic claim: first decider wins (Mac vs Telegram)
    c = db.conn()
    cur = c.execute("UPDATE approvals SET status=?, decided_by=?, decided_ts=? WHERE id=? AND status='pending'",
                    ("approved" if approve else "denied", by, time.time(), aid))
    c.commit()
    if cur.rowcount != 1:
        return {"ok": False, "error": "already decided"}
    if not approve:
        db.emit("approval_done", {"id": aid, "approved": False, "text": "Cancelled."})
        return {"ok": True, "approved": False, "text": "Theek hai, cancel kar diya."}
    ctx = Ctx(Turn(origin=by))
    _, res = execute(a["tool"], json.loads(a["args"]), ctx, level="L2")
    db.x("UPDATE approvals SET result=? WHERE id=?", ("[private]" if res.private else redact(res.text)[:2000], aid))
    db.emit("approval_done", {"id": aid, "approved": True, "ok": res.ok,
                              "text": "[shown on Mac]" if res.private else redact(res.text)[:500]})
    return {"ok": True, "approved": True, "result_ok": res.ok,
            "text": res.text if not (res.private and by == "telegram") else "Done — shown on your Mac."}


def undo(action_id: int | None, ctx: Ctx) -> Result:
    if action_id is None:
        rows = db.q("SELECT id, undo FROM actions WHERE undo IS NOT NULL AND status LIKE 'done%' "
                    "ORDER BY id DESC LIMIT 1")
    else:
        rows = db.q("SELECT id, undo FROM actions WHERE id=?", (int(action_id),))
    if not rows or not rows[0]["undo"]:
        return Result(False, ctx.t("Nothing to undo.", "Undo karne ko kuch nahi hai."))
    spec = json.loads(rows[0]["undo"])
    _, res = execute(spec["skill"], spec.get("args", {}), ctx, level="L1")
    if res.ok:
        db.x("UPDATE actions SET undo=NULL, status='undone' WHERE id=?", (rows[0]["id"],))
        return Result(True, ctx.t("Undone. ", "Wapas kar diya. ") + res.text)
    return res


def activity(limit: int = 50, since: float | None = None) -> list[dict[str, Any]]:
    if since:
        return db.q("SELECT id,ts,tool,args,status,result,undo IS NOT NULL AS can_undo,origin FROM actions "
                    "WHERE ts>=? ORDER BY id DESC LIMIT ?", (since, limit))
    return db.q("SELECT id,ts,tool,args,status,result,undo IS NOT NULL AS can_undo,origin FROM actions "
                "ORDER BY id DESC LIMIT ?", (limit,))
