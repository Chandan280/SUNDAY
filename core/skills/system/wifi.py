import re

from skills._common import B, Result, run, skill


def _device() -> str:
    out = run(["/usr/sbin/networksetup", "-listallhardwareports"]).stdout
    m = re.search(r"Hardware Port: Wi-Fi\nDevice: (\S+)", out)
    return m.group(1) if m else "en0"


def _run(ctx, on: bool | None = None) -> Result:
    dev = _device()
    if on is None:
        st = run(["/usr/sbin/networksetup", "-getairportpower", dev]).stdout
        is_on = st.strip().endswith("On")
        return Result(True, ctx.t(f"Wi-Fi is {'on' if is_on else 'off'}.", f"Wi-Fi {'on' if is_on else 'off'} hai."))
    p = run(["/usr/sbin/networksetup", "-setairportpower", dev, "on" if on else "off"])
    if p.returncode != 0:
        return Result(False, p.stderr.strip()[:200] or "networksetup failed")
    return Result(True, ctx.t(f"Wi-Fi {'on' if on else 'off'}.", f"Wi-Fi {'on' if on else 'off'} kar diya."),
                  undo={"skill": "wifi", "args": {"on": not on}})


def _parse(m, ctx):
    t = m.group(0)
    if (t.startswith("is ") or re.search(r"\b(status|on hai|chal raha|connected|kya)\b", t)) and not re.search(r"\b(karo|kardo|kar do|turn)\b", t):
        return {}
    return {"on": not re.search(r"\b(off|band|disable|disconnect|bandh)\b", t)}


SKILL = skill(
    "wifi", "system", "Turn Wi-Fi on/off or check it. Turning it off asks first (it can cut Telegram/remote access).", _run,
    examples=["wifi band karo", "turn on wifi", "wifi on hai kya"],
    params={"on": B}, level="L1", priority=26,
    # off can disconnect the Mac from Telegram/Tailscale, so it always needs a Yes
    level_fn=lambda a: "L2" if a.get("on") is False else "L1",
    patterns=[r"(?:turn |switch )?(?:on|off)? ?wifi(?: (?:on|off|band|chalu|enable|disable|status|on hai kya|chal raha hai kya))?(?: {DO})?",
              r"(?:turn|switch) (?:on|off) (?:the )?wifi", r"wifi (?:{ON}|{OFF})",
              r"is (?:the |my )?wifi (?:on|off|connected|working)"],
    parse=_parse, summary=lambda a: "Wi-Fi status" if a.get("on") is None else f"Wi-Fi {'on' if a['on'] else 'off'}")
