from skills._common import S, Result, skill
from skills.media.youtube import _run as yt_run

MOODS = {
    "lofi": "lofi hip hop study beats", "study": "lofi study music", "chill": "chill hindi songs playlist",
    "sad": "sad hindi songs playlist", "romantic": "romantic hindi songs playlist", "gym": "gym workout motivation songs",
    "workout": "gym workout motivation songs", "party": "bollywood party songs", "bhakti": "bhakti songs",
    "devotional": "bhakti songs", "focus": "deep focus music", "sleep": "sleep music", "arijit": "arijit singh songs",
    "old": "old hindi songs 90s", "punjabi": "punjabi hits", "english": "top english songs",
}


def _run(ctx, mood: str) -> Result:
    q = MOODS.get(mood.lower(), f"{mood} songs")
    return yt_run(ctx, q)


def _parse(m, ctx):
    t = m.group(0)
    for k in MOODS:
        if k in t:
            return {"mood": k}
    return None


SKILL = skill(
    "music_mood", "media", "Play music for a mood: lofi, chill, sad, romantic, gym, party, bhakti, focus, sleep, arijit, punjabi.", _run,
    examples=["kuch chill gaane chalao", "lofi for study", "Arijit ke gaane lagao", "gym playlist", "bhakti songs bajao"],
    params={"mood": S}, required=["mood"], level="L0", priority=14,
    patterns=[r"(?:kuch |some )?(?:lofi|lo fi|chill|sad|romantic|gym|workout|party|bhakti|devotional|focus|sleep|arijit|old|punjabi|english)(?: singh)?(?: ke| ka| ki| wale| wala)? (?:gaane|gaana|songs|song|music|playlist|beats)(?: for study| for studying)?(?: (?:{PLAY}))?",
              r"(?:play|chalao|lagao|bajao) (?:some |kuch )?(?:lofi|chill|sad|romantic|gym|workout|party|bhakti|devotional|focus|sleep|arijit|punjabi)(?: singh)?(?: ke| wale)?(?: (?:gaane|songs|music|playlist))?",
              r"(?:kuch |some )?(?:lofi|lo fi|chill|sad|romantic|party|punjabi|bhakti)(?: music| beats)?(?: for (?:study|studying|focus))?(?: {PLAY})?"],
    parse=_parse)
