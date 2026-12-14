import httpx

from skills._common import Result, S, skill
from sunday import config

CODES = {0: ("clear", "saaf aasmaan"), 1: ("mostly clear", "zyada tar saaf"), 2: ("partly cloudy", "thode baadal"),
         3: ("cloudy", "baadal"), 45: ("foggy", "kohra"), 48: ("foggy", "kohra"), 51: ("drizzle", "boonda-baandi"),
         53: ("drizzle", "boonda-baandi"), 55: ("drizzle", "boonda-baandi"), 61: ("light rain", "halki baarish"),
         63: ("rain", "baarish"), 65: ("heavy rain", "tez baarish"), 71: ("snow", "barf"), 80: ("showers", "bauchhaar"),
         81: ("showers", "bauchhaar"), 82: ("heavy showers", "tez bauchhaar"), 95: ("thunderstorm", "toofan"), 96: ("thunderstorm", "toofan")}


def fetch(day: int = 0) -> dict:
    loc = config.load_settings()["location"]
    r = httpx.get("https://api.open-meteo.com/v1/forecast", timeout=6, params={
        "latitude": loc["lat"], "longitude": loc["lon"], "current": "temperature_2m,weather_code,apparent_temperature",
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
        "timezone": "auto", "forecast_days": 3})
    r.raise_for_status()
    d = r.json()
    dd = d["daily"]
    return {"city": loc["name"], "now": d["current"]["temperature_2m"], "feels": d["current"]["apparent_temperature"],
            "code_now": d["current"]["weather_code"], "max": dd["temperature_2m_max"][day], "min": dd["temperature_2m_min"][day],
            "rain": dd["precipitation_probability_max"][day], "code": dd["weather_code"][day]}


def _run(ctx, day: str = "today", umbrella: bool = False) -> Result:
    i = 1 if day == "tomorrow" else 0
    w = fetch(i)
    en, hi = CODES.get(w["code"], ("mixed", "mixed"))
    if umbrella:
        need = w["rain"] >= 40
        return Result(True, ctx.t(f"{'Yes, take one' if need else 'No need'} — {w['rain']}% chance of rain in {w['city']}.",
                                  f"{'Haan, le lo' if need else 'Zaroorat nahi'} — {w['city']} mein baarish ka {w['rain']}% chance hai."), data=w)
    if i == 0:
        return Result(True, ctx.t(f"{w['city']}: {round(w['now'])}°C now, {en}. High {round(w['max'])}°, low {round(w['min'])}°, rain {w['rain']}%.",
                                  f"{w['city']} mein abhi {round(w['now'])}°C, {hi}. Max {round(w['max'])}°, min {round(w['min'])}°, baarish {w['rain']}%."), data=w)
    return Result(True, ctx.t(f"Tomorrow in {w['city']}: {en}, {round(w['min'])}–{round(w['max'])}°C, rain {w['rain']}%.",
                              f"Kal {w['city']} mein {hi}, {round(w['min'])}–{round(w['max'])}°C, baarish {w['rain']}%."), data=w)


def _parse(m, ctx):
    t = m.group(0)
    return {"day": "tomorrow" if ("kal" in t or "tomorrow" in t) else "today",
            "umbrella": any(w in t for w in ("umbrella", "chhata", "chata", "chhatri", "rain", "baarish"))}


SKILL = skill(
    "weather", "web", "Weather now / today / tomorrow, and whether to take an umbrella (Open-Meteo, free).", _run,
    examples=["mausam kaisa hai", "weather today", "kal baarish hogi kya", "umbrella chahiye?", "how hot is it", "मौसम कैसा है"],
    params={"day": {"type": "string", "enum": ["today", "tomorrow"]}, "umbrella": {"type": "boolean"}}, level="L0", priority=17,
    patterns=[r"(?:(?:aaj|kal|today|tomorrow)(?:'?s| ka| ki)? )?(?:weather|mausam|temperature|temp)(?: (?:kaisa|kaisi|kya) (?:hai|hoga|rahega)| batao| bata do)?(?: (?:today|tomorrow|aaj|kal|outside|now|bahar))?",
              r"(?:how(?:s| is) the weather|what(?:s| is) the weather(?: like)?)(?: (?:today|tomorrow|outside))?",
              r"(?:(?:aaj|kal|today|tomorrow) )?(?:baarish|barish|rain) (?:hogi|hai|aayegi|will it)(?: kya)?(?: (?:aaj|kal|today|tomorrow))?",
              r"(?:will it rain|is it going to rain)(?: (?:today|tomorrow))?",
              r"(?:do i need (?:an |a )?umbrella|umbrella (?:chahiye|lu|le jaun)(?: kya)?|chhat(?:a|ri) (?:chahiye|le jaun|lena hai)(?: kya)?)(?: (?:today|tomorrow|aaj|kal))?",
              r"(?:how (?:hot|cold) is it|kitni (?:garmi|thand) hai)(?: (?:today|outside|bahar))?"],
    parse=_parse)
