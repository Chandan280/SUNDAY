"""B13 habits: log a habit, see streaks and counts."""
import re
import time
from datetime import date, datetime, timedelta

from sunday import db
from skills._common import S, Result, num, skill

_SYN = {"water": ("water", "paani", "pani", "glass"), "gym": ("gym", "workout", "exercise", "kasrat"),
        "run": ("run", "running", "jog", "daud"), "walk": ("walk", "tehalna", "walking"),
        "reading": ("read", "reading", "padha", "book"), "meditation": ("meditate", "meditation", "dhyan"),
        "sleep": ("sleep", "soya", "neend"), "coding": ("coding", "code", "leetcode", "dsa")}


def canon(h: str) -> str:
    h = h.lower().strip()
    for k, ws in _SYN.items():
        if any(re.search(rf"\b{w}\b", h) for w in ws):
            return k
    return re.sub(r"[^a-z ]", "", h)[:30].strip() or "habit"


def streak(name: str) -> int:
    days = {datetime.fromtimestamp(r["ts"]).date() for r in db.q("SELECT ts FROM habits WHERE habit=?", (name,))}
    d, n = date.today(), 0
    if d not in days:
        d -= timedelta(days=1)
    while d in days:
        n += 1
        d -= timedelta(days=1)
    return n


def _log(ctx, habit: str, qty: float = 1) -> Result:
    h = canon(habit)
    hid = db.x("INSERT INTO habits(ts, habit, qty) VALUES (?,?,?)", (time.time(), h, qty or 1))
    today = db.q("SELECT SUM(qty) s FROM habits WHERE habit=? AND ts>=?", (h, datetime.combine(date.today(), datetime.min.time()).timestamp()))[0]["s"]
    s = streak(h)
    extra = ctx.t(f" Today: {today:g}." if h == "water" else "", f" Aaj: {today:g}." if h == "water" else "")
    return Result(True, ctx.t(f"Logged {h}. Streak: {s} day{'s' if s != 1 else ''}.{extra}", f"{h} log kar diya. Streak: {s} din.{extra}"),
                  undo={"skill": "habit_delete", "args": {"id": hid}})


def _stats(ctx, habit: str = "") -> Result:
    names = [canon(habit)] if habit else [r["habit"] for r in db.q("SELECT DISTINCT habit FROM habits")]
    if not names:
        return Result(True, ctx.t("No habits logged yet.", "Abhi koi habit log nahi hui."))
    wk = time.time() - 7 * 86400
    parts = []
    for n in names[:6]:
        c = db.q("SELECT COUNT(*) c FROM habits WHERE habit=? AND ts>=?", (n, wk))[0]["c"]
        parts.append(ctx.t(f"{n}: {c} this week, streak {streak(n)}", f"{n}: is hafte {c}, streak {streak(n)}"))
    return Result(True, "; ".join(parts) + ".")


def _delete(ctx, id: int) -> Result:
    db.x("DELETE FROM habits WHERE id=?", (id,))
    return Result(True, ctx.t("Removed.", "Hata diya."))


def _parse_log(m, ctx):
    g = m.groupdict()
    q = num(g.get("q")) if g.get("q") else 1
    h = (g.get("h") or "").strip()
    return {"habit": h, "qty": q or 1} if h else None


LOG = skill(
    "habit_log", "personal", "Log a habit (water, gym, reading, meditation…) and see the streak.", _log,
    examples=["log gym", "drank 2 glasses of water", "aaj gym gaya", "2 glass paani piya", "meditation done"],
    params={"habit": S, "qty": {"type": "number"}}, required=["habit"], level="L1", priority=23,
    patterns=[r"(?:log|track) (?:habit )?(?P<h>[a-z ]{2,30}?)(?: done)?", r"(?:drank|had) (?P<q>\w+) (?P<h>glass(?:es)? of water|bottles? of water)",
              r"(?P<q>\w+) (?P<h>glass|gilas|glass paani|gilas paani|glass pani) (?:piya|pi liya|pee liya)",
              r"(?:aaj )?(?P<h>gym|walk|run|running|jogging) (?:gaya|gayi|ho gaya|kiya|kar liya|done)(?: aaj)?",
              r"(?P<h>meditation|workout|exercise|reading|yoga|leetcode) (?:done|ho gaya|ho gayi|kar liya|kiya|complete)",
              r"(?:paani|pani|water) piya|(?P<h>paani|pani) pi liya"],
    parse=lambda m, c: _parse_log(m, c) or {"habit": "water", "qty": 1}, summary=lambda a: f"Habit: {a.get('habit')}")
STATS = skill(
    "habit_stats", "personal", "Habit counts and streaks.", _stats,
    examples=["my habit streaks", "gym streak kitni hai", "habits dikhao"], params={"habit": S}, level="L0", priority=23,
    patterns=[r"(?:my )?habits?(?: (?:stats|streaks?|report|dikhao|batao))?", r"(?P<h>[a-z]+) streak(?: (?:kitni hai|kya hai|batao))?",
              r"(?:my |meri |mera )?streaks?(?: (?:batao|dikhao))?", r"(?:hows|how is|whats) my (?P<h2>[a-z]+) streak"],
    parse=lambda m, c: {"habit": m.groupdict().get("h") or m.groupdict().get("h2") or ""})
DEL = skill("habit_delete", "personal", "Delete a habit log (Undo helper).", _delete, params={"id": {"type": "integer"}},
            required=["id"], level="L1", llm=False)
