import re

from skills._common import S, Result, osa, skill
from skills.comm._contacts import resolve


def _run(ctx, to: str, text: str) -> Result:
    handle, who = resolve(to, "phone")
    if not handle:
        return Result(False, who)
    osa('on run argv\ntell application "Messages"\nset s to 1st account whose service type = iMessage\n'
        'send (item 2 of argv) to participant (item 1 of argv) of s\nend tell\nend run', handle, text[:2000], timeout=20)
    return Result(True, ctx.t(f"Sent to {who}.", f"{who} ko bhej diya."))


def _parse(m, ctx):
    g = m.groupdict()
    to, text = (g.get("to") or "").strip(), (g.get("text") or "").strip(" :,-")
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(text)
    if text and i >= 0:
        text = raw[i:i + len(text)]
    if not to or len(text) < 1 or to in ("a", "the", "message"):
        return None
    return {"to": to, "text": text}


SKILL = skill(
    "message_send", "comm", "Send an iMessage/SMS to a contact. Always asks first and shows the full text.", _run,
    examples=["rahul ko message bhejo ki main late hoon", "text mom I'll call later", "send a message to Amit saying meeting at 5"],
    params={"to": {"type": "string", "maxLength": 80}, "text": {"type": "string", "maxLength": 2000}},
    required=["to", "text"], level="L2", priority=18,
    patterns=[r"(?:send (?:a )?(?:message|text|imessage|sms) to|text|message) (?P<to>[a-z][a-z .]{0,30}?) (?:saying|that|ki|:)\s*(?P<text>.+)",
              r"(?P<to>[a-z][a-z .]{0,30}?) ko (?:message|msg|text|sms|imessage) (?:bhejo|bhej do|karo|kar do)(?: ki| that|:)?\s*(?P<text>.+)",
              r"text (?P<to>[a-z]+) (?P<text>.+)",
              r"(?P<to>[a-z][a-z .]{0,30}?) ko (?:bolo|bata do|batao) ki (?P<text>.+)"],
    parse=_parse, summary=lambda a: f"iMessage to {a.get('to')}:\n“{a.get('text')}”")
