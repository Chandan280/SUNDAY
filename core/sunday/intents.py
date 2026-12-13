"""Fast path (A1): local intent matcher for the most common commands, in Hindi / English /
Hinglish. Pure regex + rapidfuzz, no LLM, target <300 ms (typically <5 ms).

match(text) -> Intent | None. Only returns an Intent when confident; otherwise the LLM handles it.
"""
from __future__ import annotations

import re
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

try:
    from rapidfuzz import fuzz, process
except ImportError:  # pragma: no cover
    fuzz = process = None  # type: ignore


@dataclass
class Intent:
    kind: str                       # tool | direct | remember | forget | claude | chain
    tool: str | None = None
    args: dict[str, Any] = field(default_factory=dict)
    reply: str | None = None        # for kind=direct
    confidence: float = 1.0
    name: str = ""                  # which pattern fired (for tests/metrics)


# ---------- normalisation ----------
_TYPO = {
    "screenshoot": "screenshot", "scrennshot": "screenshot", "volumn": "volume", "volum": "volume",
    "remainder": "reminder", "remaind": "remind", "musik": "music", "gana": "gaana", "khol": "kholo",
    "bnd": "band", "krdo": "kardo", "kro": "karo", "krna": "karna", "plz": "please", "pls": "please",
    "spotfy": "spotify", "calender": "calendar", "scedule": "schedule", "shedule": "schedule",
}
_FILLER = re.compile(r"^(?:(?:hey|hi|ok|okay|oye|arre|are)\s+)?(?:sunday[,!. ]*)?(?:please\s+|zara\s+|jara\s+)?", re.I)

_HINDI_NUM = {"ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6,
              "che": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10, "pandrah": 15, "bees": 20,
              "pachees": 25, "tees": 30, "chalis": 40, "pachas": 50, "pachaas": 50, "saath": 60,
              "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
              "nine": 9, "ten": 10, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40,
              "fifty": 50, "sixty": 60, "a": 1, "an": 1}


def normalize(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).strip().lower()
    t = re.sub(r"[“”\"'`’]", "", t)
    t = re.sub(r"[?!.]+$", "", t).strip()
    t = _FILLER.sub("", t, count=1).strip()
    words = [_TYPO.get(w, w) for w in t.split()]
    return " ".join(words)


def _num(s: str) -> int | None:
    s = s.strip()
    if s.isdigit():
        return int(s)
    return _HINDI_NUM.get(s)


# ---------- app names ----------
_APP_ALIASES = {"chrome": "Google Chrome", "vs code": "Visual Studio Code", "vscode": "Visual Studio Code",
                "code": "Visual Studio Code", "whatsapp": "WhatsApp", "settings": "System Settings",
                "system settings": "System Settings", "terminal": "Terminal", "music": "Music",
                "spotify": "Spotify", "safari": "Safari", "notes": "Notes", "mail": "Mail",
                "calendar": "Calendar", "finder": "Finder", "telegram": "Telegram",
                "messages": "Messages", "facetime": "FaceTime", "photos": "Photos",
                "reminders": "Reminders", "calculator": "Calculator", "xcode": "Xcode",
                "slack": "Slack", "discord": "Discord", "zoom": "zoom.us", "brave": "Brave Browser",
                "arc": "Arc", "firefox": "Firefox", "word": "Microsoft Word", "excel": "Microsoft Excel"}


@lru_cache(maxsize=1)
def installed_apps() -> tuple[str, ...]:
    names: set[str] = set()
    for d in ("/Applications", "/System/Applications", "/System/Applications/Utilities",
              str(Path.home() / "Applications")):
        p = Path(d)
        if p.is_dir():
            names.update(x.stem for x in p.glob("*.app"))
    return tuple(sorted(names))


def resolve_app(raw: str) -> str | None:
    raw = raw.strip().strip(".").lower()
    raw = re.sub(r"\b(app|application|the)\b", "", raw).strip()
    if not raw or len(raw) > 40:
        return None
    if raw in _APP_ALIASES:
        return _APP_ALIASES[raw]
    apps = installed_apps()
    for a in apps:
        if a.lower() == raw:
            return a
    if process is not None and apps:
        hit = process.extractOne(raw, apps, scorer=fuzz.WRatio, score_cutoff=86)
        if hit:
            return hit[0]
    return None


# ---------- patterns ----------
_OPEN_V = r"(?:open|launch|start|kholo|khol do|kholdo|chalu karo|chalao|on karo)"
_QUIT_V = r"(?:quit|close|band karo|band kardo|bandh karo|band kar do|kill|exit)"
_ON = r"(?:on|chalu|enable|start|laga do|lagao|activate|shuru)"
_OFF = r"(?:off|band|disable|stop|hata do|hatao|deactivate|khatam)"

R: list[tuple[str, re.Pattern[str]]] = []


def _p(name: str, pat: str) -> None:
    R.append((name, re.compile(pat, re.I)))


_p("meeting_on", rf"^(?:meeting mode|meeting mod)\s*{_ON}?$|^{_ON} meeting mode$|^meeting (?:mein|me) hoon$")
_p("meeting_off", rf"^(?:meeting mode)\s*{_OFF}$|^{_OFF} meeting mode$|^meeting (?:khatam|over|done)$")
_p("ask_claude", r"^(?:claude se (?:poocho|pucho|puchho|puch)|ask claude)[:,]?\s*(?P<q>.+)$|^(?P<q2>.+?)[,]?\s*(?:claude se (?:poocho|pucho|puchho|puch)|ask claude)$")
_p("remember", r"^(?:remember(?: that)?|yaad rakh(?:na|o)?(?: ki)?|note kar(?:o|lo)? ki)\s*[:,-]?\s*(?P<f>.+)$")
_p("forget", r"^(?:forget|bhool jao|bhul jao|bhool ja)\s*(?:that|ki|about)?\s*[:,-]?\s*(?P<f>.+)$")
_p("open_app", rf"^{_OPEN_V}\s+(?P<app>.+?)(?:\s+app)?$|^(?P<app2>.+?)\s+(?:app\s+)?(?:kholo|khol do|kholdo|open karo|chalu karo|chalao|open)$")
_p("quit_app", rf"^{_QUIT_V}\s+(?P<app>.+?)(?:\s+app)?$|^(?P<app2>.+?)\s+(?:app\s+)?(?:band karo|band kardo|band kar do|bandh karo|quit karo|close karo|quit|close)$")
_p("volume_set", r"^(?:set\s+)?(?:volume|awaaz|awaz|aawaz)\s*(?:to|ko|pe|par|at)?\s*(?P<n>\d{1,3})\s*(?:%|percent|pe|par)?\s*(?:karo|kardo|kar do|set karo)?$")
_p("volume_up", r"^(?:volume|awaaz|awaz|aawaz|sound)\s+(?:up|badhao|badha do|tez karo|zyada karo|increase)$|^(?:louder|turn (?:it|the volume) up|increase (?:the )?volume)$")
_p("volume_down", r"^(?:volume|awaaz|awaz|aawaz|sound)\s+(?:down|kam karo|kam kardo|dheere karo|ghatao|decrease|lower)$|^(?:quieter|turn (?:it|the volume) down|lower (?:the )?volume|decrease (?:the )?volume)$")
_p("mute", r"^(?:mute|chup|chup ho jao|awaaz band karo|sound off)$")
_p("unmute", r"^(?:unmute|awaaz chalu karo|sound on)$")
_p("bright_up", r"^(?:brightness|roshni|screen brightness)\s+(?:up|badhao|increase|zyada karo|tez karo)$|^(?:brighter|increase brightness)$")
_p("bright_down", r"^(?:brightness|roshni|screen brightness)\s+(?:down|kam karo|ghatao|decrease|lower)$|^(?:dimmer|decrease brightness|lower brightness)$")
_p("dnd_on", rf"^(?:dnd|do not disturb|focus(?: mode)?)\s*{_ON}?$|^{_ON}\s+(?:dnd|do not disturb|focus)$|^(?:disturb mat karna)$")
_p("dnd_off", rf"^(?:dnd|do not disturb|focus(?: mode)?)\s*{_OFF}$|^{_OFF}\s+(?:dnd|do not disturb|focus)$")
_p("music_play", r"^(?:play(?: music| song| some music)?|resume(?: music)?|gaana (?:chalao|bajao|play karo|laga do)|music (?:chalao|bajao|play|play karo|laga do|on))$")
_p("music_pause", r"^(?:pause(?: music| song)?|stop (?:the )?music|gaana (?:band karo|roko|rok do|pause karo)|music (?:band karo|roko|pause|off|stop))$")
_p("music_next", r"^(?:next(?: song| track)?|skip(?: song| this)?|agla gaana|agla song|next gaana|gaana badlo|song (?:next|badlo|change karo))$")
_p("music_prev", r"^(?:previous(?: song| track)?|pichla gaana|pichla song|last song|go back a song)$")
_p("now_playing", r"^(?:what(?:s| is) playing|kaunsa gaana (?:chal raha hai|hai)|ye kaunsa gaana hai|which song is this)$")
_p("timer", r"^(?:set (?:a )?)?(?:timer (?:for|of)?\s*)?(?P<n>\d+|[a-z]+)\s*(?P<u>sec|second|seconds|secs|min|mins|minute|minutes|minat|ghanta|ghante|hour|hours|hr)s?\s*(?:ka|ki)?\s*(?:timer)?\s*(?:laga do|lagao|set karo|set kardo|start karo|chalu karo)?$")
_p("timer_half", r"^(?:aadha ghanta|half an hour|half hour)\s*(?:ka)?\s*timer\s*(?:laga do|lagao|set karo)?$")
_p("remind", r"^(?:remind me|mujhe yaad dila(?:na|o|dena)?|yaad dila(?:na|o|dena)?)\s+(?:in\s+)?(?P<n>\d+|[a-z]+)\s*(?P<u>min|mins|minute|minutes|minat|ghante|ghanta|hour|hours|hr)s?\s*(?:mein|me|baad|later)?\s*(?:to|ki|ke|that|about)?\s*(?P<t>.+)$")
_p("remind2", r"^(?P<n>\d+|[a-z]+)\s*(?P<u>min|mins|minute|minutes|minat|ghante|ghanta|hour|hours)\s*(?:mein|me|baad)\s+(?:mujhe\s+)?(?P<t>.+?)\s+(?:yaad dila(?:na|o|dena)|remind karna|remind karo)$")
_p("screenshot", r"^(?:take (?:a )?screenshot|screenshot(?: lo| le lo| khicho| khich lo| le| karo| please| now)?|capture (?:the )?screen)$")
_p("read_screen", r"^(?:read (?:my |the )?screen|screen (?:padho|padh ke batao|read karo)|what(?:s| is) on (?:my |the )?screen|screen pe kya (?:hai|likha hai))$")
_p("sched_today", r"^(?:aaj ka (?:schedule|plan|calendar)|today(?:s|'s)? (?:schedule|calendar|plan|meetings)|what(?:s| is) on (?:my )?(?:calendar|schedule)(?: today)?|aaj kya (?:hai|plan hai)|my schedule)$")
_p("sched_tomorrow", r"^(?:kal ka (?:schedule|plan|calendar)|tomorrow(?:s|'s)? (?:schedule|calendar|plan|meetings)|what(?:s| is) on (?:my )?(?:calendar|schedule) tomorrow|kal kya (?:hai|plan hai)|kal (?:kya kya hai|ki meetings))$")
_p("reminders_list", r"^(?:my reminders|show (?:my )?reminders|list reminders|reminders (?:dikhao|batao)|mere reminders)$")
_p("battery", r"^(?:battery(?: kitni hai| status| level| kitna hai| percentage)?|how much battery|kitni battery hai)$")
_p("time", r"^(?:what(?:s| is) the time|time kya hai|kitne baje hain|kitna baja hai|time batao|samay kya hai|time)$")
_p("date", r"^(?:what(?:s| is) (?:the )?date(?: today)?|aaj (?:ki )?(?:date|tareekh|tarikh) kya hai|date batao|aaj kaunsa din hai|what day is it)$")
_p("clipboard", r"^(?:clipboard (?:mein|me|pe) kya hai|what(?:s| is) (?:in|on) (?:my |the )?clipboard|read (?:my )?clipboard)$")
_p("search", r"^(?:search(?: the web)?(?: for)?|google|look up|web search)\s+(?P<q>.+)$|^(?P<q2>.+?)\s+(?:search karo|google karo|dhundho internet pe)$")
_p("shortcut", r"^(?:run|chalao)\s+(?:the\s+)?shortcut\s+(?P<n>.+)$|^(?P<n2>.+?)\s+shortcut\s+(?:chalao|run karo)$")
_p("shortcuts_list", r"^(?:list (?:my )?shortcuts|my shortcuts|shortcuts dikhao)$")
_p("find_file", r"^(?:find (?:the )?file|find|dhundho|locate)\s+(?P<q>.+?)(?:\s+file)?$|^(?P<q2>.+?)\s+(?:file|document)\s+(?:dhundho|dhoondho|find karo)$")
_p("note", r"^(?:note|make a note|note banao|note likho|likh lo)\s*[:,-]\s*(?P<t>.+)$")
_p("sleep_display", r"^(?:sleep (?:the )?(?:display|screen)|screen (?:band karo|off karo|sula do)|display off)$")
_p("greet", r"^(?:hi|hello|hey|namaste|namaskar|yo|sup|kaise ho|kya haal hai|how are you|good morning|good night|gm|gn)$")
_p("thanks", r"^(?:thanks|thank you|thank u|shukriya|dhanyavaad|dhanyawad|thx|ty)(?: sunday)?$")
_p("pause_sunday", r"^(?:pause|chup raho|silent raho)\s+(?:for\s+)?(?:an?|ek|1)\s+(?:hour|ghanta|ghante)$|^(?:ek ghante ke liye chup raho)$")


def _units_to_seconds(n: int, u: str) -> int:
    u = u.lower()
    if u.startswith(("sec",)):
        return n
    if u.startswith(("hour", "hr", "ghant")):
        return n * 3600
    return n * 60


def _grp(m: re.Match[str], *names: str) -> str | None:
    for n in names:
        try:
            v = m.group(n)
        except IndexError:
            v = None
        if v:
            return v.strip()
    return None


def match(text: str, lang: str = "english") -> Intent | None:
    t = normalize(text)
    if not t or len(t) > 200:
        return None
    hindi = lang != "english"
    for name, rx in R:
        m = rx.match(t)
        if not m:
            continue
        it = _build(name, m, t, hindi)
        if it is not None:
            it.name = name
            return it
    return None


def _build(name: str, m: re.Match[str], t: str, hindi: bool) -> Intent | None:
    if name == "meeting_on":
        return Intent("tool", "set_meeting_mode", {"on": True})
    if name == "meeting_off":
        return Intent("tool", "set_meeting_mode", {"on": False})
    if name == "ask_claude":
        q = _grp(m, "q", "q2")
        return Intent("claude", args={"question": q}) if q else None
    if name == "remember":
        return Intent("remember", args={"fact": _grp(m, "f")})
    if name == "forget":
        return Intent("forget", args={"fact": _grp(m, "f")})
    if name in ("open_app", "quit_app"):
        raw = _grp(m, "app", "app2") or ""
        if raw in ("meeting mode", "dnd", "focus", "do not disturb", "music", "gaana", "screen"):
            return None
        app = resolve_app(raw)
        if not app:
            return None  # not confident → LLM
        return Intent("tool", name, {"name": app})
    if name == "volume_set":
        return Intent("tool", "set_volume", {"level": min(100, int(m.group("n")))})
    if name == "volume_up":
        return Intent("tool", "change_volume", {"delta": 15})
    if name == "volume_down":
        return Intent("tool", "change_volume", {"delta": -15})
    if name == "mute":
        return Intent("tool", "mute", {"on": True})
    if name == "unmute":
        return Intent("tool", "mute", {"on": False})
    if name == "bright_up":
        return Intent("tool", "brightness", {"direction": "up", "steps": 3})
    if name == "bright_down":
        return Intent("tool", "brightness", {"direction": "down", "steps": 3})
    if name == "dnd_on":
        return Intent("tool", "do_not_disturb", {"on": True})
    if name == "dnd_off":
        return Intent("tool", "do_not_disturb", {"on": False})
    if name == "music_play":
        return Intent("tool", "music", {"action": "play"})
    if name == "music_pause":
        return Intent("tool", "music", {"action": "pause"})
    if name == "music_next":
        return Intent("tool", "music", {"action": "next"})
    if name == "music_prev":
        return Intent("tool", "music", {"action": "previous"})
    if name == "now_playing":
        return Intent("tool", "music", {"action": "now_playing"})
    if name == "timer":
        n = _num(m.group("n"))
        if not n:
            return None
        if "timer" not in t and not re.search(r"(laga|set|start)", t):
            return None  # "5 minutes" alone is not a timer
        return Intent("tool", "set_timer", {"seconds": _units_to_seconds(n, m.group("u")), "label": "Timer"})
    if name == "timer_half":
        return Intent("tool", "set_timer", {"seconds": 1800, "label": "Timer"})
    if name in ("remind", "remind2"):
        n = _num(m.group("n"))
        if not n:
            return None
        mins = _units_to_seconds(n, m.group("u")) // 60
        return Intent("tool", "create_reminder", {"text": m.group("t").strip(), "in_minutes": mins})
    if name == "screenshot":
        return Intent("tool", "screenshot", {})
    if name == "read_screen":
        return Intent("tool", "read_screen", {})
    if name == "sched_today":
        return Intent("tool", "calendar_events", {"day_offset": 0, "days": 1})
    if name == "sched_tomorrow":
        return Intent("tool", "calendar_events", {"day_offset": 1, "days": 1})
    if name == "reminders_list":
        return Intent("tool", "reminders_list", {})
    if name == "battery":
        return Intent("tool", "battery_status", {})
    if name == "time":
        now = datetime.now()
        return Intent("direct", reply=(f"{now:%I:%M %p} ho rahe hain, Chandan." if hindi
                                       else f"It's {now:%I:%M %p}, Chandan."))
    if name == "date":
        now = datetime.now()
        return Intent("direct", reply=(f"Aaj {now:%A, %d %B %Y} hai." if hindi
                                       else f"Today is {now:%A, %d %B %Y}."))
    if name == "clipboard":
        return Intent("tool", "clipboard_get", {})
    if name == "search":
        q = _grp(m, "q", "q2")
        return Intent("tool", "web_search", {"query": q}) if q else None
    if name == "shortcut":
        n = _grp(m, "n", "n2")
        return Intent("tool", "run_shortcut", {"name": n}) if n else None
    if name == "shortcuts_list":
        return Intent("tool", "list_shortcuts", {})
    if name == "find_file":
        q = _grp(m, "q", "q2")
        return Intent("tool", "find_files", {"query": q}) if q and len(q) < 60 else None
    if name == "note":
        body = m.group("t").strip()
        return Intent("tool", "create_note", {"title": body[:60], "body": body})
    if name == "sleep_display":
        return Intent("tool", "sleep_display", {})
    if name == "greet":
        h = datetime.now().hour
        if hindi:
            return Intent("direct", reply="Main badhiya, Chandan. Bolo, kya karna hai?")
        part = "morning" if h < 12 else "afternoon" if h < 17 else "evening"
        return Intent("direct", reply=f"Good {part}, Chandan. What do you need?")
    if name == "thanks":
        return Intent("direct", reply="Anytime, Chandan." if not hindi else "Koi baat nahi, Chandan.")
    if name == "pause_sunday":
        return Intent("tool", "pause_sunday", {"minutes": 60})
    return None


def timed_match(text: str, lang: str = "english") -> tuple[Intent | None, float]:
    t0 = time.perf_counter()
    it = match(text, lang)
    return it, (time.perf_counter() - t0) * 1000
