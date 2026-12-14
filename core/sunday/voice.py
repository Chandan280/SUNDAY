"""Voice: Kokoro TTS (local ONNX), streamed sentence-by-sentence so speech starts before the
reply is finished. Interruptible (kill switch / barge-in)."""
from __future__ import annotations

import queue
import re
import subprocess
import threading
import time
from pathlib import Path

import numpy as np

from . import config

SR = 24000
VOICES = {
    "hm_omega": ("Hindi male — Omega", "hi"),
    "hm_psi": ("Hindi male — Psi", "hi"),
    "am_michael": ("US male — Michael", "en-us"),
    "am_fenrir": ("US male — Fenrir", "en-us"),
    "am_puck": ("US male — Puck", "en-us"),
    "bm_george": ("UK male — George", "en-gb"),
    "bm_fable": ("UK male — Fable", "en-gb"),
    "hf_alpha": ("Hindi female — Alpha", "hi"),
}
_kokoro = None
_klock = threading.Lock()


def model_dir() -> Path:
    return config.MODELS_DIR / "kokoro"


def engine():
    global _kokoro
    if _kokoro is None:
        from kokoro_onnx import Kokoro
        d = model_dir()
        _kokoro = Kokoro(str(d / "kokoro-v1.0.onnx"), str(d / "voices-v1.0.bin"))
    return _kokoro


_DEVA = re.compile(r"[ऀ-ॿ]")


def lang_for(text: str, voice: str) -> str:
    """Devanagari text → Hindi phonemes. Roman text (English or Hinglish) → the voice's language;
    for Hindi voices we keep 'en-us' phonemes on Roman text (an Indian-accented read of Hinglish),
    which benchmarked more intelligible than Hindi phonemes on Roman script."""
    if _DEVA.search(text):
        return "hi"
    vlang = VOICES.get(voice, ("", "en-us"))[1]
    return "en-us" if vlang == "hi" else vlang


_mlx = None
_mlx_failed = False
_MLX_LANG = {"en-us": "a", "en-gb": "b", "hi": "h"}


def _mlx_engine():
    """Kokoro on MLX (GPU): 3-4x faster than the ONNX CPU build (see docs/benchmarks.md)."""
    global _mlx
    if _mlx is None:
        from mlx_audio.tts.utils import load_model
        _mlx = load_model("prince-canuma/Kokoro-82M")
    return _mlx


def synth(text: str, voice: str | None = None, speed: float | None = None) -> np.ndarray:
    global _mlx_failed
    s = config.load_settings()
    voice = voice or s["voice"]
    speed = speed or float(s.get("voice_speed", 1.0))
    lang = lang_for(text, voice)
    with _klock:
        if s.get("tts_engine", "mlx") == "mlx" and not _mlx_failed:
            try:
                parts = [np.asarray(r.audio, dtype=np.float32) for r in
                         _mlx_engine().generate(text=text, voice=voice, speed=speed, lang_code=_MLX_LANG.get(lang, "a"))]
                if parts:
                    return np.concatenate(parts)
            except Exception:
                _mlx_failed = True  # fall back to ONNX for the rest of this run
        samples, _sr = engine().create(text, voice=voice, speed=speed, lang=lang)
    return samples


def clean_for_speech(t: str) -> str:
    t = re.sub(r"```.*?```", " code block omitted. ", t, flags=re.S)
    t = re.sub(r"[*_`#>|]+", "", t)
    t = re.sub(r"https?://\S+", "link", t)
    t = re.sub(r"\[(\d+)\]", "", t)
    return re.sub(r"\s+", " ", t).strip()


_SENT_END = re.compile(r"(.+?[.!?।]+)(\s+|$)", re.S)
_CLAUSE_END = re.compile(r"(.{18,}?[,;:—–])(\s+)", re.S)  # first chunk only: start speaking at the first clause


class Speaker:
    """Feed streamed tokens; speaks each complete sentence as soon as it's ready."""

    def __init__(self) -> None:
        self.buf = ""
        self._sent_any = False
        self.q: queue.Queue = queue.Queue()
        self.stop = threading.Event()
        self.playing = threading.Event()
        self.level = 0.0
        self.first_audio_at: float | None = None
        self.t_start = time.perf_counter()
        self._synth_q: queue.Queue = queue.Queue()
        threading.Thread(target=self._synth_loop, daemon=True).start()
        threading.Thread(target=self._play_loop, daemon=True).start()

    def feed(self, tok: str) -> None:
        self.buf += tok
        if not self._sent_any:
            m = _CLAUSE_END.match(self.buf)
            if m and not _SENT_END.match(self.buf[:m.end()]):
                self.buf = self.buf[m.end():]
                self._sent_any = True
                self._synth_q.put(m.group(1))
            elif not _SENT_END.match(self.buf) and len(self.buf.split()) >= 7 and len(self.buf) >= 32 and self.buf[-1] == " ":
                # no punctuation yet after ~6 words: speak them now (the LLM makes ~20 words/s, TTS keeps up)
                head = self.buf.rstrip()
                self.buf = ""
                self._sent_any = True
                self._synth_q.put(head)
        while True:
            m = _SENT_END.match(self.buf)
            if not m:
                break
            sent = m.group(1)
            if len(sent) < 12 and m.end() >= len(self.buf):
                break  # tiny ("Ok.") and nothing after it yet: wait to merge with the next sentence
            self.buf = self.buf[m.end():]
            self._sent_any = True
            self._synth_q.put(sent)

    def flush(self) -> None:
        if self.buf.strip():
            self._synth_q.put(self.buf)
        self.buf = ""
        self._sent_any = False
        self._synth_q.put(None)

    def cancel(self) -> None:
        self.stop.set()
        try:
            import sounddevice as sd
            sd.stop()
        except Exception:
            pass

    def _synth_loop(self) -> None:
        while not self.stop.is_set():
            s = self._synth_q.get()
            if s is None:
                self.q.put(None)
                return
            s = clean_for_speech(s)
            if not s:
                continue
            try:
                self.q.put(synth(s))
            except Exception:
                continue

    def _play_loop(self) -> None:
        import sounddevice as sd
        while not self.stop.is_set():
            a = self.q.get()
            if a is None:
                break
            if self.first_audio_at is None:
                self.first_audio_at = time.perf_counter()
            self.playing.set()
            # play in 50 ms chunks so we can report amplitude (orb) and stop instantly (barge-in)
            chunk = int(SR * 0.05)
            with sd.OutputStream(samplerate=SR, channels=1, dtype="float32") as out:
                for i in range(0, len(a), chunk):
                    if self.stop.is_set():
                        break
                    c = a[i:i + chunk].astype(np.float32)
                    self.level = float(np.sqrt(np.mean(c ** 2))) if len(c) else 0.0
                    out.write(c.reshape(-1, 1))
            self.level = 0.0
        self.playing.clear()

    def wait(self, timeout: float = 120) -> None:
        t0 = time.time()
        while (not self.q.empty() or self.playing.is_set() or not self._synth_q.empty()) and time.time() - t0 < timeout:
            if self.stop.is_set():
                return
            time.sleep(0.05)


def to_ogg_opus(samples: np.ndarray, sr: int = SR) -> bytes:
    """For Telegram voice notes."""
    ff = "/opt/homebrew/bin/ffmpeg" if Path("/opt/homebrew/bin/ffmpeg").exists() else "ffmpeg"
    pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16).tobytes()
    p = subprocess.run([ff, "-nostdin", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "-", "-c:a", "libopus",
                        "-b:a", "32k", "-f", "ogg", "-"], input=pcm, capture_output=True, timeout=60)
    if p.returncode != 0:
        raise RuntimeError("opus encode failed")
    return p.stdout


def to_wav(samples: np.ndarray, sr: int = SR) -> bytes:
    import io

    import soundfile as sf
    b = io.BytesIO()
    sf.write(b, samples, sr, format="WAV", subtype="PCM_16")
    return b.getvalue()
