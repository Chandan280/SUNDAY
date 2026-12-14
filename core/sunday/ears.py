"""Ears: speech-to-text with mlx-whisper (local, Apple Silicon) + WebRTC VAD.

Raw audio is NEVER stored (T5): recordings live in memory; temp files for decoding are
deleted immediately after transcription.
"""
from __future__ import annotations

import os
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
    return config.load_settings().get("stt_model") or "mlx-community/whisper-large-v3-turbo"


def default_language() -> str | None:
    """Skipping language detection halves latency (~2.0 s → ~1.0 s on the M4). The Hinglish model writes
    romanized text for Hindi, English and Hinglish alike, so forcing "en" loses nothing; other models auto-detect."""
    s = config.load_settings().get("stt_language")
    if s:
        return None if s == "auto" else s
    return "en" if "hinglish" in model_name() else None


def transcribe_array(audio: np.ndarray, language: str | None = None) -> dict:
    """audio: float32 mono 16 kHz. Returns {text, language, ms}."""
    import mlx_whisper
    language = language or default_language()
    global _model_ready
    t0 = time.perf_counter()
    with _lock:  # MLX + one model; serialize
        r = mlx_whisper.transcribe(
            audio.astype(np.float32), path_or_hf_repo=model_name(), language=language,
            condition_on_previous_text=False, temperature=0.0,
            initial_prompt="Chandan talking to Sunday in Hindi, English or Hinglish. Haan, theek hai, kholo, band karo, chalao.",
        )
    _model_ready = True
    text = (r.get("text") or "").strip()
    return {"text": text, "language": r.get("language"), "ms": int((time.perf_counter() - t0) * 1000)}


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
        transcribe_array(np.zeros(SR // 2, dtype=np.float32))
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


def record_utterance(max_s: float = 15, silence_ms: int = 700, start_timeout_s: float = 6,
                     level_cb=None, stop_flag: threading.Event | None = None) -> np.ndarray | None:
    """Record from the default mic until the speaker stops (VAD). Returns float32 audio or None."""
    import sounddevice as sd
    vad = VAD(2)
    frame = int(SR * 0.03)  # 30 ms
    buf: list[np.ndarray] = []
    pre: list[np.ndarray] = []
    started = False
    silent = 0
    t0 = time.time()
    with sd.InputStream(samplerate=SR, channels=1, dtype="float32", blocksize=frame) as stream:
        while True:
            if stop_flag is not None and stop_flag.is_set():
                return None
            data, _ = stream.read(frame)
            x = data[:, 0].copy()
            if level_cb:
                level_cb(float(np.sqrt(np.mean(x ** 2))))
            is_sp = vad.speech(x)
            if not started:
                pre.append(x)
                pre = pre[-10:]
                if is_sp:
                    started = True
                    buf.extend(pre)
                elif time.time() - t0 > start_timeout_s:
                    return None
                continue
            buf.append(x)
            silent = 0 if is_sp else silent + 30
            if silent >= silence_ms or time.time() - t0 > max_s:
                break
    return np.concatenate(buf) if buf else None
