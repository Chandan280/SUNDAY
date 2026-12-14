"""Voice benchmark.

STT: synthesise test utterances with macOS Indian voices (Rishi/Aman en_IN for English + Roman
Hinglish, Lekha hi_IN for Devanagari Hindi), transcribe with each Whisper model, and score
(a) WER vs the reference and (b) the practical metric: does the transcript route to the right skill?
TTS: synthesise English / Hinglish / Hindi lines with each Kokoro male voice, measure latency, then
round-trip intelligibility (Whisper transcript similarity to the input text).

Limitation: synthetic speech, not real recordings of Chandan. Re-run with real clips in
core/scripts/voice_samples/*.wav + .txt when available.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from rapidfuzz import fuzz

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sunday import ears, voice  # noqa: E402
from sunday.skillkit import fast_match  # noqa: E402
from sunday.context import Ctx  # noqa: E402
from sunday.guard import Turn  # noqa: E402

STT_MODELS = sys.argv[1].split(",") if len(sys.argv) > 1 else [
    "mlx-community/whisper-large-v3-turbo", "mayank-dubey-ai/whisper-large-v3-turbo-hinglish-mlx"]

UTTS = [  # (say-voice, text spoken, expected skill or None)
    ("Rishi", "Open Safari", "app_open"),
    ("Rishi", "Set a timer for five minutes", "timer_set"),
    ("Rishi", "What's the weather like today", "weather"),
    ("Rishi", "Remind me in ten minutes to call mom", "reminder_create"),
    ("Aman", "Play believer on YouTube", "youtube_play"),
    ("Rishi", "VS Code kholo", "app_open"),
    ("Rishi", "Volume thoda kam karo", "volume_change"),
    ("Rishi", "Kal ka schedule batao", "calendar_events"),
    ("Aman", "Paanch minute ka timer lagao", "timer_set"),
    ("Rishi", "Agla gaana chalao", "music_control"),
    ("Aman", "Mausam kaisa hai aaj", "weather"),
    ("Rishi", "Screen pe kya hai", "read_screen"),
    ("Aman", "Arijit ke gaane lagao", "music_mood"),
    ("Lekha", "सफारी खोलो", "app_open"),
    ("Lekha", "पांच मिनट का टाइमर लगाओ", "timer_set"),
    ("Lekha", "आज मौसम कैसा है", "weather"),
    ("Lekha", "कल का शेड्यूल बताओ", "calendar_events"),
    ("Lekha", "अगला गाना चलाओ", "music_control"),
]

TTS_LINES = [
    ("english", "Done, Chandan. Your timer is set for five minutes."),
    ("english", "It's sixteen degrees in Dehradun with a light breeze."),
    ("hinglish", "Theek hai Chandan, Safari khol diya."),
    ("hinglish", "Kal subah nau baje aapki OOAD class hai."),
    ("hindi", "ठीक है चंदन, टाइमर लगा दिया है।"),
    ("hindi", "आज देहरादून में मौसम साफ़ रहेगा।"),
]
TTS_VOICES = ["hm_omega", "hm_psi", "am_michael", "am_fenrir", "bm_george"]


def norm(s: str) -> str:
    s = s.lower()
    s = re.sub(r"[^\w\sऀ-ॿ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def wer(ref: str, hyp: str) -> float:
    r, h = norm(ref).split(), norm(hyp).split()
    d = np.zeros((len(r) + 1, len(h) + 1), dtype=int)
    d[:, 0] = range(len(r) + 1)
    d[0, :] = range(len(h) + 1)
    for i in range(1, len(r) + 1):
        for j in range(1, len(h) + 1):
            d[i, j] = min(d[i - 1, j] + 1, d[i, j - 1] + 1, d[i - 1, j - 1] + (r[i - 1] != h[j - 1]))
    return d[len(r), len(h)] / max(1, len(r))


def say_audio(v: str, text: str) -> np.ndarray:
    with tempfile.TemporaryDirectory() as td:
        p = Path(td) / "a.aiff"
        subprocess.run(["/usr/bin/say", "-v", v, "-o", str(p), text], check=True)
        return ears.decode_file(p)


def bench_stt() -> dict:
    import mlx_whisper
    audios = [(v, t, exp, say_audio(v, t)) for v, t, exp in UTTS]
    out = {}
    for m in STT_MODELS:
        mlx_whisper.transcribe(np.zeros(8000, dtype=np.float32), path_or_hf_repo=m)  # load
        rows = []
        for v, t, exp, a in audios:
            t0 = time.perf_counter()
            r = mlx_whisper.transcribe(a, path_or_hf_repo=m, temperature=0.0, condition_on_previous_text=False,
                                       initial_prompt="Chandan talking to Sunday in Hindi, English or Hinglish.")
            ms = int((time.perf_counter() - t0) * 1000)
            hyp = (r.get("text") or "").strip()
            hit = fast_match(hyp, Ctx(Turn()))
            rows.append({"voice": v, "ref": t, "hyp": hyp, "wer": round(wer(t, hyp), 2), "ms": ms,
                         "routed": hit.skill.name if hit else None, "route_ok": (hit.skill.name if hit else None) == exp})
        out[m] = {"route_acc": f"{sum(r['route_ok'] for r in rows)}/{len(rows)}",
                  "wer_roman": round(float(np.mean([r["wer"] for r in rows if r["voice"] != "Lekha"])), 3),
                  "ms_median": int(np.median([r["ms"] for r in rows])), "rows": rows}
        print("STT", m, {k: v for k, v in out[m].items() if k != "rows"}, flush=True)
    return out


def bench_tts(judge_model: str) -> dict:
    import mlx_whisper
    out = {}
    voice.synth("warm up", "am_michael")
    for v in TTS_VOICES:
        rows = []
        for lang, line in TTS_LINES:
            t0 = time.perf_counter()
            a = voice.synth(line, v, 1.0)
            ms = int((time.perf_counter() - t0) * 1000)
            dur = len(a) / voice.SR
            a16 = np.interp(np.linspace(0, len(a), int(len(a) * 16000 / voice.SR), endpoint=False), np.arange(len(a)), a).astype(np.float32)
            hyp = (mlx_whisper.transcribe(a16, path_or_hf_repo=judge_model, temperature=0.0).get("text") or "").strip()
            sim = fuzz.ratio(norm(line), norm(hyp))
            rows.append({"lang": lang, "text": line, "hyp": hyp, "sim": sim, "synth_ms": ms, "rtf": round(ms / 1000 / dur, 2)})
        by = {l: round(float(np.mean([r["sim"] for r in rows if r["lang"] == l])), 1) for l in ("english", "hinglish", "hindi")}
        out[v] = {"intelligibility": by, "synth_ms_median": int(np.median([r["synth_ms"] for r in rows])),
                  "rtf_median": float(np.median([r["rtf"] for r in rows])), "rows": rows}
        print("TTS", v, {k: x for k, x in out[v].items() if k != "rows"}, flush=True)
    return out


def main() -> None:
    res = {"stt": bench_stt()}
    res["tts"] = bench_tts("mlx-community/whisper-large-v3-turbo")
    p = Path(__file__).resolve().parents[2] / "docs" / "bench_voice.json"
    p.write_text(json.dumps(res, indent=1, ensure_ascii=False))
    print("wrote", p)


if __name__ == "__main__":
    main()
