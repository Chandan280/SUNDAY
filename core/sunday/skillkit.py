"""Skill registry — the single source of truth (catalog A1).

Each skill module in core/skills/<category>/<name>.py calls `skill(...)` once. From the registry we
generate: the fast-path matcher (A2), the LLM tool list (top-K by relevance), docs/skills.md, and
the dashboard's "What can Sunday do".

Approval levels (A3):
  L0    just do it (safe, reversible)
  L1    do it, show what was done + Undo
  L2    ALWAYS ask Yes/No first
  NEVER refuse politely, explain
"""
from __future__ import annotations

import importlib
import pkgutil
import re
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any, Callable

from . import translit

try:
    from rapidfuzz import fuzz, process
except ImportError:  # pragma: no cover
    fuzz = process = None  # type: ignore

LEVELS = ("L0", "L1", "L2", "NEVER")
_RANK = {lvl: i for i, lvl in enumerate(LEVELS)}


def max_level(a: str, b: str) -> str:
    return a if _RANK[a] >= _RANK[b] else b


@dataclass
class Result:
    ok: bool
    text: str
    data: Any = None
    undo: dict[str, Any] | None = None     # {"skill": name, "args": {...}}
    private: bool = False                   # never forwarded to Telegram (e.g. Wi-Fi password)
    needs_llm: bool = False                 # text is raw material; let the brain phrase the answer
    file: str | None = None                 # a file to deliver (Telegram)
    ask: str | None = None                  # a clarifying question instead of an action


@dataclass
class Skill:
    name: str
    category: str
    description: str
    run: Callable[..., Result]
    examples: list[str] = field(default_factory=list)
    params: dict[str, Any] = field(default_factory=dict)
    required: list[str] = field(default_factory=list)
    level: str = "L0"
    level_fn: Callable[[dict[str, Any]], str] | None = None
    patterns: list[re.Pattern[str]] = field(default_factory=list)
    parse: Callable[[re.Match[str], Any], dict[str, Any] | None] | None = None
    untrusted_output: bool = False
    llm: bool = True
    status: str = "works"                   # works | partial | planned
    note: str = ""
    summary: Callable[[dict[str, Any]], str] | None = None
    priority: int = 50                      # lower = tried earlier in fast path
    module: str = ""

    def effective_level(self, args: dict[str, Any]) -> str:
        lvl = self.level
        if self.level_fn:
            try:
                lvl = max_level(lvl, self.level_fn(args))
            except Exception:
                lvl = max_level(lvl, "L2")
        return lvl

    def schema(self) -> dict[str, Any]:
        return {"type": "function", "function": {
            "name": self.name, "description": self.description[:200],
            "parameters": {"type": "object", "properties": self.params, "required": self.required}}}

    def describe(self, args: dict[str, Any]) -> str:
        if self.summary:
            try:
                return self.summary(args)
            except Exception:
                pass
        if not args:
            return self.description.split(".")[0]
        return f"{self.name}: " + ", ".join(f"{k}={v}" for k, v in args.items())


REGISTRY: dict[str, Skill] = {}

# ---------- pattern macros (Hinglish synonym list, A2) ----------
MACROS = {
    "OPEN": r"(?:open|launch|start|fire up|kholo do|kholo|khol|khol do|kholdo|khol de|chalu karo|chalu kar|chalao|on karo)",
    "QUIT": r"(?:quit|close|band karo|band kardo|band kar do|band kar|band|bandh karo|exit|hatao)",
    "ON": r"(?:on|chalu|enable|start|laga do|lagao|activate|shuru|on karo|on kardo|chalu karo)",
    "OFF": r"(?:off|band|disable|stop|hata do|hatao|deactivate|khatam|band karo|off karo|off kardo|band kardo)",
    "PLAY": r"(?:play|chalao|chala do|bajao|baja do|lagao|laga do|sunao|suna do|play karo|play kardo|start karo)",
    "UP": r"(?:up|badhao|badha do|tez karo|tez|zyada karo|zyada|increase|high|upar|louder|raise)",
    "DOWN": r"(?:down|kam karo|kam kardo|kam|ghatao|dheere karo|dheema karo|decrease|low|lower|neeche)",
    "SHOW": r"(?:show|dikhao|dikha do|batao|bata do|list|tell me|what are|kya hai|kya hain)",
    "DO": r"(?:karo|kardo|kar do|kar|do|dena|please)",
    "IT": r"(?:isko|ise|ye|yeh|this|it|that|usko|use|wo|woh|isse)",
    "NUM": r"(?:\d+(?:\.\d+)?|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|nau|das|pandrah|bees|pachees|tees|chalis|pachas|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|a|an)",
    "MIN": r"(?:sec|secs|second|seconds|min|mins|minute|minutes|minat|minit|ghanta|ghante|hour|hours|hr|hrs)",
}


def compile_pattern(p: str) -> re.Pattern[str]:
    for k, v in MACROS.items():
        p = p.replace("{" + k + "}", v)
    return re.compile(p, re.I)


def skill(name: str, category: str, description: str, run: Callable[..., Result], *,
          examples: list[str] | None = None, params: dict[str, Any] | None = None,
          required: list[str] | None = None, level: str = "L0",
          level_fn: Callable[[dict[str, Any]], str] | None = None,
          patterns: list[str] | None = None,
          parse: Callable[[re.Match[str], Any], dict[str, Any] | None] | None = None,
          untrusted_output: bool = False, llm: bool = True, status: str = "works", note: str = "",
          summary: Callable[[dict[str, Any]], str] | None = None, priority: int = 50) -> Skill:
    assert level in LEVELS, level
    assert status in ("works", "partial", "planned"), status
    s = Skill(name, category, description, run, examples or [], params or {}, required or [],
              level, level_fn, [compile_pattern(p) for p in (patterns or [])], parse,
              untrusted_output, llm, status, note, summary, priority, run.__module__)
    if name in REGISTRY and REGISTRY[name].module != s.module:
        raise ValueError(f"duplicate skill {name}")
    REGISTRY[name] = s
    return s


_loaded = False


def load_all() -> dict[str, Skill]:
    global _loaded
    if _loaded:
        return REGISTRY
    import skills  # core/skills package
    for mod in pkgutil.walk_packages(skills.__path__, "skills."):
        if mod.name.split(".")[-1].startswith("_"):
            continue
        importlib.import_module(mod.name)
    _loaded = True
    _build_vocab()
    return REGISTRY


# ---------- arg validation ----------

def validate_args(s: Skill, args: Any) -> dict[str, Any]:
    if not isinstance(args, dict):
        raise ValueError("args must be an object")
    for r in s.required:
        if args.get(r) in (None, ""):
            raise ValueError(f"missing: {r}")
    clean: dict[str, Any] = {}
    for k, v in args.items():
        spec = s.params.get(k)
        if spec is None or v is None:
            continue
        typ = spec.get("type")
        if typ == "string":
            v = v if isinstance(v, str) else str(v)
            if len(v) > spec.get("maxLength", 4000):
                raise ValueError(f"{k} too long")
            if "enum" in spec and v not in spec["enum"]:
                raise ValueError(f"{k} must be one of {spec['enum']}")
        elif typ in ("integer", "number"):
            try:
                v = int(float(v)) if typ == "integer" else float(v)
            except (TypeError, ValueError):
                raise ValueError(f"{k} must be a number")
            lo, hi = spec.get("minimum"), spec.get("maximum")
            if (lo is not None and v < lo) or (hi is not None and v > hi):
                raise ValueError(f"{k} out of range")
        elif typ == "boolean":
            if isinstance(v, str):
                v = v.lower() in ("true", "1", "yes", "on")
            v = bool(v)
        elif typ == "array":
            if not isinstance(v, list):
                raise ValueError(f"{k} must be a list")
        clean[k] = v
    return clean


# ---------- normalisation ----------
_TYPO = {
    "screenshoot": "screenshot", "scrennshot": "screenshot", "sreenshot": "screenshot",
    "volumn": "volume", "volum": "volume", "valume": "volume", "remainder": "reminder",
    "musik": "music", "gana": "gaana", "gane": "gaane", "khol": "kholo", "bnd": "band",
    "krdo": "kardo", "kuchh": "kuch", "awaz": "awaaz", "aawaz": "awaaz", "lie": "liye", "dhundho": "dhundo", "lelo": "le lo", "kr": "kar", "kro": "karo", "krna": "karna", "plz": "please", "pls": "please",
    "plss": "please", "spotfy": "spotify", "calender": "calendar", "scedule": "schedule",
    "shedule": "schedule", "skedule": "schedule", "yutube": "youtube", "utube": "youtube",
    "youtub": "youtube", "yt": "youtube", "wifi": "wifi", "wi-fi": "wifi", "blutooth": "bluetooth",
    "bluetoth": "bluetooth", "baterry": "battery", "battry": "battery", "batery": "battery",
    "brigtness": "brightness", "brightnes": "brightness", "chalo": "chalao", "chla": "chala",
    "chlao": "chalao", "bajao": "bajao", "kholdo": "khol do", "bandkaro": "band karo",
    "bandkro": "band karo", "kardo": "kardo", "krke": "karke", "mai": "mein",
    "mujhko": "mujhe", "muje": "mujhe", "mje": "mujhe", "h": "hai", "hy": "hai",
    "kya": "kya", "kia": "kya", "q": "kyu", "nhi": "nahi", "nahin": "nahi", "ni": "nahi",
    "tmrw": "tomorrow", "tmr": "tomorrow", "2day": "today", "pls.": "please",
    "whatsap": "whatsapp", "watsapp": "whatsapp", "msg": "message", "mesage": "message",
    "dowloads": "downloads", "downlods": "downloads", "desktp": "desktop", "dekstop": "desktop",
    "tym": "time", "tme": "time", "minut": "minute", "mints": "mins", "sec": "sec",
    "rimainder": "reminder", "remindr": "reminder", "yaad": "yaad", "yad": "yaad",
    "dilao": "dilana", "dila": "dila", "chrom": "chrome", "safri": "safari", "vscode": "vs code",
    "vs-code": "vs code", "lofi": "lofi", "lo-fi": "lofi",
}
_POLITE_TAIL = re.compile(r"(?:\s+(?:please|plz|na|yaar|yar|bhai|jaldi|zara|jara|ji|sir|abhi|now|for me|bro))+$")
_LEAD = re.compile(r"^(?:(?:hey|hi|ok|okay|oye|arre|are|acha|accha|achha|haan|so|and|toh|to)\s+)*"
                   r"(?:sunday[,!. ]*)?(?:(?:can you|could you|will you|would you|please|plz|zara|jara|"
                   r"jaldi|bhai|yaar|i want to|i want you to|i need to|mujhe|mere liye|just|bas|abhi|thodi|thoda(?! (?:aur|tez|zyada|dheere|kam)\b))\s+)*", re.I)

_VOCAB: list[str] = []


def _build_vocab() -> None:
    words: set[str] = set()
    for s in REGISTRY.values():
        for p in s.patterns:
            for w in re.findall(r"[a-z]{4,}", p.pattern.lower()):
                words.add(w)
    for v in MACROS.values():
        words.update(re.findall(r"[a-z]{4,}", v))
    _VOCAB[:] = sorted(words)


_WSPELL = {"volyoom": "volume", "voloom": "volume", "yootyoob": "youtube", "yootyoobe": "youtube", "yutyub": "youtube",
           "braitnes": "brightness", "braightnes": "brightness", "mujik": "music", "myoozik": "music",
           "opan": "open", "ople": "open", "ple": "play", "plee": "play", "lofee": "lofi", "lofy": "lofi", "musica": "music",
           "saafaari": "safari", "safaari": "safari", "seti": "set", "taimar": "timer", "taaimar": "timer",
           "minat": "minute", "minats": "minutes", "veather": "weather", "wedar": "weather", "rimaind": "remind",
           "sam": "some", "end": "and", "yootyoob": "youtube", "spotifai": "spotify", "vhat": "what", "vot": "what"}
_FIXES = [(re.compile(r"\bmausam kaisa (?:aaya|aya|aayaa|raha|rahega|rehne wala) hai\b"), "mausam kaisa hai"),
          (re.compile(r"\bkitna (?:padta|parha|parda|pada)\b"), "kitna padha")]
_KAAM = re.compile(r"\b(volume|awaaz|aawaz|sound|brightness|roshni|light)( thoda| thodi| aur| zara)? kaam\b")


_EN_EE = {"coffee", "committee", "employee", "degree", "agree", "guarantee", "referee", "trainee", "toffee", "jamboree", "settee"}


def _whisper_spelling(w: str) -> str:
    """The Hinglish Whisper model doubles long vowels (thodaa, chalaao, gaanaa). Fold them back to the
    common chat spelling the patterns use. Only for words of 5+ letters, so short words (aao, haan) stay."""
    if w in _WSPELL:
        return _WSPELL[w]
    if len(w) >= 5 and w.isalpha():
        w = re.sub(r"aao$", "ao", w)
        w = re.sub(r"(?<=\w\w)aa$", "a", w)
        if w not in _EN_EE:
            w = re.sub(r"(?<=\w\w)ee$", "i", w)
    return w


def normalize(text: str) -> str:
    t = unicodedata.normalize("NFKC", text).strip()
    if translit.has_devanagari(t):
        t = translit.to_roman(t)
    t = t.lower()
    t = re.sub(r"[“”\"`’‘]", "", t).replace("'", "")
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"[?!.,;:]+$", "", t).strip()
    t = re.sub(r"^[,.!\s]+", "", t)
    t = _LEAD.sub("", t, count=1).strip()
    t = " ".join(_TYPO.get(_whisper_spelling(w), _whisper_spelling(w)) for w in t.split())
    t = _KAAM.sub(r"\1 kam", t)
    for rx, rep in _FIXES:
        t = rx.sub(rep, t)
    t = re.sub(r",\s*", " ", t) if len(t) < 60 else t
    t = _POLITE_TAIL.sub("", t).strip()
    return t


def fuzzy_correct(t: str) -> str:
    """Second-chance: fix typos word-by-word against the pattern vocabulary."""
    if process is None or not _VOCAB:
        return t
    out = []
    for w in t.split():
        if len(w) >= 5 and w not in _VOCAB and w.isalpha():
            hit = process.extractOne(w, _VOCAB, scorer=fuzz.ratio, score_cutoff=84)
            out.append(hit[0] if hit else w)
        else:
            out.append(w)
    return " ".join(out)


# ---------- fast path ----------

@dataclass
class Match:
    skill: Skill
    args: dict[str, Any]
    text: str
    ms: float
    corrected: bool = False


def _sorted_skills() -> list[Skill]:
    return sorted(REGISTRY.values(), key=lambda s: s.priority)


def _try(t: str, ctx: Any) -> tuple[Skill, dict[str, Any]] | None:
    for s in _sorted_skills():
        for p in s.patterns:
            m = p.fullmatch(t)
            if not m:
                continue
            if s.parse:
                try:
                    args = s.parse(m, ctx)
                except Exception:
                    args = None
                if args is None:
                    continue
            else:
                args = {k: v.strip() for k, v in m.groupdict().items() if v}
            return s, args
    return None


def fast_match(text: str, ctx: Any = None) -> Match | None:
    load_all()
    t0 = time.perf_counter()
    t = normalize(text)
    if not t or len(t) > 300:
        return None
    hit = _try(t, ctx)
    corrected = False
    if hit is None:
        t2 = fuzzy_correct(t)
        if t2 != t:
            hit = _try(t2, ctx)
            corrected = True
    if hit is None:
        return None
    return Match(hit[0], hit[1], t, (time.perf_counter() - t0) * 1000, corrected)


# ---------- LLM tool selection ----------

def select_tools(text: str, k: int = 8) -> list[Skill]:
    """Pick the K most relevant skills to offer the LLM (keeps the prompt short = fast)."""
    load_all()
    t = normalize(text)
    cands = [s for s in REGISTRY.values() if s.llm and s.level != "NEVER" and s.status != "planned"]
    if process is None:
        return cands[:k]
    scored = []
    for s in cands:
        hay = " | ".join([s.name.replace("_", " "), s.description] + s.examples[:6]).lower()
        scored.append((fuzz.token_set_ratio(t, hay) + 0.5 * fuzz.partial_ratio(t, s.name.replace("_", " ")), s))
    scored.sort(key=lambda x: -x[0])
    return [s for _, s in scored[:k]]


# A FIXED, ordered tool list for the LLM: identical bytes every call keeps Ollama's prompt cache
# warm (first token ~150 ms instead of ~3 s). Everything else is reached via the fast path.
LLM_TOOLS = ["web_answer", "weather", "reminder_create", "calendar_events", "calendar_create", "timer_set",
             "file_find", "app_open", "music_play", "youtube_play", "read_screen", "remember",
             "volume_set", "volume_change", "music_control", "music_mood"]


# Short descriptions for the LLM tool list: every token here is in the cached prefix, and a cold
# prefill costs ~6 ms/token on the M4, so these stay terse. Full descriptions remain in docs/skills.md.
LLM_DESC = {
    "web_answer": "Web search. ONLY for live/recent info (news, scores, prices) or if he says search.",
    "weather": "Weather today/tomorrow.", "reminder_create": "Apple Reminder. at=YYYY-MM-DDTHH:MM or in_minutes.",
    "calendar_events": "Calendar events. day_offset 0=today 1=tomorrow.", "calendar_create": "Add calendar event. start=YYYY-MM-DDTHH:MM.",
    "timer_set": "Countdown timer.", "file_find": "Find his files by name/type/recency.", "app_open": "Open a Mac app.",
    "music_play": "Play a song/artist/playlist.", "youtube_play": "Play on YouTube.", "read_screen": "Read text on screen.",
    "remember": "Save a fact about him.", "volume_set": "Set volume 0-100.", "volume_change": "Volume up/down by delta.",
    "music_control": "Playback control.", "music_mood": "Play music for a mood (lofi, chill, gym, sad...).",
}
_DROP_PARAMS = {"youtube_play": {"browser"}, "music_play": {"app"}, "file_find": {"days"}}


def _compact_param(p: dict[str, Any]) -> dict[str, Any]:
    out = {"type": p.get("type", "string")}
    if p.get("enum") and len(p["enum"]) <= 10:
        out["enum"] = [e for e in p["enum"] if e != ""]
    return out


_COMMAND_TOOL = {"type": "function", "function": {
    "name": "sunday_action",
    "description": "Do anything else Sunday supports: log expense, spending summary, log habit, streaks, journal, add flashcard, "
                   "quiz, add class, next class, rename/move/zip file, window, voice speed, reply length, bluetooth. "
                   "text = the request as a short English command, e.g. 'spent 75 on coffee', 'flashcard: ram = random access memory'",
    "parameters": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}}


def tool_schemas() -> list[dict[str, Any]]:
    """Compact, deterministic schemas for the LLM (byte-identical every call: cache prefix)."""
    out = [_COMMAND_TOOL]
    for s in llm_tools():
        drop = _DROP_PARAMS.get(s.name, set())
        props = {k: _compact_param(v) for k, v in s.params.items() if k not in drop}
        out.append({"type": "function", "function": {
            "name": s.name, "description": LLM_DESC.get(s.name, s.description[:80]),
            "parameters": {"type": "object", "properties": props, "required": [r for r in s.required if r not in drop]}}})
    return out


def llm_tools() -> list[Skill]:
    load_all()
    return [REGISTRY[n] for n in LLM_TOOLS if n in REGISTRY and REGISTRY[n].status != "planned"]
