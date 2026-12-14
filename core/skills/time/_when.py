"""Tiny Hinglish/English time-expression parser: 'in 10 min', '10 min baad', 'kal 5 baje',
'tomorrow at 9:30 am', 'at 6pm', 'shaam 7 baje', 'parso subah 8 baje'. Returns (datetime|None, rest)."""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from skills._common import num

_NUM = r"(\d+(?:\.\d+)?|ek|do|teen|char|chaar|paanch|panch|chhe|saat|aath|nau|das|pandrah|bees|tees|chalis|pachas|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|an?|aadha|half an?)"
REL = re.compile(rf"\b(?:in |after )?{_NUM} ?(sec|secs|seconds?|min|mins|minutes?|minat|ghant[ae]|hours?|hrs?|din|days?)\b(?: (?:baad|mein|me|later|bad|ke baad|from now))?", re.I)
DAY = re.compile(r"\b(aaj|today|kal|tomorrow|parso|parson|day after tomorrow|tonight|aaj raat)\b", re.I)
PART = re.compile(r"\b(subah|morning|dopahar|afternoon|shaam|sham|evening|raat|night)\b(?: (?:ko|mein|me))?", re.I)
WEEKDAYS = {"monday": 0, "mon": 0, "somvar": 0, "somwar": 0, "tuesday": 1, "tue": 1, "mangalvar": 1, "mangalwar": 1,
            "wednesday": 2, "wed": 2, "budhvar": 2, "budhwar": 2, "thursday": 3, "thu": 3, "guruvar": 3, "guruwar": 3,
            "friday": 4, "fri": 4, "shukravar": 4, "shukrawar": 4, "saturday": 5, "sat": 5, "shanivar": 5,
            "shaniwar": 5, "sunday": 6, "ravivar": 6, "raviwar": 6, "itvaar": 6, "itwar": 6}
WDAY = re.compile(r"\b(?:on |this |next |is |agle )?(" + "|".join(sorted(WEEKDAYS, key=len, reverse=True)) + r")\b(?: (?:ko|ke din))?", re.I)
CLOCK = re.compile(r"\b(?:at |@ ?)?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.|p\.m\.|baje|bje|o'?clock)?\b(?: (?:ko|pe|par)\b)?", re.I)


def parse(text: str, now: datetime | None = None) -> tuple[datetime | None, str]:
    now = now or datetime.now()
    t = text
    m = REL.search(t)
    if m:
        raw = m.group(1).lower()
        n = 0.5 if raw.startswith(("aadha", "half")) else num(raw)
        if n:
            u = m.group(2).lower()
            if u.startswith("s"):
                d = timedelta(seconds=n)
            elif u.startswith(("h", "ghant")):
                d = timedelta(hours=n)
            elif u.startswith(("din", "day")):
                d = timedelta(days=n)
            else:
                d = timedelta(minutes=n)
            return now + d, (t[:m.start()] + " " + t[m.end():]).strip()
    day_off, part = None, None
    dm = DAY.search(t)
    if dm:
        w = dm.group(1).lower()
        day_off = {"aaj": 0, "today": 0, "tonight": 0, "aaj raat": 0, "kal": 1, "tomorrow": 1}.get(w, 2)
        if w in ("tonight", "aaj raat"):
            part = "night"
        t = (t[:dm.start()] + " " + t[dm.end():])
    wm_today = False
    if day_off is None:
        wm = WDAY.search(t)
        # "Sunday" is also the assistant's name: only a date when it reads like one ("on sunday", "sunday ko")
        if wm and wm.group(1).lower() == "sunday" and wm.group(0).lower().strip() == "sunday":
            wm = None
        if wm:
            ahead = (WEEKDAYS[wm.group(1).lower()] - now.weekday()) % 7
            day_off = ahead or (7 if re.search(r"\b(?:next|agle)\b", wm.group(0), re.I) else 0)
            wm_today = day_off == 0
            t = t[:wm.start()] + " " + t[wm.end():]
    pm_ = PART.search(t)
    if pm_:
        part = pm_.group(1).lower()
        t = t[:pm_.start()] + " " + t[pm_.end():]
    hour = minute = None
    for cm in CLOCK.finditer(t):
        suffix = (cm.group(3) or "").lower()
        if not suffix and not part and not re.search(r"\bat\b", cm.group(0)):
            continue  # a bare number is not a time
        h = int(cm.group(1))
        if h > 23:
            continue
        hour, minute = h, int(cm.group(2) or 0)
        if suffix.startswith("p") and hour < 12:
            hour += 12
        elif suffix.startswith("a") and hour == 12:
            hour = 0
        elif not suffix.startswith(("a", "p")):
            if part in ("shaam", "sham", "evening", "raat", "night", "dopahar", "afternoon") and hour < 12:
                hour = hour + 12 if not (part in ("raat", "night") and hour >= 10 and hour == 12) else hour
            elif part is None and 1 <= hour <= 7:
                hour += 12  # "5 baje" with no qualifier → evening is the likely meaning
        t = t[:cm.start()] + " " + t[cm.end():]
        break
    if hour is None and day_off is None:
        return None, text.strip()
    if hour is None:
        hour = {"subah": 9, "morning": 9, "dopahar": 13, "afternoon": 14, "shaam": 18, "sham": 18,
                "evening": 18, "raat": 21, "night": 21}.get(part or "", 9)
        minute = 0
    base = now + timedelta(days=day_off or 0)
    when = base.replace(hour=hour, minute=minute or 0, second=0, microsecond=0)
    if day_off is None and when <= now:
        when += timedelta(days=1)
    elif wm_today and when <= now:
        when += timedelta(days=7)  # "monday 9am" said on Monday at noon → next Monday
    return when, re.sub(r"\s+", " ", t).strip()
