"""Long-term memory: facts, preferences, conversation summaries. View / edit / forget.

Only *relevant* memories are injected: FTS5 bm25 match on the user's message, plus a few
most-recent preferences. Hard cap on injected characters keeps prompts short (speed).
"""
from __future__ import annotations

import re
import time
from typing import Any

from . import db

MAX_FACT_LEN = 500
KINDS = ("fact", "preference")

_REMEMBER = re.compile(
    r"^\s*(?:sunday[, ]+)?(?:please\s+)?(?:remember(?: that)?|yaad rakh(?:na|o)?(?: ki)?|note kar(?:o|lo)?(?: ki)?)\s*[:,-]?\s*(.+)$",
    re.I,
)
_PREF_HINT = re.compile(r"\b(i (?:like|love|prefer|hate|don't like)|mujhe .*(?:pasand|chahiye)|meri pasand)\b", re.I)
_STOP = {"the", "a", "an", "is", "are", "to", "of", "and", "or", "in", "on", "for", "me", "my",
         "i", "you", "what", "kya", "hai", "ka", "ki", "ke", "ko", "se", "mera", "meri", "mujhe",
         "aur", "tha", "thi", "ho", "do", "it", "this", "that", "sunday", "please"}


def parse_remember(text: str) -> str | None:
    m = _REMEMBER.match(text.strip())
    if m:
        fact = m.group(1).strip().rstrip(".")
        return fact or None
    return None


def add(text: str, kind: str | None = None, source: str = "user") -> int:
    text = text.strip()
    if not text or len(text) > MAX_FACT_LEN:
        raise ValueError("fact must be 1..500 chars")
    if kind is None:
        kind = "preference" if _PREF_HINT.search(text) else "fact"
    if kind not in KINDS:
        raise ValueError("bad kind")
    now = time.time()
    dup = db.q("SELECT id FROM facts WHERE lower(text)=lower(?)", (text,))
    if dup:
        db.x("UPDATE facts SET updated=? WHERE id=?", (now, dup[0]["id"]))
        return dup[0]["id"]
    return db.x("INSERT INTO facts(kind,text,source,created,updated) VALUES (?,?,?,?,?)",
                (kind, text, source, now, now))


def edit(fact_id: int, text: str) -> bool:
    text = text.strip()
    if not text or len(text) > MAX_FACT_LEN:
        raise ValueError("fact must be 1..500 chars")
    db.x("UPDATE facts SET text=?, updated=? WHERE id=?", (text, time.time(), int(fact_id)))
    return bool(db.q("SELECT 1 FROM facts WHERE id=?", (int(fact_id),)))


def forget(fact_id: int) -> bool:
    """Delete a memory AND scrub it from stored conversations/summaries so it can never reach a
    future training set (Addendum 4, L5). Only a hash is kept, as an exclusion marker."""
    import hashlib
    rows = db.q("SELECT text FROM facts WHERE id=?", (int(fact_id),))
    if not rows:
        return False
    text = rows[0]["text"]
    db.x("DELETE FROM facts WHERE id=?", (int(fact_id),))
    needle = text.strip().lower()
    if len(needle) >= 6:
        db.x("DELETE FROM messages WHERE instr(lower(text), ?) > 0", (needle,))
        db.x("DELETE FROM summaries WHERE instr(lower(text), ?) > 0", (needle,))
    db.x("INSERT INTO forgotten(ts,text) VALUES (?,?)",
         (time.time(), hashlib.sha256(needle.encode()).hexdigest()))
    return True


def forget_matching(text: str) -> int:
    hits = search(text, limit=3)
    for h in hits:
        forget(h["id"])
    return len(hits)


def list_all() -> list[dict[str, Any]]:
    return db.q("SELECT id,kind,text,source,created,updated FROM facts ORDER BY updated DESC")


def _fts_query(text: str) -> str | None:
    words = [w for w in re.findall(r"\w+", text.lower()) if len(w) > 2 and w not in _STOP]
    if not words:
        return None
    # each word quoted -> no FTS syntax injection; OR for recall, bm25 ranks
    return " OR ".join(f'"{w}"' for w in words[:12])


def search(text: str, limit: int = 5) -> list[dict[str, Any]]:
    fq = _fts_query(text)
    if not fq:
        return []
    return db.q(
        "SELECT f.id, f.kind, f.text FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid "
        "WHERE facts_fts MATCH ? ORDER BY bm25(facts_fts) LIMIT ?",
        (fq, limit),
    )


def relevant(text: str, max_chars: int = 600) -> list[str]:
    seen: set[int] = set()
    out: list[str] = []
    rows = search(text, 5) + db.q(
        "SELECT id, kind, text FROM facts WHERE kind='preference' ORDER BY updated DESC LIMIT 3")
    used = 0
    for r in rows:
        if r["id"] in seen:
            continue
        seen.add(r["id"])
        if used + len(r["text"]) > max_chars:
            break
        out.append(r["text"])
        used += len(r["text"])
    return out


# ---- conversation history + summaries ----

def log_message(session: str, role: str, text: str, source: str | None = None) -> int:
    return db.x("INSERT INTO messages(session,role,text,source,ts) VALUES (?,?,?,?,?)",
                (session, role, text[:8000], source, time.time()))


def recent(session: str, n: int = 6) -> list[dict[str, Any]]:
    rows = db.q("SELECT id, role, text, ts FROM messages WHERE session=? ORDER BY id DESC LIMIT ?",
                (session, n))
    return list(reversed(rows))


def latest_summary(session: str) -> str | None:
    r = db.q("SELECT text FROM summaries WHERE session=? ORDER BY id DESC LIMIT 1", (session,))
    return r[0]["text"] if r else None


def needs_summary(session: str, every: int = 12) -> list[dict[str, Any]] | None:
    last = db.q("SELECT upto_msg FROM summaries WHERE session=? ORDER BY id DESC LIMIT 1", (session,))
    upto = last[0]["upto_msg"] if last else 0
    rows = db.q("SELECT id, role, text FROM messages WHERE session=? AND id>? ORDER BY id",
                (session, upto))
    return rows if len(rows) >= every else None


def save_summary(session: str, text: str, upto_msg: int) -> None:
    db.x("INSERT INTO summaries(session,text,upto_msg,created) VALUES (?,?,?,?)",
         (session, text.strip()[:2000], upto_msg, time.time()))


def summaries(limit: int = 20) -> list[dict[str, Any]]:
    return db.q("SELECT id, session, text, created FROM summaries ORDER BY id DESC LIMIT ?", (limit,))
