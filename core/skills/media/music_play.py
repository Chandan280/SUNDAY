from skills._common import S, Result, osa, skill
from skills.media.youtube import _run as yt_run
from sunday import learning

SCRIPT = '''on run argv
tell application "Music"
  set q to item 1 of argv
  set r to (search playlist "Library" for q)
  if (count of r) is 0 then
    try
      play playlist q
      return "playlist:" & q
    end try
    return "none"
  end if
  play item 1 of r
  return (name of item 1 of r) & " — " & (artist of item 1 of r)
end tell
end run'''


def _run(ctx, query: str, app: str = "") -> Result:
    app = app or ("YouTube" if learning.pref("player") == "YouTube" else "Music")
    if app.lower() == "youtube":
        return yt_run(ctx, query)
    try:
        r = osa(SCRIPT, query, timeout=20)
    except Exception:
        r = "none"
    if r == "none":
        res = yt_run(ctx, query)
        res.text = ctx.t("Not in your Music library — ", "Music library mein nahi mila — ") + res.text
        return res
    learning.note_pref("player", "Music")
    ctx.remember("song", {"player": "Music", "query": query})
    return Result(True, ctx.t(f"Playing {r}.", f"{r} chala diya."))


def _parse(m, ctx):
    q = (m.groupdict().get("q") or "").strip()
    bad = {"music", "gaana", "song", "songs", "gaane", "it", "something", "kuch", "kuch bhi", "video", "this", "isko"}
    if not q or q in bad or len(q) < 2:
        return None
    app = "Music" if m.groupdict().get("am") else ""
    return {"query": q, "app": app} if app else {"query": q}


SKILL = skill(
    "music_play", "media", "Play a song, artist, album or playlist (Music library; else YouTube).", _run,
    examples=["play Kesariya", "Arijit Singh chalao", "believer bajao", "play my workout playlist", "music app mein tum hi ho chalao"],
    params={"query": S, "app": {"type": "string", "enum": ["Music", "YouTube", ""]}},
    required=["query"], level="L0", priority=70,
    patterns=[r"(?!.*\b(?:joke|jokes|shayari|kahani|kavita|chutkula|story|poem|kissa|pomodoro|timer|alarm|reminder)\b)(?:music app (?:mein|me|pe|par) |(?P<am>in music app) )?(?:play|bajao|chalao|lagao|sunao) (?P<q>.+?)(?: (?:song|gaana))?(?: (?P<am2>in music app|music app (?:mein|me)))?",
              r"(?!.*\b(?:joke|jokes|shayari|kahani|kavita|chutkula|story|poem|kissa|pomodoro|timer|alarm|reminder)\b)(?P<q>.+?) (?:ka |ke |ki )?(?:song|gaana|gaane|songs)? ?(?:play karo|chalao|bajao|lagao|sunao|chala do|baja do|laga do|suna do)"],
    parse=_parse, summary=lambda a: f"Play {a.get('query')}")
