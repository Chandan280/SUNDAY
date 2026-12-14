"""B7/B9 class timetable: add classes per weekday, ask what's today / next."""
import re
from datetime import datetime

from sunday import db
from skills._common import I, S, Result, recase, skill
from skills.time._when import WEEKDAYS

_DN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _hm(s: str) -> str | None:
    m = re.match(r"(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|baje)?$", s.strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2) or 0)
    if m.group(3) == "pm" and h < 12:
        h += 12
    elif m.group(3) != "am" and 1 <= h <= 7:  # "2 baje" class = 2 pm
        h += 12
    return f"{h:02d}:{mi:02d}" if h < 24 and mi < 60 else None


def _add(ctx, weekday: int, start: str, subject: str, end: str = "", room: str = "") -> Result:
    subject = recase(ctx, subject)
    st = _hm(start)
    en = _hm(end) if end else None
    if st is None:
        return Result(False, ctx.t("What time is the class?", "Class kitne baje hai?"))
    if en is None:
        h, m = map(int, st.split(":"))
        en = f"{min(h + 1, 23):02d}:{m:02d}"
    tid = db.x("INSERT INTO timetable(weekday, start, end, subject, room) VALUES (?,?,?,?,?)", (weekday, st, en, subject[:60], room[:30]))
    return Result(True, ctx.t(f"Added {subject} on {_DN[weekday]} {st}–{en}.", f"{subject} add ki: {_DN[weekday]} {st}–{en}."),
                  undo={"skill": "timetable_delete", "args": {"id": tid}})


def _today(ctx, day: str = "today") -> Result:
    now = datetime.now()
    wd = (now.weekday() + (1 if day == "tomorrow" else 0)) % 7
    rows = db.q("SELECT start, end, subject, room FROM timetable WHERE weekday=? ORDER BY start", (wd,))
    if day == "next":
        rows = [r for r in rows if r["start"] > now.strftime("%H:%M")][:1]
        if not rows:
            return Result(True, ctx.t("No more classes today.", "Aaj aur koi class nahi."))
        r = rows[0]
        return Result(True, ctx.t(f"Next: {r['subject']} at {r['start']}" + (f", {r['room']}" if r["room"] else "") + ".",
                                  f"Agli class: {r['subject']}, {r['start']} baje" + (f", {r['room']}" if r["room"] else "") + "."))
    if not rows:
        return Result(True, ctx.t("No classes " + ("tomorrow." if day == "tomorrow" else "today."), "Kal koi class nahi." if day == "tomorrow" else "Aaj koi class nahi."))
    return Result(True, "; ".join(f"{r['start']} {r['subject']}" for r in rows) + ".")


def _delete(ctx, id: int) -> Result:
    db.x("DELETE FROM timetable WHERE id=?", (id,))
    return Result(True, ctx.t("Class removed.", "Class hata di."))


_WD = "|".join(sorted(WEEKDAYS, key=len, reverse=True))


def _parse_add(m, ctx):
    g = m.groupdict()
    return {"weekday": WEEKDAYS[g["d"].lower()], "start": g["s"], "end": g.get("e") or "", "subject": g["sub"].strip()}


ADD = skill(
    "timetable_add", "study", "Add a weekly class to my timetable.", _add,
    examples=["add class DBMS monday 10am", "timetable mein OS add karo tuesday 2 baje", "add class maths on friday at 9 to 11"],
    params={"weekday": I(0, 6), "start": S, "end": S, "subject": S, "room": S}, required=["weekday", "start", "subject"], level="L1", priority=21,
    patterns=[rf"add (?:a )?class (?P<sub>.+?) (?:on )?(?P<d>{_WD}) (?:at )?(?P<s>\d{{1,2}}(?:[:.]\d{{2}})? ?(?:am|pm|baje)?)(?: (?:to|se|-) (?P<e>\d{{1,2}}(?:[:.]\d{{2}})? ?(?:am|pm|baje)?))?",
              rf"timetable (?:mein|me) (?P<sub>.+?) (?:add|daal|daalo)(?: karo| do)? (?P<d>{_WD}) (?:ko )?(?P<s>\d{{1,2}}(?:[:.]\d{{2}})? ?(?:am|pm|baje)?)",
              rf"(?P<d>{_WD}) (?:ko )?(?P<s>\d{{1,2}}(?:[:.]\d{{2}})? ?(?:am|pm|baje)?) (?P<sub>.+?) (?:ki )?class (?:add karo|hai add karo|daalo)"],
    parse=_parse_add, summary=lambda a: f"Class {a.get('subject')} day {a.get('weekday')} {a.get('start')}")
TODAY = skill(
    "timetable_today", "study", "Classes today, tomorrow, or the next class.", _today,
    examples=["aaj kaunsi classes hain", "what's my next class", "kal ka timetable"], params={"day": {"type": "string", "enum": ["today", "tomorrow", "next"]}},
    level="L0", priority=13,
    patterns=[r"(?:aaj|today)(?:s)? (?:ki |ka )?(?:classes?|timetable)(?: (?:kya hai|batao|kaunsi hai|kaunsi hain|hain|hai))?", r"(?:aaj )?(?:kaunsi|kon si|konsi) class(?:es)? (?:hai|hain)(?: aaj)?",
              r"(?P<tm>kal|tomorrow)(?:s)? (?:ki |ka )?(?:classes?|timetable)(?: (?:kya hai|batao|kaunsi hain|hain))?", r"(?:whats|what is|when is|wheres) my (?P<nx>next) class",
              r"what classes do i have(?: (?P<tm2>tomorrow)| today)?", r"(?P<tm3>kal) (?:kaunsi|konsi|kon si) class(?:es)? (?:hai|hain)",
              r"(?P<nx2>next|agli) class(?: (?:kab hai|kaunsi hai|kya hai|batao|kitne baje hai))?", r"(?:my |show )?timetable(?: (?:dikhao|batao))?"],
    parse=lambda m, c: {"day": "next" if (m.groupdict().get("nx") or m.groupdict().get("nx2")) else "tomorrow" if (m.groupdict().get("tm") or m.groupdict().get("tm2") or m.groupdict().get("tm3")) else "today"})
DEL = skill("timetable_delete", "study", "Delete a class (Undo helper).", _delete, params={"id": {"type": "integer"}},
            required=["id"], level="L1", llm=False)
