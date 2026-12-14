import re

from skills._common import B, S, Result, osa, skill
from skills.comm._contacts import resolve

_SCRIPT = '''on run argv
tell application "Mail"
  set m to make new outgoing message with properties {subject:(item 2 of argv), content:(item 3 of argv), visible:true}
  tell m to make new to recipient at end of to recipients with properties {address:(item 1 of argv)}
  if (item 4 of argv) is "send" then send m
end tell
end run'''


def _run(ctx, to: str, subject: str = "", body: str = "", send: bool = False) -> Result:
    addr, who = resolve(to, "email")
    if not addr:
        return Result(False, who)
    osa(_SCRIPT, addr, subject[:200] or "(no subject)", body[:10000], "send" if send else "draft", timeout=30)
    if send:
        return Result(True, ctx.t(f"Email sent to {who}.", f"{who} ko email bhej diya."))
    return Result(True, ctx.t(f"Draft to {who} is open in Mail — review and hit Send.", f"{who} ka draft Mail mein khula hai — dekh ke Send karo."))


def _parse(m, ctx):
    g = m.groupdict()
    to = (g.get("to") or "").strip()
    about = (g.get("about") or "").strip(" :,-")
    if not to or to in ("a", "an", "the") or re.search(r"\b(kholo|khol|open|app|band|karo)\b", to):
        return None
    return {"to": to, "subject": about[:1].upper() + about[1:] if about else "", "body": "", "send": False}


SKILL = skill(
    "email_send", "comm", "Write an email. Default: open a draft in Mail (L1). send=true sends it (always asks first).", _run,
    examples=["email rahul about the project", "professor ko email likho about extension", "send an email to amit@x.com"],
    params={"to": {"type": "string", "maxLength": 120}, "subject": {"type": "string", "maxLength": 200},
            "body": {"type": "string", "maxLength": 10000}, "send": B},
    required=["to"], level="L1", priority=18,
    level_fn=lambda a: "L2" if a.get("send") else "L1",
    patterns=[r"(?:email|mail) (?P<to>[a-z0-9@._\- ]{2,40}?)(?: (?:about|regarding|re)[: ]+(?P<about>.+))?",
              r"(?:write|draft|send) an? email to (?P<to>[a-z0-9@._\- ]{2,40}?)(?: (?:about|regarding)[: ]+(?P<about>.+))?",
              r"(?P<to>[a-z0-9@._\- ]{2,40}?) ko (?:email|mail) (?:likho|bhejo|karo|draft karo)(?: (?:about|ke baare mein)[: ]+(?P<about>.+))?"],
    parse=_parse,
    summary=lambda a: f"{'SEND' if a.get('send') else 'Draft'} email to {a.get('to')}: {a.get('subject')}\n{a.get('body', '')[:400]}")
