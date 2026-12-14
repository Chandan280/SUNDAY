"""B13 journal: private entries, stored only in the local DB (never sent to Telegram)."""
import time
from datetime import datetime

from sunday import db
from skills._common import S, Result, skill


def _add(ctx, text: str) -> Result:
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(text.lower()[:20])
    if i >= 0:
        text = raw[i:i + len(text)]
    jid = db.x("INSERT INTO journal(ts, text) VALUES (?,?)", (time.time(), text.strip()[:4000]))
    return Result(True, ctx.t("Saved to your journal.", "Journal mein likh liya."), undo={"skill": "journal_delete", "args": {"id": jid}})


def _read(ctx, n: int = 3) -> Result:
    rows = db.q("SELECT ts, text FROM journal ORDER BY ts DESC LIMIT ?", (n,))
    if not rows:
        return Result(True, ctx.t("Your journal is empty.", "Journal khaali hai."))
    return Result(True, "\n".join(f"{datetime.fromtimestamp(r['ts']):%a %-d %b}: {r['text'][:200]}" for r in rows), private=True)


def _delete(ctx, id: int) -> Result:
    db.x("DELETE FROM journal WHERE id=?", (id,))
    return Result(True, ctx.t("Entry removed.", "Entry hata di."))


ADD = skill(
    "journal_add", "personal", "Write a private journal entry (stays on this Mac).", _add,
    examples=["journal: aaj ka din accha tha", "dear diary today i finished the os project", "journal mein likho ki exam accha gaya"],
    params={"text": {"type": "string", "maxLength": 4000}}, required=["text"], level="L1", priority=21,
    patterns=[r"(?:journal|diary): ?(?P<t>.{3,})", r"dear diary[: ]+(?P<t>.{3,})", r"(?:journal|diary) (?:mein|me) (?:likho|likh do|likh lo)(?: ki)?[: ]+(?P<t>.{3,})",
              r"(?:write|add) (?:in |to )?(?:my )?(?:journal|diary)[: ]+(?P<t>.{3,})"],
    parse=lambda m, c: {"text": m.group("t").strip()}, summary=lambda a: "Journal entry")
READ = skill(
    "journal_read", "personal", "Read my last journal entries (Mac only, never Telegram).", _read,
    examples=["read my journal", "journal padho", "last journal entries"], params={"n": {"type": "integer", "minimum": 1, "maximum": 10}},
    level="L0", priority=21,
    patterns=[r"(?:read|show) (?:my )?(?:last )?(?:journal|diary)(?: entries)?", r"(?:journal|diary) (?:padho|padh ke sunao|dikhao|sunao)",
              r"(?:last|pichhli) (?:journal|diary) entr(?:y|ies)"])
DEL = skill("journal_delete", "personal", "Delete a journal entry (Undo helper).", _delete, params={"id": {"type": "integer"}},
            required=["id"], level="L1", llm=False)
