import re
import time
from datetime import datetime

from sunday import db
from skills._common import S, Result, skill
from skills.time._when import parse as parse_when


def _add(ctx, title: str, due: str) -> Result:
    try:
        d = datetime.fromisoformat(due)
    except ValueError:
        return Result(False, ctx.t("When is it due?", "Deadline kab hai?"))
    did = db.x("INSERT INTO deadlines(title, due, created) VALUES (?,?,?)", (title[:120], d.timestamp(), time.time()))
    # a reminder the evening before, via the normal job queue
    remind = d.timestamp() - 86400
    if remind > time.time():
        db.x("INSERT INTO jobs(kind,due,payload,created) VALUES ('reminder',?,?,?)",
             (remind, '{"text": "Tomorrow: ' + title[:100].replace('"', "'") + '"}', time.time()))
    return Result(True, ctx.t(f"Deadline saved: {title}, {d:%a %-d %b %-I:%M %p}. I'll remind you the day before.",
                              f"Deadline save: {title}, {d:%a %-d %b %-I:%M %p}. Ek din pehle yaad dila dunga."),
                  undo={"skill": "deadline_done", "args": {"id": did}})


def _list(ctx) -> Result:
    rows = db.q("SELECT id, title, due FROM deadlines WHERE done=0 AND due > ? ORDER BY due LIMIT 8", (time.time() - 86400,))
    if not rows:
        return Result(True, ctx.t("No upcoming deadlines.", "Koi deadline nahi hai."))
    lines = [f"• {r['title']} — {datetime.fromtimestamp(r['due']):%a %-d %b}" for r in rows]
    return Result(True, ctx.t("Upcoming:\n", "Aane wali deadlines:\n") + "\n".join(lines))


def _done(ctx, id: int) -> Result:
    db.x("UPDATE deadlines SET done=1 WHERE id=?", (id,))
    return Result(True, ctx.t("Marked done.", "Done mark kar diya."))


def _parse(m, ctx):
    dt, rest = parse_when(m.group("x"))
    rest = re.sub(r"\b(?:deadline|submission|submit|karna|due|hai|ki|ka|is|on|by|tak)\b", " ", rest)
    rest = re.sub(r"\s+", " ", rest).strip(" ,")
    if not dt or len(rest) < 2:
        return None
    return {"title": rest[:1].upper() + rest[1:], "due": dt.isoformat(timespec="minutes")}


ADD = skill(
    "deadline_add", "study", "Save a deadline (assignment, exam, submission) with a reminder the day before.", _add,
    examples=["dbms assignment ki deadline friday 5 baje hai", "add deadline: os project due monday 10am"],
    params={"title": S, "due": S}, required=["title", "due"], level="L1", priority=24,
    patterns=[r"(?P<x>.+? (?:ki|ka) (?:deadline|submission) .+)", r"(?:add|save|set) (?:a )?deadline[: ]+(?P<x>.+)",
              r"(?P<x>.+? (?:is )?due (?:on |by )?.+)", r"(?P<x>.+? submit karna hai .+?)(?: tak)?"],
    parse=_parse, summary=lambda a: f"Deadline: {a.get('title')} at {a.get('due')}")
LIST = skill(
    "deadlines_list", "study", "List upcoming deadlines.", _list,
    examples=["deadlines batao", "what are my deadlines"], level="L0", priority=24,
    patterns=[r"(?:my |meri |upcoming |show )?deadlines?(?: (?:batao|dikhao|kya hain|list))?", r"what are my deadlines|kya kya submit karna hai",
              r"(?:any|koi) deadlines?(?: (?:this week|is hafte|hai kya|hain kya|aane wali))?(?: hai kya| hain kya)?"])
DONE = skill("deadline_done", "study", "Mark a deadline done (Undo helper).", _done,
             params={"id": {"type": "integer", "minimum": 1}}, required=["id"], level="L0", llm=False)
SKILL = ADD
