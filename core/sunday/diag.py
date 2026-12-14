"""`sunday diag voice`: end-to-end spoken-path timing through the REAL pipeline.

Clips (macOS `say` voices, or your own WAVs in core/scripts/voice_samples/NAME.wav + NAME.txt) are
streamed to core over the same websocket Sunday.app uses, at real-time pace, after pressing Talk
(or after a wake-word clip with --wake). Prints ms per stage:
  vad_end   last speech sample sent → end of utterance detected (includes the 700 ms silence rule)
  stt       Whisper time
  llm_ft    engine first token (fast-path skills are ~0 ms)
  tts       first token → first audio out
  total     last speech sample → first audio out
Only read-only commands are used, so running it changes nothing on the Mac.
"""
from __future__ import annotations

import asyncio
import json
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np

from . import config
from .server_client import get, post

SR = 16000
CMDS = [
    ("Rishi", "What time is it", "time_now"), ("Rishi", "What's the weather like today", "weather"),
    ("Aman", "How much battery is left", "battery"), ("Rishi", "What's the date today", "date_today"),
    ("Aman", "What is DNS", "llm"), ("Rishi", "Tell me a joke", "llm"), ("Aman", "What are my deadlines", "deadlines_list"),
    ("Rishi", "Aaj mausam kaisa hai", "weather"), ("Aman", "Battery kitni hai", "battery"),
    ("Rishi", "Kitne baje hain", "time_now"), ("Aman", "Aaj ki date batao", "date_today"),
    ("Rishi", "DNS kya hota hai", "llm"), ("Aman", "Ek joke sunao", "llm"), ("Rishi", "Aaj kitna padha", "study_stats"),
    ("Lekha", "आज मौसम कैसा है", "weather"), ("Lekha", "बैटरी कितनी है", "battery"), ("Lekha", "कितने बजे हैं", "time_now"),
    ("Lekha", "आज की तारीख बताओ", "date_today"), ("Lekha", "डीएनएस क्या होता है", "llm"), ("Lekha", "एक जोक सुनाओ", "llm"),
]


def say_clip(voice: str, text: str, rate: int = 0) -> np.ndarray:
    from .ears import decode_file
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "c.aiff"
        cmd = ["/usr/bin/say", "-v", voice, "-o", str(p)] + (["-r", str(rate)] if rate else []) + [text]
        subprocess.run(cmd, check=True, timeout=30)
        return decode_file(p)


async def stream(clip: np.ndarray, lead_s: float = 0.3, tail_s: float = 1.5, noise: float = 0.0) -> float:
    """Send lead silence + clip + tail silence at real-time pace. Returns wall time of the last speech sample."""
    import websockets
    rng = np.random.default_rng(1)
    pad = lambda s: (noise * rng.standard_normal(int(SR * s))).astype(np.float32)
    audio = np.concatenate([pad(lead_s), clip, pad(tail_s)])
    tok = config.TOKEN_PATH.read_text().strip()
    url = f"ws://{config.HOST}:{config.PORT}/v1/audio"
    t_speech_end = 0.0
    async with websockets.connect(url, additional_headers={"Authorization": f"Bearer {tok}", "X-Sunday-Source": "test"}, max_size=None) as ws:
        n = 480
        t0 = time.time()
        speech_end_idx = int(SR * lead_s) + len(clip)
        for i in range(0, len(audio), n):
            fr = audio[i:i + n]
            await ws.send((np.clip(fr, -1, 1) * 32767).astype(np.int16).tobytes())
            if i <= speech_end_idx < i + n:
                t_speech_end = time.time()
            # real-time pace
            target = t0 + (i + n) / SR
            await asyncio.sleep(max(0.0, target - time.time()))
        # keep the stream alive (silence) until the utterance has been processed
        for _ in range(int(20 / 0.03)):
            await ws.send(np.zeros(n, np.int16).tobytes())
            await asyncio.sleep(0.03)
            st = get("/v1/voice/state")
            if st.get("state") == "idle" and st.get("last", {}).get("done") and st["last"].get("vad_end_ts", 0) >= t0 - 1 \
                    or (st.get("last", {}).get("rejected") and st["last"].get("done")):
                break
    return t_speech_end


def _run_one(clip: np.ndarray, wake_clip: np.ndarray | None = None, noise: float = 0.0) -> dict:
    before = get("/v1/voice/state").get("last", {}).get("seq", 0)
    if wake_clip is None:
        post("/v1/voice/listen")
        full = clip
    else:
        full = np.concatenate([wake_clip, np.zeros(int(SR * 0.35), np.float32), clip])
    t_end = asyncio.run(stream(full, noise=noise))
    for _ in range(100):
        st = get("/v1/voice/state")
        last = st.get("last", {})
        if last.get("seq", 0) > before and last.get("done") and st.get("state") == "idle":
            break
        time.sleep(0.1)
    last = st.get("last", {})
    r = {"text": last.get("text") or last.get("raw") or "", "rejected": last.get("rejected"), "route": last.get("route"),
         "stt": last.get("stt_ms"), "llm_ft": last.get("first_token_ms")}
    if last.get("vad_end_ts"):
        r["vad_end"] = int((last["vad_end_ts"] - t_end) * 1000)
    if last.get("first_audio_ts") and last.get("first_token_ts"):
        r["tts"] = int((last["first_audio_ts"] - last["first_token_ts"]) * 1000)
        r["total"] = int((last["first_audio_ts"] - t_end) * 1000)
    r["fresh"] = last.get("seq", 0) > before
    return r


def voice(args: list[str]) -> int:
    from tests.test_phrases import route  # noqa: E402  (repo checkout only)
    wake = "--wake" in args
    st = get("/v1/voice/state")
    if not st.get("enabled"):
        print("voice loop not running in core (sunday restart)")
        return 1
    wclip = say_clip("Daniel", "Hey Jarvis") if wake else None
    rows = []
    print(f"{'utterance':28} {'heard':34} {'route':16} vad_end  stt  llm_ft  tts  total")
    for v, text, want in CMDS:
        r = _run_one(say_clip(v, text), wclip)
        got = route(r["text"])[0] if r["text"] else "-"
        r.update(utt=text, want=want, ok=(got == want), got=got)
        rows.append(r)
        print(f"{text[:28]:28} {(r['text'] or '['+str(r['rejected'])+']')[:34]:34} {got[:14]:14}{'✓' if r['ok'] else '✗'} "
              f"{r.get('vad_end','-'):>7} {r.get('stt','-'):>5} {r.get('llm_ft','-'):>6} {r.get('tts','-'):>5} {r.get('total','-'):>6}")
    ok = sum(r["ok"] for r in rows)
    tot = [r["total"] for r in rows if r.get("total")]
    med = lambda k: int(statistics.median([r[k] for r in rows if r.get(k) is not None])) if any(r.get(k) is not None for r in rows) else None
    print(f"\ncorrect {ok}/{len(rows)} = {100*ok/len(rows):.0f}%   median: vad_end {med('vad_end')} · stt {med('stt')} · "
          f"llm_ft {med('llm_ft')} · tts {med('tts')} · first audio {int(statistics.median(tot)) if tot else '-'} ms")
    out = config.APP_DIR / "diag-voice.json"
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=1))
    print(f"details: {out}")
    return 0


def main(argv: list[str]) -> int:
    if not argv or argv[0] != "voice":
        print("usage: sunday diag voice [--wake]")
        return 2
    return voice(argv[1:])
