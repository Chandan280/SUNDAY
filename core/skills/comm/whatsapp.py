import re
import urllib.parse

from skills._common import Result, run, skill
from skills.comm._contacts import digits, resolve


def _run(ctx, to: str, text: str = "") -> Result:
    phone, who = resolve(to, "phone")
    if not phone:
        return Result(False, who)
    url = f"https://wa.me/{digits(phone)}" + (f"?text={urllib.parse.quote(text[:1000])}" if text else "")
    run(["/usr/bin/open", url])
    # click-to-chat only: it opens the chat with the text typed in; Chandan presses Send himself
    return Result(True, ctx.t(f"WhatsApp chat with {who} is open — press Send when ready.",
                              f"{who} ka WhatsApp chat khul gaya — Send aap dabao."))


def _parse(m, ctx):
    g = m.groupdict()
    to = (g.get("to") or "").strip()
    text = (g.get("text") or "").strip(" :,-")
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(text)
    if text and i >= 0:
        text = raw[i:i + len(text)]
    if not to or re.fullmatch(r"(?:band|bandh|kholo|khol|open|close|quit|chalu|on|off|pe|par)(?: .*)?", to) \
            or re.match(r"(?:band|kholo|khol do|open|close)\b", text.lower()):
        return None
    return {"to": to, "text": text}


SKILL = skill(
    "whatsapp_chat", "comm", "Open a WhatsApp chat (click-to-chat) with a contact, message pre-typed. Never sends by itself.", _run,
    examples=["whatsapp pe rahul ko bolo main aa raha hoon", "open whatsapp chat with mom", "whatsapp amit hi"],
    params={"to": {"type": "string", "maxLength": 80}, "text": {"type": "string", "maxLength": 1000}},
    required=["to"], level="L1", priority=17,
    patterns=[r"whatsapp (?:pe|par|on) (?P<to>[a-z][a-z .]{0,30}?) ko (?:bolo|message karo|msg karo|likho)(?: ki)?\s*(?P<text>.*)",
              r"(?P<to>[a-z][a-z .]{0,30}?) ko whatsapp (?:karo|kardo|pe bolo|message karo)(?: ki)?\s*(?P<text>.*)",
              r"(?:open )?whatsapp chat with (?P<to>[a-z][a-z .]{0,30}?)(?: saying (?P<text>.+))?",
              r"send (?:a )?whatsapp(?: message)? to (?P<to>[a-z][a-z .]{0,30}?)(?: saying (?P<text>.+))?",
              r"whatsapp (?P<to>[a-z][a-z .]{0,30}?) (?P<text>.+)"],
    parse=_parse, summary=lambda a: f"Open WhatsApp chat with {a.get('to')}: “{a.get('text')}”")
