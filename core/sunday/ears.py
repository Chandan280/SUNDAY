"""Ears: speech-to-text with mlx-whisper (local, Apple Silicon) + WebRTC VAD.

Raw audio is NEVER stored (T5): recordings live in memory; temp files for decoding are
deleted immediately after transcription.
"""
from __future__ import annotations

import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import numpy as np

from . import config

SR = 16000
_lock = threading.Lock()
_model_ready = False


def model_name() -> str:
    return config.load_settings().get("stt_model") or "mayank-dubey-ai/whisper-large-v3-turbo-hinglish-mlx"


_PROMPT = "Chandan talking to Sunday in Hindi, English or Hinglish. Haan, theek hai, kholo, band karo, chalao."
_model = None
_model_path = None


def _get_model():
    global _model, _model_path
    import mlx.core as mx
    from mlx_whisper.load_models import load_model
    if _model is None or _model_path != model_name():
        _model = load_model(model_name(), dtype=mx.float16)
        _model_path = model_name()
    return _model


# ---------------- speech trimming + hallucination filter ----------------

MIN_SPEECH_S = 0.4
MAX_CLIP_S = 10.0


_silero = None


def silero_speech_seconds(audio: np.ndarray, thr: float = 0.5) -> float | None:
    """Seconds of speech per Silero VAD (bundled with openWakeWord). None if unavailable."""
    global _silero
    try:
        if _silero is None:
            from openwakeword.vad import VAD as SVAD
            _silero = SVAD()
        _silero.reset_states()
        pcm = (np.clip(audio, -1, 1) * 32767).astype(np.int16)
        n = len(pcm) // 480 * 480
        hits = 0
        for i in range(0, n, 480):
            if _silero.predict(pcm[i:i + 480]) >= thr:
                hits += 1
        return hits * 0.03
    except Exception:
        return None


def vad_trim(audio: np.ndarray, aggressiveness: int = 2) -> tuple[np.ndarray | None, float]:
    """Keep only the span with speech (+ small margins). Returns (audio|None, seconds of speech)."""
    if audio is None or len(audio) < SR * 0.1:
        return None, 0.0
    try:
        vad = VAD(aggressiveness)
    except Exception:
        return audio[: int(SR * MAX_CLIP_S)], len(audio) / SR
    f = int(SR * 0.03)
    flags = [vad.speech(audio[i:i + f]) for i in range(0, len(audio) - f + 1, f)]
    idx = [i for i, v in enumerate(flags) if v]
    speech_s = len(idx) * 0.03
    if not idx or speech_s < MIN_SPEECH_S:
        return None, speech_s
    # second, stricter gate: WebRTC VAD passes hum, fans and typing; Silero (a neural VAD) doesn't
    sil = silero_speech_seconds(audio)
    if sil is not None:
        speech_s = min(speech_s, sil)
        if sil < MIN_SPEECH_S:
            return None, sil
    start = max(0, (idx[0] - 7) * f)            # 0.2 s before
    end = min(len(audio), (idx[-1] + 11) * f)   # 0.3 s after
    return audio[start:end][: int(SR * MAX_CLIP_S)], speech_s


_PHANTOMS = [
    "thank you for watching", "thanks for watching", "please subscribe", "like and subscribe", "subscribe to",
    "i think it's a very good thing to do", "amara.org", "subtitles by", "transcribed by", "the end",
    "chandan talking to sunday", "haan, theek hai, kholo, band karo", "in hindi, english or hinglish",
]
_ALONE = {"you", "thank you", "thanks", "bye", "okay", "music", "[music]", "♪", "हाँ", "ok", "thank you so much"}


def rejection_reason(text: str, speech_s: float) -> str | None:
    """Why a transcript looks like a Whisper hallucination (or None if it looks real)."""
    t = text.strip().lower()
    if not t:
        return "empty"
    bare = re.sub(r"[^\w\s\[\]♪'ऀ-ॿ]", "", t).strip()
    if bare in _ALONE:
        return "phantom"
    if any(p in t for p in _PHANTOMS):
        return "phantom"
    words = re.findall(r"[\wऀ-ॿ']+", t)
    if len(words) >= 6:
        for n in range(1, 7):
            grams = [" ".join(words[i:i + n]) for i in range(len(words) - n + 1)]
            if not grams:
                break
            top = max(set(grams), key=grams.count)
            c = grams.count(top)
            if c >= 3 and c * n / len(words) > 0.4:
                return "repetition"
    if speech_s > 0 and (len(t) / max(speech_s, 0.4) > 30 or len(words) / max(speech_s, 0.4) > 7):
        return "too_long_for_audio"
    return None


def _pick_language(model, feats, allowed=("hi", "en")) -> str:
    from mlx_whisper.decoding import detect_language
    _, probs = detect_language(model, feats)
    p = probs[0] if isinstance(probs, list) else probs
    return max(allowed, key=lambda k: p.get(k, 0.0))


def transcribe_array(audio: np.ndarray, language: str | None = None, trim: bool = True) -> dict:
    """audio: float32 mono 16 kHz. Returns {text, language, ms, speech_s, rejected}.

    Only speech reaches Whisper (VAD-trimmed, ≤10 s, ≥0.4 s of speech). The encoder runs ONCE:
    its features are reused for hi/en language detection and for decoding. Temperature fallback
    (0, 0.2, 0.4) on high compression ratio or low log-prob; obvious hallucinations are rejected."""
    import mlx.core as mx
    from mlx_whisper.audio import N_SAMPLES, log_mel_spectrogram, pad_or_trim
    from mlx_whisper.decoding import DecodingOptions, decode
    global _model_ready
    t0 = time.perf_counter()
    if trim:
        clip, speech_s = vad_trim(audio)
    else:
        clip, speech_s = audio, len(audio) / SR
    if clip is None:
        return {"text": "", "language": None, "ms": int((time.perf_counter() - t0) * 1000), "speech_s": speech_s,
                "rejected": "no_speech" if speech_s == 0 else "too_short"}
    with _lock:  # MLX + one model; serialize
        model = _get_model()
        mel = log_mel_spectrogram(pad_or_trim(mx.array(clip.astype(np.float32)), N_SAMPLES), n_mels=model.dims.n_mels)
        feats = model.encoder(mel[None].astype(mx.float16))
        mode = language or config.load_settings().get("stt_language") or "hien"
        lang = _pick_language(model, feats) if mode == "hien" else (None if mode == "auto" else mode)
        res = None
        for temp in (0.0, 0.2, 0.4):
            r = decode(model, feats, DecodingOptions(language=lang, temperature=temp, without_timestamps=True,
                                                    prompt=_PROMPT, fp16=True, sample_len=120))
            r = r[0] if isinstance(r, list) else r
            res = r
            if r.no_speech_prob > 0.6 and r.avg_logprob < -1.0:
                break  # silence: don't retry
            if r.compression_ratio <= 2.4 and r.avg_logprob >= -1.0:
                break
    _model_ready = True
    text = (res.text or "").strip()
    rej = None
    if res.no_speech_prob > 0.6 and res.avg_logprob < -1.0:
        rej = "no_speech"
    rej = rej or rejection_reason(text, speech_s)
    return {"text": "" if rej else text, "raw": text, "language": res.language, "ms": int((time.perf_counter() - t0) * 1000),
            "speech_s": round(speech_s, 2), "rejected": rej, "temperature": res.temperature}


NOT_HEARD = {
    "no_speech": ("I didn't hear anything — please say it again.", "Sunai nahi diya, phir se boliye."),
    "too_short": ("That was too short to catch — please say it again.", "Bahut chhota tha, phir se boliye."),
    "too_quiet": ("Your voice was too quiet — please speak a bit louder.", "Awaaz bahut dheemi thi, thoda zor se boliye."),
    "empty": ("I didn't catch that — please say it again.", "Sunai nahi diya, phir se boliye."),
    "phantom": ("I couldn't make that out — please say it again.", "Samajh nahi aaya, phir se boliye."),
    "repetition": ("I couldn't make that out — please say it again.", "Samajh nahi aaya, phir se boliye."),
    "too_long_for_audio": ("I couldn't make that out — please say it again.", "Samajh nahi aaya, phir se boliye."),
    "mic": ("I can't hear the microphone. Run `sunday doctor` for the fix.", "Mic se awaaz nahi aa rahi. `sunday doctor` chalao."),
}


def decode_file(path: str | Path) -> np.ndarray:
    """Any audio (ogg/opus from Telegram, m4a, wav) → float32 16 kHz mono via ffmpeg."""
    ff = "/opt/homebrew/bin/ffmpeg" if Path("/opt/homebrew/bin/ffmpeg").exists() else "ffmpeg"
    p = subprocess.run([ff, "-nostdin", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
                       capture_output=True, timeout=120)
    if p.returncode != 0:
        raise RuntimeError("could not decode audio")
    return np.frombuffer(p.stdout, dtype=np.float32)


def transcribe_bytes(data: bytes, suffix: str = ".ogg") -> dict:
    fd, tmp = tempfile.mkstemp(suffix=suffix, dir=config.TMP_DIR)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        audio = decode_file(tmp)
    finally:
        Path(tmp).unlink(missing_ok=True)  # never keep raw audio
    return transcribe_array(audio)


def warm() -> None:
    try:
        transcribe_array((0.001 * np.random.default_rng(0).standard_normal(SR)).astype(np.float32), trim=False)
    except Exception:
        pass


# ---------------- VAD recording ----------------

class VAD:
    def __init__(self, aggressiveness: int = 2):
        import webrtcvad
        self.v = webrtcvad.Vad(aggressiveness)

    def speech(self, frame: np.ndarray) -> bool:
        pcm = (np.clip(frame, -1, 1) * 32767).astype(np.int16).tobytes()
        return self.v.is_speech(pcm, SR)


def listen(max_s: float = MAX_CLIP_S, silence_ms: int = 700, start_timeout_s: float = 6,
           level_cb=None, stop_flag: threading.Event | None = None, pre_roll=None,
           early_cb=None) -> tuple[np.ndarray | None, str | None]:
    """Record one utterance from the shared mic stream (audio_hub) until ~700 ms of silence.
    Returns (audio, None) or (None, reason) with reason in: mic, no_speech, too_quiet, stopped."""
    from . import audio_hub
    if audio_hub.ensure_source() is None:
        return None, "mic"
    vad = VAD(2)
    buf: list[np.ndarray] = list(pre_roll or [])
    r = audio_hub.recent(0.6)
    pre: list[np.ndarray] = [r[i:i + 480] for i in range(0, len(r) - 479, 480)]
    early_sent = False
    started, silent, t0, peak = bool(buf), 0, time.time(), 0.0
    with audio_hub.Sub(480) as sub:
        while True:
            if stop_flag is not None and stop_flag.is_set():
                return None, "stopped"
            x = sub.read(timeout=2.0)
            if x is None:
                return None, "mic"
            rms = float(np.sqrt(np.mean(x ** 2)))
            peak = max(peak, rms)
            if level_cb:
                level_cb(rms)
            is_sp = vad.speech(x)
            if not started:
                pre = (pre + [x])[-10:]
                if is_sp:
                    started = True
                    buf.extend(pre)
                elif time.time() - t0 > start_timeout_s:
                    return None, ("too_quiet" if 0.002 < peak < 0.01 else "no_speech")
                continue
            buf.append(x)
            silent = 0 if is_sp else silent + 30
            if is_sp:
                early_sent = False
            elif early_cb and not early_sent and silent >= 240:
                early_sent = True  # speculative STT: usually done by the time the 700 ms rule ends the turn
                early_cb(np.concatenate(buf), len(buf))
            if silent >= silence_ms or time.time() - t0 > max_s:
                break
    return np.concatenate(buf), None


def record_utterance(max_s: float = MAX_CLIP_S, silence_ms: int = 700, start_timeout_s: float = 6,
                     level_cb=None, stop_flag: threading.Event | None = None) -> np.ndarray | None:
    return listen(max_s, silence_ms, start_timeout_s, level_cb, stop_flag)[0]
