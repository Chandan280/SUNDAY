"""B13 expenses: a local ledger only. Never connects to a bank or makes a payment."""
import re
import time
from datetime import datetime

from sunday import db
from skills._common import I, S, Result, num, skill

_CATS = {"food": ("food", "khana", "lunch", "dinner", "breakfast", "chai", "coffee", "snacks", "zomato", "swiggy", "canteen", "mess"),
         "travel": ("auto", "uber", "ola", "metro", "bus", "train", "petrol", "cab", "rapido", "travel"),
         "study": ("book", "books", "kitab", "xerox", "print", "stationery", "course", "fees", "notes"),
         "bills": ("recharge", "bill", "wifi", "electricity", "rent", "subscription"),
         "shopping": ("kapde", "clothes", "shoes", "amazon", "flipkart", "shopping")}


def category_of(note: str) -> str:
    n = note.lower()
    for c, words in _CATS.items():
        if any(re.search(rf"\b{w}\b", n) for w in words):
            return c
    return "other"


def _add(ctx, amount: float, note: str = "", category: str = "") -> Result:
    if not 0 < amount < 10_000_000:
        return Result(False, ctx.t("How much was it?", "Kitne ka tha?"))
    cat = category or category_of(note)
    eid = db.x("INSERT INTO expenses(ts, amount, category, note) VALUES (?,?,?,?)", (time.time(), amount, cat, note[:120]))
    return Result(True, ctx.t(f"Logged ₹{amount:g} for {note or cat} ({cat}).", f"₹{amount:g} likh liya — {note or cat} ({cat})."),
                  undo={"skill": "expense_delete", "args": {"id": eid}})


def _summary(ctx, days: int = 30) -> Result:
    since = time.time() - days * 86400
    rows = db.q("SELECT category, SUM(amount) s, COUNT(*) n FROM expenses WHERE ts>=? GROUP BY category ORDER BY s DESC", (since,))
    if not rows:
        return Result(True, ctx.t("No expenses logged yet.", "Abhi tak koi kharcha nahi likha."))
    total = sum(r["s"] for r in rows)
    parts = ", ".join(f"{r['category']} ₹{r['s']:g}" for r in rows[:5])
    span = ctx.t("today" if days == 1 else f"last {days} days", "aaj" if days == 1 else f"pichhle {days} din")
    return Result(True, ctx.t(f"Spent ₹{total:g} {span}: {parts}.", f"{span} ₹{total:g} kharch hua: {parts}."), data=rows)


def _delete(ctx, id: int) -> Result:
    db.x("DELETE FROM expenses WHERE id=?", (id,))
    return Result(True, ctx.t("Removed that expense.", "Wo kharcha hata diya."))


def _parse_add(m, ctx):
    g = m.groupdict()
    a = num((g.get("a") or "").replace(",", ""))
    note = re.sub(r"\b(?:on|for|ka|ki|ke|pe|par|mein|me|rs|rupees?|rupaye|₹|kharch|kharcha|spent|hua|kiya|lage|diye|ho gaye)\b", " ", g.get("n") or "")
    note = re.sub(r"\s+", " ", note).strip(" ,.")
    return {"amount": a, "note": note[:60]} if a else None


def _parse_sum(m, ctx):
    t = m.group(0)
    return {"days": 1 if re.search(r"\b(aaj|today)\b", t) else 7 if re.search(r"week|hafte|hafta", t) else 30}


A = r"(?:₹|rs\.? ?|inr )?(?P<a>\d[\d,]*(?:\.\d+)?)(?: ?(?:rs|rupees?|rupaye|₹|bucks))?"
ADD = skill(
    "expense_add", "personal", "Log money I spent (local ledger only, no bank).", _add,
    examples=["spent 120 on lunch", "200 rupaye auto mein lage", "chai pe 30 kharch kiye", "add expense 499 recharge"],
    params={"amount": {"type": "number"}, "note": S, "category": S}, required=["amount"], level="L1", priority=22,
    patterns=[rf"(?:i )?spent {A}(?P<n>(?: on| for) .+)?", rf"(?:add|log) (?:an )?expense[: ]+{A}(?P<n>.*)",
              rf"(?P<n>.+?) (?:pe|par|mein|me|ke liye|ka|ki) {A} (?:kharch|kharche|lage|gaye|diye|hue|hua)(?: (?:kiye|ho gaye|kiya|hai|the|hue|hua|gaye))?",
              rf"{A} (?:ka|ki|ke) (?P<n>.+?)(?: (?:liya|li|khaya|kharida|kharidi|kiya))",
              rf"{A} (?P<n>.+?) (?:pe|par|mein|me) (?:kharch|lage|gaye|diye)(?: kiye| hue| hua)?",
              rf"kharcha (?:likho|add karo)[: ]+{A}(?P<n>.*)"],
    parse=_parse_add, summary=lambda a: f"Expense ₹{a.get('amount')} {a.get('note', '')}")
SUM = skill(
    "expense_summary", "personal", "How much I spent (today / week / month), by category.", _summary,
    examples=["how much did i spend this week", "is mahine kitna kharcha hua", "aaj kitna kharch kiya"],
    params={"days": I(1, 365)}, level="L0", priority=22,
    patterns=[r"how much (?:did i|have i) spen[dt](?: (?:today|this week|this month|so far))?", r"(?:my )?(?:expenses?|spending)(?: (?:summary|report|today|this week|this month))?",
              r"(?:aaj|is hafte|is mahine|is month|this week|this month)? ?kitna (?:kharcha|kharch|paisa) (?:hua|kiya|ho gaya|gaya)(?: (?:aaj|is hafte|is mahine))?",
              r"(?:ok )?(?:bhai )?(?:aaj ka |is hafte ka |is mahine ka )?kharch[ae]? (?:batao|bata|dikhao|dikha|summary)", r"what did i spend(?: (?:today|this week|this month))?",
              r"(?:aaj|is hafte|is mahine|this week|today)(?: ka| ki)? (?:kharcha|kharch|spending) (?:kitna|kitni) (?:hua|ho gaya|hui)"],
    parse=_parse_sum)
DEL = skill("expense_delete", "personal", "Delete a logged expense (Undo helper).", _delete,
            params={"id": {"type": "integer"}}, required=["id"], level="L1", llm=False)
