"""App-name resolution: aliases + installed apps + fuzzy (rapidfuzz)."""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

from rapidfuzz import fuzz, process

ALIASES = {
    "chrome": "Google Chrome", "google chrome": "Google Chrome", "vs code": "Visual Studio Code",
    "vscode": "Visual Studio Code", "code": "Visual Studio Code", "visual studio": "Visual Studio Code",
    "whatsapp": "WhatsApp", "whats app": "WhatsApp", "settings": "System Settings",
    "system settings": "System Settings", "system preferences": "System Settings",
    "terminal": "Terminal", "music": "Music", "apple music": "Music", "spotify": "Spotify",
    "safari": "Safari", "notes": "Notes", "mail": "Mail", "calendar": "Calendar", "finder": "Finder",
    "telegram": "Telegram", "messages": "Messages", "imessage": "Messages", "facetime": "FaceTime",
    "photos": "Photos", "reminders": "Reminders", "calculator": "Calculator", "calc": "Calculator",
    "xcode": "Xcode", "slack": "Slack", "discord": "Discord", "zoom": "zoom.us", "brave": "Brave Browser",
    "arc": "Arc", "firefox": "Firefox", "word": "Microsoft Word", "excel": "Microsoft Excel",
    "powerpoint": "Microsoft PowerPoint", "ppt": "Microsoft PowerPoint", "teams": "Microsoft Teams",
    "activity monitor": "Activity Monitor", "task manager": "Activity Monitor", "preview": "Preview",
    "app store": "App Store", "maps": "Maps", "find my": "Find My", "podcasts": "Podcasts",
    "instagram": "Instagram", "insta": "Instagram", "notion": "Notion", "obsidian": "Obsidian",
    "utm": "UTM", "virtualbox": "VirtualBox", "claude": "Claude", "chatgpt": "ChatGPT",
    "postman": "Postman", "docker": "Docker", "iterm": "iTerm", "warp": "Warp", "cursor": "Cursor",
    "textedit": "TextEdit", "quicktime": "QuickTime Player", "keynote": "Keynote", "pages": "Pages",
    "numbers": "Numbers", "contacts": "Contacts", "clock": "Clock", "weather": "Weather",
}
_GENERIC = {"app", "application", "the", "my", "wala", "wali"}


@lru_cache(maxsize=1)
def installed() -> tuple[str, ...]:
    names: set[str] = set()
    for d in ("/Applications", "/System/Applications", "/System/Applications/Utilities",
              "/Applications/Utilities", str(Path.home() / "Applications"),
              "/System/Library/CoreServices/Applications"):
        p = Path(d)
        if p.is_dir():
            names.update(x.stem for x in p.glob("*.app"))
    names.add("Finder")
    return tuple(sorted(names))


def resolve(raw: str | None) -> str | None:
    if not raw:
        return None
    r = " ".join(w for w in re.sub(r"[^\w .&+-]", " ", raw.lower()).split() if w not in _GENERIC)
    if not r or len(r) > 40:
        return None
    if r in ALIASES:
        return ALIASES[r]
    apps = installed()
    low = {a.lower(): a for a in apps}
    if r in low:
        return low[r]
    hit = process.extractOne(r, list(low), scorer=fuzz.WRatio, score_cutoff=88)
    if hit and (len(r) >= 4 or hit[1] >= 95):
        return low[hit[0]]
    hit = process.extractOne(r, list(ALIASES), scorer=fuzz.ratio, score_cutoff=85)
    return ALIASES[hit[0]] if hit else None


def running() -> list[str]:
    from skills._common import osa
    out = osa('tell application "System Events" to get name of (processes where background only is false)')
    return [x.strip() for x in out.split(",") if x.strip()]
