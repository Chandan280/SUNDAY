"""B9 flashcards with a simple Leitner schedule (boxes 0–4 → 0,1,3,7,14 days)."""
import json
import re
import time

from sunday import db
from skills._common import B, S, Result, recase, skill

_GAP = [0, 1, 3, 7, 14]


def _cur(v=None):
    if v is None:
        r = db.q("SELECT v FROM kv WHERE k='flash_cur'")
        return json.loads(r[0]["v"]) if r else None
    db.x("INSERT INTO kv(k,v) VALUES ('flash_cur',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", (json.dumps(v),))


def _add(ctx, front: str, back: str, deck: str = "general") -> Result:
    front, back = recase(ctx, front), recase(ctx, back)
    fid = db.x("INSERT INTO flashcards(deck, front, back, due, created) VALUES (?,?,?,?,?)",
               (deck[:30] or "general", front[:300], back[:500], time.time(), time.time()))
    return Result(True, ctx.t(f"Card added: {front} → {back}.", f"Card ban gaya: {front} → {back}."),
                  undo={"skill": "flashcard_delete", "args": {"id": fid}})


def _next(ctx, deck: str = "") -> Result:
    q = "SELECT id, front, back, deck FROM flashcards WHERE due<=?" + (" AND deck=?" if deck else "") + " ORDER BY due LIMIT 1"
    rows = db.q(q, (time.time(), deck) if deck else (time.time(),))
    if not rows:
        n = db.q("SELECT COUNT(*) c FROM flashcards")[0]["c"]
        return Result(True, ctx.t("No cards due. Nice!" if n else "No flashcards yet. Say: flashcard: question = answer.",
                                  "Abhi koi card due nahi." if n else "Koi flashcard nahi. Boliye: flashcard: sawaal = jawaab."))
    c = rows[0]
    _cur({"id": c["id"], "shown": False})
    return Result(True, ctx.t(f"Q: {c['front']}  (say “answer” when ready)", f"Sawaal: {c['front']}  (“answer batao” boliye)"))


def _reveal(ctx) -> Result:
    cur = _cur()
    rows = db.q("SELECT front, back FROM flashcards WHERE id=?", (cur["id"],)) if cur else []
    if not rows:
        return Result(False, ctx.t("No card open. Say “quiz me”.", "Koi card khula nahi. “quiz lo” boliye."))
    _cur({"id": cur["id"], "shown": True})
    return Result(True, ctx.t(f"A: {rows[0]['back']}. Did you know it?", f"Jawaab: {rows[0]['back']}. Aata tha?"))


def _grade(ctx, known: bool) -> Result:
    cur = _cur()
    rows = db.q("SELECT box FROM flashcards WHERE id=?", (cur["id"],)) if cur else []
    if not rows:
        return Result(False, ctx.t("No card open.", "Koi card khula nahi."))
    box = min(rows[0]["box"] + 1, 4) if known else 0
    db.x("UPDATE flashcards SET box=?, due=? WHERE id=?", (box, time.time() + _GAP[box] * 86400, cur["id"]))
    nxt = _next(ctx)
    return Result(True, ctx.t("Good. " if known else "Okay, again soon. ", "Badhiya. " if known else "Theek, jaldi phir poochunga. ") + nxt.text)


def _delete(ctx, id: int) -> Result:
    db.x("DELETE FROM flashcards WHERE id=?", (id,))
    return Result(True, ctx.t("Card removed.", "Card hata diya."))


def _parse_add(m, ctx):
    f, b = m.group("f").strip(), m.group("b").strip()
    return {"front": f, "back": b} if f and b else None


ADD = skill(
    "flashcard_add", "study", "Add a flashcard (question = answer).", _add,
    examples=["flashcard: TCP port of HTTPS = 443", "card banao: deadlock ki 4 conditions = mutual exclusion, hold and wait, no preemption, circular wait"],
    params={"front": S, "back": S, "deck": S}, required=["front", "back"], level="L1", priority=20,
    patterns=[r"(?:add |new |make )?(?:a )?(?:new )?flash ?card[: ]+(?P<f>.+?) ?(?:=|->|answer is|jawab|jawaab) ?(?P<b>.+)",
              r"card bana(?:o|do)[: ]+(?P<f>.+?) ?(?:=|->|jawab|jawaab) ?(?P<b>.+)"],
    parse=_parse_add, summary=lambda a: f"Card: {a.get('front')}")
NEXT = skill(
    "flashcard_quiz", "study", "Quiz me on due flashcards.", _next,
    examples=["quiz me", "flashcards revise karao", "quiz lo"], params={"deck": S}, level="L0", priority=20,
    patterns=[r"quiz me(?: on flashcards)?", r"(?:start )?(?:flash ?cards?|cards?) (?:quiz|revise|revision)(?: karao| karo)?",
              r"(?:flash ?cards?|cards) (?:revise karao|revise karo|pucho|poochho)", r"quiz lo|mera quiz lo|revision karao",
              r"(?:test|quiz) me on (?:my )?(?:flash ?cards?|cards)", r"(?:flash ?cards?|cards) (?:ka|se) quiz (?:lo|karo|karao)"])
REVEAL = skill("flashcard_answer", "study", "Show the answer of the open flashcard.", _reveal,
               examples=["answer", "answer batao", "show answer"], level="L0", priority=20,
               patterns=[r"(?:show |tell me the )?answer(?: batao| dikhao| kya hai)?", r"jawa+b (?:batao|dikhao)"],
               parse=lambda m, c: {} if _cur() else None)
GRADE = skill("flashcard_grade", "study", "Mark the open flashcard known or not.", _grade,
              examples=["got it", "yaad tha", "nahi aata tha"], params={"known": B}, required=["known"], level="L0", priority=20,
              patterns=[r"(?P<k>got it|i knew it|knew it|yaad tha|aata tha|aa gaya)", r"didnt know|did not know|forgot it|nahi aata tha|yaad nahi tha|bhool gaya"],
              parse=lambda m, c: {"known": bool(m.groupdict().get("k"))} if (_cur() or {}).get("shown") else None)
DEL = skill("flashcard_delete", "study", "Delete a flashcard (Undo helper).", _delete, params={"id": {"type": "integer"}},
            required=["id"], level="L1", llm=False)
