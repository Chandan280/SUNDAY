from skills._common import E, Result, osa, skill
from skills.media._player import current_player, safari_youtube

JS = {"pause": "document.querySelector('video').pause();'ok'",
      "play": "document.querySelector('video').play();'ok'",
      "playpause": "(v=document.querySelector('video'), v.paused?v.play():v.pause(),'ok')",
      "next": "document.querySelector('.ytp-next-button').click();'ok'",
      "previous": "history.back();'ok'",
      "skip_ad": "(b=document.querySelector('.ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern'), b&&b.click(), 'ok')"}


def _run(ctx, action: str) -> Result:
    last = ctx.recall("song") or {}
    if last.get("player") == "YouTube" and action in JS:
        if safari_youtube(JS[action]):
            return Result(True, ctx.t(f"YouTube: {action.replace('_', ' ')}.", f"YouTube: {action.replace('_', ' ')} kar diya."))
        if action != "skip_ad":
            return Result(False, ctx.t("I can't reach the YouTube tab — enable Safari → Develop → Allow JavaScript from Apple Events.",
                                       "YouTube tab control nahi ho raha — Safari mein 'Allow JavaScript from Apple Events' on karo."))
    if action == "skip_ad":
        return Result(False, ctx.t("No skippable ad found.", "Skip karne layak ad nahi mila."))
    player = current_player() if last.get("player") != "YouTube" else "Music"
    if action == "now_playing":
        try:
            t = osa(f'tell application "{player}" to (name of current track) & " — " & (artist of current track)')
            return Result(True, ctx.t(f"Playing: {t}.", f"Abhi chal raha hai: {t}."))
        except Exception:
            return Result(True, ctx.t("Nothing is playing.", "Abhi kuch nahi chal raha."))
    verb = {"play": "play", "pause": "pause", "playpause": "playpause", "next": "next track",
            "previous": "previous track", "shuffle": "set shuffle enabled to true", "like": "set favorited of current track to true"}[action]
    osa(f'tell application "{player}" to {verb}')
    msg = {"play": ("Playing.", "Chala diya."), "pause": ("Paused.", "Rok diya."), "next": ("Next track.", "Agla gaana."),
           "previous": ("Previous track.", "Pichla gaana."), "playpause": ("Done.", "Ho gaya."),
           "shuffle": ("Shuffle on.", "Shuffle on."), "like": ("Liked.", "Like kar diya.")}[action]
    return Result(True, ctx.t(*msg))


def _parse(m, ctx):
    for k in ("pause", "play", "next", "previous", "now_playing", "skip_ad", "shuffle", "like"):
        if m.groupdict().get(k):
            return {"action": k}
    return None


SKILL = skill(
    "music_control", "media", "Control playback: play, pause, next, previous, now_playing, skip_ad, shuffle, like.", _run,
    examples=["gaana roko", "pause", "agla gaana", "next song", "pichla gaana", "kaunsa gaana chal raha hai", "skip ad", "resume"],
    params={"action": E("play", "pause", "playpause", "next", "previous", "now_playing", "skip_ad", "shuffle", "like")},
    required=["action"], level="L0", priority=16,
    patterns=[r"(?P<pause>pause|stop (?:the )?(?:music|song|gaana)|(?:gaana|music|song|video) (?:roko|rok do|band karo|band kardo|pause karo|pause|stop karo|stop|band))(?: {DO})?",
              r"(?P<play>resume(?: the)?(?: music| song)?|play|continue|(?:gaana|music|song) chalu karo|(?:gaana|music|song|video) (?:wapas )?(?:chalao|chala do|resume karo|play karo|shuru karo))(?: {DO})?",
              r"(?P<next>next(?: song| track| video| gaana)?|skip(?: (?:song|this|it|gaana|this song))?|(?:ye |is )?(?:gaana|song) (?:skip|next) (?:karo|kardo|kar do)|agla(?: gaana| song)?(?: (?:lagao|chalao|laga do|chala do|bajao))?|gaana badlo|song (?:next|badlo|change karo))(?: {DO})?",
              r"(?P<previous>previous(?: song| track)?|pichla(?: gaana| song)?|last song|go back a song)(?: {DO})?",
              r"(?P<now_playing>what(?:s| is) (?:this song|playing)|(?:kaunsa|kaun sa|konsa) (?:gaana|song) (?:chal raha hai|hai ye|hai)|ye (?:kaunsa|kaun sa|konsa) (?:gaana|song) hai|which song is this|song ka naam(?: kya hai)?)",
              r"(?P<skip_ad>skip (?:the )?ad|ad skip karo)",
              r"(?P<shuffle>shuffle(?: on| karo)?)",
              r"(?P<like>like (?:this|this song|it)|(?:ye|is) (?:gaana|song) (?:ko )?like karo)"],
    parse=_parse)
