import json
import shutil
import urllib.parse

from skills._common import S, Result, run, skill
from sunday import learning


def top_result(query: str) -> tuple[str | None, str | None]:
    ytdlp = shutil.which("yt-dlp") or "/opt/homebrew/bin/yt-dlp"
    try:
        p = run([ytdlp, "--no-warnings", "--flat-playlist", "-j", f"ytsearch1:{query}"], timeout=12)
        d = json.loads(p.stdout.splitlines()[0])
        return d.get("id"), d.get("title")
    except Exception:
        return None, None


def _run(ctx, query: str, browser: str = "") -> Result:
    vid, title = top_result(query)
    url = (f"https://www.youtube.com/watch?v={vid}" if vid
           else "https://www.youtube.com/results?search_query=" + urllib.parse.quote(query))
    app = browser or learning.pref("browser", "Safari") or "Safari"
    run(["/usr/bin/open", "-a", app, url])
    learning.note_pref("player", "YouTube")
    ctx.remember("song", {"player": "YouTube", "query": query})
    shown = title or query
    return Result(True, ctx.t(f"Playing “{shown}” on YouTube.", f"YouTube pe “{shown}” chala diya."), data={"url": url})


def _parse(m, ctx):
    q = (m.groupdict().get("q") or "").strip()
    q = q.removesuffix(" song").removesuffix(" gaana").removesuffix(" video").strip()
    return {"query": q} if q and len(q) > 1 else None


SKILL = skill(
    "youtube_play", "media", "Play a song/video on YouTube (top result) in the browser.", _run,
    examples=["YouTube kholo aur Kesariya chalao", "play lofi on youtube", "youtube pe arijit ke gaane lagao",
              "youtube par believer chalao", "यूट्यूब पर केसरिया चलाओ"],
    params={"query": S, "browser": S}, required=["query"], level="L0", priority=15,
    note="Top result via yt-dlp; falls back to the YouTube search page.",
    patterns=[r"(?:youtube|yt) (?:kholo|khol|open karo|open)(?: aur| and)? (?P<q>.+?) (?:{PLAY})",
              r"(?:youtube|yt) (?:pe|par|mein|me|on) (?P<q>.+?)(?: {PLAY}| dikhao| search karo)?",
              r"(?:play|chalao|lagao|bajao) (?P<q>.+?) (?:on|pe|par) (?:youtube|yt)", r"(?:youtube|yt) (?P<q>(?!kholo|khol|open)[a-z0-9].+)",
              r"(?P<q>.+?) (?:on|pe|par) (?:youtube|yt) (?:{PLAY}|dikhao)"],
    parse=_parse, summary=lambda a: f"YouTube: {a.get('query')}")
