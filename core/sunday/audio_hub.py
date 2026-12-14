"""One microphone stream for everything (wake word, VAD recording, barge-in, voice ID, doctor).

Source priority:
  1. "app": Sunday.app captures the mic (it owns the macOS microphone permission) and streams
     16 kHz mono int16 PCM to core over ws://127.0.0.1:8765/v1/audio (token in the header).
  2. "local": fallback, core opens the default input with sounddevice (needs mic permission for
     the Python binary, which launchd agents often can't get).
Consumers call `frames()` to get their own queue of float32 frames (any size).
"""
from __future__ import annotations

import queue
import threading
import time

import numpy as np

SR = 16000
_lock = threading.Lock()
_subs: list[queue.Queue] = []
_ring: list[np.ndarray] = []   # last ~1 s, so a new listener doesn't lose the first syllable
_ring_n = 0
STATS = {"source": None, "last_frame": 0.0, "rms": 0.0, "frames": 0, "local_error": ""}
_local_thread: threading.Thread | None = None
_local_stop = threading.Event()


_test_until = 0.0


def push(x: np.ndarray, source: str) -> None:
    """x: float32 mono 16 kHz. While a diagnostic ("test") stream is active, the live mic is ignored
    so the two never mix."""
    global _test_until
    if source == "test":
        _test_until = time.time() + 1.0
    elif time.time() < _test_until:
        return
    STATS["source"] = source
    STATS["last_frame"] = time.time()
    STATS["frames"] += 1
    STATS["rms"] = float(np.sqrt(np.mean(x ** 2))) if len(x) else 0.0
    global _ring_n
    with _lock:
        subs = list(_subs)
        _ring.append(x)
        _ring_n += len(x)
        while _ring and _ring_n - len(_ring[0]) >= SR:
            _ring_n -= len(_ring.pop(0))
    for q in subs:
        try:
            q.put_nowait(x)
        except queue.Full:  # slow consumer: drop oldest
            try:
                q.get_nowait()
                q.put_nowait(x)
            except Exception:
                pass


def push_pcm16(b: bytes, source: str = "app") -> None:
    push(np.frombuffer(b, dtype=np.int16).astype(np.float32) / 32768.0, source)


def recent(seconds: float = 0.6) -> np.ndarray:
    with _lock:
        a = np.concatenate(_ring) if _ring else np.zeros(0, np.float32)
    return a[-int(SR * seconds):]


def app_connected(within: float = 1.5) -> bool:
    return STATS["source"] in ("app", "test") and time.time() - STATS["last_frame"] < within


def live(within: float = 1.5) -> bool:
    return time.time() - STATS["last_frame"] < within


class Sub:
    """Context manager yielding float32 chunks of exactly `n` samples."""

    def __init__(self, n: int = 480, maxsize: int = 400):
        self.n = n
        self.q: queue.Queue = queue.Queue(maxsize=maxsize)
        self.buf = np.zeros(0, np.float32)

    def __enter__(self):
        with _lock:
            _subs.append(self.q)
        return self

    def __exit__(self, *a):
        with _lock:
            if self.q in _subs:
                _subs.remove(self.q)

    def read(self, timeout: float = 1.0) -> np.ndarray | None:
        while len(self.buf) < self.n:
            try:
                self.buf = np.concatenate([self.buf, self.q.get(timeout=timeout)])
            except queue.Empty:
                return None
        out, self.buf = self.buf[: self.n], self.buf[self.n:]
        return out

    def clear(self) -> None:
        self.buf = np.zeros(0, np.float32)
        while not self.q.empty():
            try:
                self.q.get_nowait()
            except queue.Empty:
                break


def ensure_source() -> str | None:
    """Use the app stream if it's flowing; otherwise start the local fallback once."""
    global _local_thread
    if app_connected():
        _local_stop.set()
        return "app"
    from . import config
    if live(1.0):
        return STATS["source"]
    if not config.load_settings().get("mic_local_fallback", False):
        return None  # Sunday.app owns the mic; the Python fallback can hang on a hidden TCC prompt
    if _local_thread is None or not _local_thread.is_alive():
        _local_stop.clear()
        _local_thread = threading.Thread(target=_local_capture, name="mic-local", daemon=True)
        _local_thread.start()
        time.sleep(0.3)
    return STATS["source"] if live() else None


def _local_capture() -> None:
    try:
        import sounddevice as sd
        with sd.InputStream(samplerate=SR, channels=1, dtype="float32", blocksize=480) as st:
            STATS["local_error"] = ""
            while not _local_stop.is_set():
                if app_connected(0.5):
                    break  # the app took over
                data, _ = st.read(480)
                push(data[:, 0].copy(), "local")
    except Exception as e:
        STATS["local_error"] = f"{type(e).__name__}: {e}"[:200]


def record_seconds(secs: float, timeout: float = 3.0) -> np.ndarray | None:
    """Raw capture for doctor / tests."""
    ensure_source()
    out = []
    with Sub(1600) as s:
        for _ in range(int(secs * 10)):
            x = s.read(timeout)
            if x is None:
                return None
            out.append(x)
    return np.concatenate(out)
