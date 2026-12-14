"""B17 change Sunday's own settings by voice. Security settings are not changeable here (voice ID off, remote → Dashboard/CLI)."""
from sunday import config, learning
from skills._common import E, S, Result, skill

_VOICES = {"male": "bm_george", "british": "bm_george", "george": "bm_george", "american": "am_michael", "michael": "am_michael",
           "hindi": "hm_psi", "female": "af_heart", "ladki": "af_heart", "ladka": "bm_george"}


def _run(ctx, setting: str, value: str) -> Result:
    s = config.load_settings()
    v = value.lower().strip()
    if setting == "voice_speed":
        cur = float(s.get("voice_speed", 1.05))
        new = round(min(1.5, cur + 0.15) if v in ("faster", "up", "tez") else max(0.75, cur - 0.15) if v in ("slower", "down", "dheere") else 1.05, 2)
        old, upd, msg = cur, {"voice_speed": new}, (f"Voice speed {new}×.", f"Awaaz ki speed {new}×.")
    elif setting == "voice":
        new = _VOICES.get(v, v)
        old, upd, msg = s.get("voice"), {"voice": new}, (f"Voice set to {new}.", f"Awaaz {new} kar di.")
    elif setting == "reply_length":
        new = "short" if v in ("short", "chhota", "chhote", "brief") else "long"
        learning.note_pref("reply_length", new)
        return Result(True, ctx.t(f"I'll keep replies {new}.", "Ab chhote jawab dunga." if new == "short" else "Ab detail mein bataunga."))
    elif setting in ("speak_replies", "wake_word"):
        new = v in ("on", "true", "chalu", "yes")
        old, upd = s.get(setting), {setting: new}
        msg = ({"speak_replies": ("I'll speak replies.", "Ab bol ke jawab dunga."), "wake_word": ("Wake word on.", "Wake word chalu.")}[setting] if new else
               {"speak_replies": ("Text-only replies.", "Ab sirf text mein jawab."), "wake_word": ("Wake word off.", "Wake word band.")}[setting])
    elif setting == "brain":
        new = {"local": "local", "offline": "local", "claude": "claude", "auto": "auto"}.get(v, "auto")
        old, upd, msg = s.get("brain_mode"), {"brain_mode": new}, (f"Brain mode: {new}.", f"Brain mode: {new}.")
        setting = "brain_mode"
    else:
        return Result(False, ctx.t("I can't change that by voice.", "Ye setting voice se nahi badal sakta."))
    config.save_settings(upd)
    key = next(iter(upd))
    return Result(True, ctx.t(*msg), undo={"skill": "setting_restore", "args": {"key": key, "value": str(old)}})


def _restore(ctx, key: str, value: str) -> Result:
    if key not in ("voice_speed", "voice", "speak_replies", "wake_word", "brain_mode"):
        return Result(False, "not allowed")
    v = float(value) if key == "voice_speed" else (value == "True") if key in ("speak_replies", "wake_word") else value
    config.save_settings({key: v})
    return Result(True, ctx.t("Setting restored.", "Setting wapas kar di."))


def _parse(m, ctx):
    g = {k: v for k, v in m.groupdict().items() if v}
    t = m.group(0)
    if "spd" in g:
        return {"setting": "voice_speed", "value": "faster" if any(w in t for w in ("fast", "tez", "jaldi", "speed up", "badhao")) else "slower" if any(w in t for w in ("slow", "dheere", "aaram", "kam")) else "normal"}
    if "vc" in g:
        return {"setting": "voice", "value": g["vc"]}
    if "br" in g:
        return {"setting": "brain", "value": g["br"]}
    if "len" in g:
        return {"setting": "reply_length", "value": "short" if any(w in t for w in ("short", "chhot", "brief", "kam")) else "long"}
    if "spk" in g:
        return {"setting": "speak_replies", "value": "off" if any(w in t for w in ("text only", "sirf text", "mat bolo", "chup", "off", "band")) else "on"}
    if "wk" in g:
        return {"setting": "wake_word", "value": "off" if any(w in t for w in (" off", " band", "disable")) else "on"}
    if "br" in g:
        return {"setting": "brain", "value": g["br"]}
    return None


SKILL = skill(
    "setting_change", "self", "Change Sunday's voice, speaking speed, reply length, spoken replies, wake word, or brain mode.", _run,
    examples=["speak faster", "thoda dheere bolo", "use the american voice", "chhote jawab do", "text only replies", "wake word band karo", "use claude", "offline mode"],
    params={"setting": E("voice_speed", "voice", "reply_length", "speak_replies", "wake_word", "brain"), "value": S}, required=["setting", "value"],
    level="L1", priority=12,
    patterns=[r"(?P<spd>speak|talk|bolo|bol)(?: a bit| thoda)? (?:faster|slower|normally|tez|dheere|jaldi|aaram se)|(?:thoda )?(?:tez|dheere|jaldi|aaram se)(?: jaldi)? (?P<spd2>bolo|bol)",
              r"(?P<spd3>(?:voice|speaking) speed) (?:up|down|badhao|kam karo|normal)",
              r"(?:use|switch to|change to)(?: the)? (?P<vc>male|female|british|american|hindi|george|michael) voice|(?P<vc2>ladki|ladka|female|male) (?:ki|wali) awaaz",
              r"(?P<len>(?:short|shorter|brief|chhote|chhota|long|longer|detailed|lambe) (?:replies|answers|jawab|jawaab|javaab|javab))(?: (?:do|dena|please))?|(?:keep|give) (?:replies|answers) (?P<len2>short|brief|long|detailed)|(?:jawab|jawaab|javaab|replies) (?P<len3>chhote|chhota|short|lambe) (?:rakho|do|karo)",
              r"(?P<spk>text only(?: replies| mode)?|sirf text(?: mein)?(?: jawab do| bolo)?|(?:speak|bolo) (?:replies|jawab)|bol ke jawab do|mat bolo,? sirf likho)",
              r"(?P<wk>wake word) (?:on|off|band|chalu|enable|disable)(?: karo| kardo)?|(?:turn|switch) (?:on|off) (?:the )?(?P<wk2>wake word)",
              r"(?:use|switch to) (?P<br>claude|local|offline|auto)(?: mode| brain)?|(?P<br2>offline|local) mode(?: on| chalu)?"],
    parse=lambda m, c: _parse(_Fix(m), c))


class _Fix:  # merge numbered alternates (spd2 → spd …) so _parse sees one name per setting
    def __init__(self, m):
        self._m = m
        self._g = {}
        for k, v in m.groupdict().items():
            if v:
                self._g[k.rstrip("0123456789")] = v

    def groupdict(self):
        return self._g

    def group(self, i):
        return self._m.group(i)


RESTORE = skill("setting_restore", "self", "Restore a setting (Undo helper).", _restore, params={"key": S, "value": S},
                required=["key", "value"], level="L1", llm=False)
