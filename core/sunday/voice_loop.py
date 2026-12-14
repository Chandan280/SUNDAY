"""Mac voice pipeline: wake word → listen (VAD) → transcribe → engine → streamed speech.

Wake word ("Hey Sunday"): no free pretrained openWakeWord model exists for "Sunday", so v2.0 uses a
cheap two-stage detector: WebRTC VAD gates short speech bursts (0.3–2.5 s), which are checked with
whisper-tiny (MLX) and fuzzy-matched against wake phrases. A custom openWakeWord model can replace
stage 2 (see MORNING.md). "Sunday, volume 30" (wake + command in one breath) works too.

Barge-in: while Sunday speaks, the mic keeps listening; saying "Sunday"/"stop"/"ruko" cuts speech.
State + live audio level are kept in memory (not the DB) and streamed at ~20 Hz to the app.
"""
from __future__ import annotations

import asyncio
import re
import threading
import time
from typing import Any

import numpy as np

from . import config, control, db

STATE: dict[str, Any] = {"state": "idle", "level": 0.0, "transcript": "", "reply": "", "ts": time.time(),
                         "enabled": False, "error": ""}
_loop: asyncio.AbstractEventLoop | None = None
_speaker = None
_listen_now = threading.Event()
_stop_listen = threading.Event()
WAKE_MODEL = "mlx-community/whisper-tiny-mlx"
_WAKE = re.compile(r"\b(hey|hi|ok|okay|hello|he|a)?[\s,]*(sunday|sundae|sun day|sandy|monday|सन्डे|संडे)\b", re.I)
_BARGE = re.compile(r"\b(sunday|stop|ruko|ruk|bas|wait|chup)\b", re.I)


def set_state(state: str, **kw: Any) -> None:
    STATE.update(state=state, ts=time.time(), **kw)


def _level(v: float) -> None:
    STATE["level"] = min(1.0, v * 12)


# ---------- TTS used by /v1/chat when voice=True ----------

def _new_speaker():
    global _speaker
    from .voice import Speaker
    if _speaker is not None:
        _speaker.cancel()
    _speaker = Speaker()
    return _speaker


def feed_tts(tok: str) -> None:
    if config.load_settings().get("meeting_mode"):
        return
    sp = _speaker if (_speaker is not None and not _speaker.stop.is_set() and STATE["state"] == "speaking") else None
    if sp is None:
        sp = _new_speaker()
        set_state("speaking")
    sp.feed(tok)


def flush_tts() -> None:
    if _speaker is not None:
        _speaker.flush()


def stop_audio() -> None:
    _stop_listen.set()
    if _speaker is not None:
        _speaker.cancel()
    set_state("idle", level=0.0)


control.on_stop(stop_audio)


def listen_once() -> None:
    """Talk button / quick bar: skip the wake word and listen now."""
    _listen_now.set()


# ---------- main loop ----------

def _wake_check(audio: np.ndarray) -> tuple[bool, str]:
    import mlx_whisper
    r = mlx_whisper.transcribe(audio, path_or_hf_repo=WAKE_MODEL, language="en", temperature=0.0,
                               condition_on_previous_text=False)
    t = (r.get("text") or "").strip()
    return bool(_WAKE.search(t)), t


def _speak_reply(text: str, session: str, speaker_ok: bool = True) -> dict:
    """Run the engine and speak streamed sentences. Returns timing info."""
    from . import engine
    t_heard = time.perf_counter()
    sp = _new_speaker()
    set_state("thinking", transcript=text, reply="")
    reply: list[str] = []
    done: dict = {}

    async def go():
        async for ev in engine.handle(text, session=session, origin="voice", voice=True, speaker_ok=speaker_ok):
            if ev["type"] == "token":
                if STATE["state"] != "speaking":
                    set_state("speaking")
                reply.append(ev["text"])
                STATE["reply"] = "".join(reply)
                sp.feed(ev["text"])
            elif ev["type"] == "done":
                done.update(ev)
            db.emit("voice_event", {k: v for k, v in ev.items() if k != "type"} | {"etype": ev["type"]}) if ev["type"] in ("action", "approval", "done") else None
        sp.flush()

    fut = asyncio.run_coroutine_threadsafe(go(), _loop) if _loop else None
    if fut:
        fut.result(timeout=180)
    # barge-in watcher while audio plays
    t_b = threading.Thread(target=_barge_watch, args=(sp,), daemon=True)
    t_b.start()
    while sp.q.qsize() or sp.playing.is_set() or not sp._synth_q.empty():
        if sp.stop.is_set():
            break
        STATE["level"] = min(1.0, sp.level * 6)
        time.sleep(0.03)
    sp.wait(5)
    first_spoken = int(((sp.first_audio_at or time.perf_counter()) - t_heard) * 1000)
    set_state("idle", level=0.0)
    return {"first_spoken_ms": first_spoken, **done}


def _barge_watch(sp) -> None:
    from .ears import record_utterance
    while sp.playing.is_set() or not sp.q.empty():
        if sp.stop.is_set():
            return
        try:
            a = record_utterance(max_s=2.5, silence_ms=400, start_timeout_s=1.0)
        except Exception:
            return
        if a is None:
            continue
        try:
            ok, t = _wake_check(a)
        except Exception:
            return
        if ok or _BARGE.search(t):
            sp.cancel()
            set_state("listening", transcript="")
            _listen_now.set()
            return


def _run() -> None:
    from .ears import record_utterance, transcribe_array
    STATE["enabled"] = True
    while True:
        s = config.load_settings()
        active = s.get("wake_word") and not s.get("meeting_mode") and time.time() >= s.get("paused_until", 0)
        if not active and not _listen_now.is_set():
            set_state("idle", level=0.0)
            time.sleep(0.5)
            continue
        try:
            if _listen_now.is_set():
                _listen_now.clear()
                _stop_listen.clear()
                set_state("listening", transcript="")
                db.emit("voice", {"state": "listening"})
                audio = record_utterance(max_s=15, level_cb=_level, stop_flag=_stop_listen)
                if audio is None:
                    set_state("idle", level=0.0)
                    continue
                cmd = None
            else:
                # passive: wait for a short burst and check for the wake word (low CPU)
                audio = record_utterance(max_s=6, silence_ms=500, start_timeout_s=30)
                if audio is None:
                    continue
                dur = len(audio) / 16000
                if dur < 0.3:
                    continue
                ok, t = _wake_check(audio[: 16000 * 3])
                if not ok:
                    continue
                db.emit("wake", {"heard": t[:80]})
                tail = _WAKE.split(t, maxsplit=1)[-1].strip(" ,.!") if dur > 1.6 else ""
                if len(tail) > 3:
                    cmd = None  # wake + command in one breath: transcribe the whole thing properly
                else:
                    set_state("listening", transcript="")
                    db.emit("voice", {"state": "listening"})
                    audio = record_utterance(max_s=15, level_cb=_level, stop_flag=_stop_listen)
                    if audio is None:
                        set_state("idle", level=0.0)
                        continue
                    cmd = None
            set_state("thinking", level=0.0)
            r = transcribe_array(audio)
            text = _WAKE.sub("", r["text"], count=1).strip(" ,.!") if cmd is None else cmd
            if len(text) < 2:
                set_state("idle")
                continue
            STATE["transcript"] = text
            db.emit("heard", {"text": text, "stt_ms": r["ms"]})
            try:
                from . import voiceid
                owner = voiceid.is_owner(audio)
            except Exception:
                owner = not config.load_settings().get("voice_id")  # voice ID on but broken: fail closed (L0 only)
            _speak_reply(text, "voice", speaker_ok=owner)
        except Exception as e:
            STATE["error"] = str(e)[:200]
            set_state("idle", level=0.0)
            time.sleep(2)


def start_background() -> None:
    """Called from the server lifespan. Requires the voice extras + microphone permission."""
    global _loop
    import sounddevice  # noqa: F401  (fail fast if extras missing)
    _loop = asyncio.get_running_loop()
    threading.Thread(target=_run, name="voice-loop", daemon=True).start()
