from skills._common import S, Result, osa, skill


def _run(ctx, text: str) -> Result:
    text = text.strip()[:2000]
    title = text.split("\n")[0][:60]
    osa('on run argv\ntell application "Notes" to make new note at folder "Notes" with properties '
        '{name:(item 1 of argv), body:(item 2 of argv)}\nend run', title, text, timeout=20)
    return Result(True, ctx.t(f"Noted: “{title}”.", f"Note bana diya: “{title}”."))


def _parse(m, ctx):
    t = (m.groupdict().get("t") or "").strip(" :,-")
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(t)
    if t and i >= 0:
        t = raw[i:i + len(t)]
    return {"text": t} if len(t) >= 2 else None


SKILL = skill(
    "note_create", "time", "Create an Apple Notes note.", _run,
    examples=["note likho: milk, bread, eggs", "take a note buy chargers", "ye note kar lo ki kal lab hai"],
    params={"text": {"type": "string", "maxLength": 2000}}, required=["text"], level="L1", priority=29,
    patterns=[r"(?:take|make|create|add) a note(?: that| saying)?[: ]+(?P<t>.+)",
              r"note (?:likho|likh lo|bana do|banao|kar lo)[: ]+(?P<t>.+)",
              r"(?:ye |yeh )?note kar (?:lo|do)(?: ki)?[: ]+(?P<t>.+)", r"note[:] (?P<t>.+)"],
    parse=_parse, summary=lambda a: f"New note: {a.get('text', '')[:60]}")
