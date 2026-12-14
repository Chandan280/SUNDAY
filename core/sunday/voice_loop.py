"""Mac voice pipeline: mic stream → wake word → listen (VAD) → STT → engine → streamed speech.

Audio comes from audio_hub (Sunday.app streams the mic; core's own mic is the fallback).
Wake word: openWakeWord ("hey jarvis" until a custom "hey sunday" model is installed, see wake.py).
Echo: while Sunday speaks, the wake model isn't fed; barge-in needs speech clearly louder than the
measured echo of Sunday's own voice. Failures are never silent: "Sunai nahi diya, phir se boliye".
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
                         "enabled": False, "error": "", "wake": "", "source": None, "last": {}}
_loop: asyncio.AbstractEventLoop | None = None
_speaker = None
_listen_now = threading.Event()
_stop_listen = threading.Event()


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
    fa_ts = (time.time() - (time.perf_counter() - sp.first_audio_at)) if sp.first_audio_at else None
    set_state("idle", level=0.0)
    return {**done, "first_spoken_ms": first_spoken, "first_audio_ts": fa_ts}


def _barge_watch(sp) -> None:
    """Cut Sunday off only for speech clearly louder than the echo of its own voice."""
    from . import audio_hub
    from .ears import VAD
    vad = VAD(3)
    gains: list[float] = []
    loud_ms = 0
    t0 = time.time()
    with audio_hub.Sub(480) as sub:
        while sp.playing.is_set() or not sp.q.empty() or not sp._synth_q.empty():
            if sp.stop.is_set():
                return
            x = sub.read(timeout=0.5)
            if x is None:
                continue
            mic = float(np.sqrt(np.mean(x ** 2)))
            out = max(sp.level, 1e-4)
            if time.time() - t0 < 0.6:          # calibrate the speaker→mic echo gain
                if sp.level > 0.01:
                    gains.append(mic / out)
                continue
            echo = (np.median(gains) if gains else 1.0) * out
            if vad.speech(x) and mic > 2.5 * echo + 0.01:
                loud_ms += 30
            else:
                loud_ms = max(0, loud_ms - 30)
            if loud_ms >= 300:
                sp.cancel()
                db.emit("voice", {"state": "barge_in"})
                _listen_now.set()
                return


def _not_heard(reason: str, session: str = "voice") -> None:
    """Never fail silently: show + say why nothing happened."""
    from .ears import NOT_HEARD
    from .persona import detect_language
    en, hi = NOT_HEARD.get(reason, NOT_HEARD["empty"])
    last_lang = STATE.get("last_lang", "hinglish")
    msg = en if last_lang == "english" else hi
    STATE["error"] = reason
    STATE["last"] = {**STATE.get("last", {}), "rejected": reason, "done": True, "not_heard": msg,
                     "seq": STATE.get("last", {}).get("seq", 0) + 1}
    set_state("speaking", transcript="", reply=msg)
    db.emit("not_heard", {"reason": reason, "text": msg})
    if not config.load_settings().get("meeting_mode"):
        sp = _new_speaker()
        sp.feed(msg)
        sp.flush()
        sp.wait(8)
    set_state("idle", level=0.0)


_early: dict[str, Any] = {}


def _early_cb(audio: np.ndarray, nframes: int) -> None:
    """Start STT at the first pause. Kept only if no speech follows (checked in _handle_utterance)."""
    from concurrent.futures import ThreadPoolExecutor
    from .ears import transcribe_array
    global _pool
    if "_pool" not in globals():
        _pool = ThreadPoolExecutor(1, thread_name_prefix="stt-early")
    _early.update(nframes=nframes, fut=_pool.submit(transcribe_array, audio))


def _handle_utterance(audio: np.ndarray, t_end: float, early: dict | None = None) -> None:
    from .ears import transcribe_array
    vad_end = time.time()
    set_state("thinking", level=0.0)
    r = None
    if early and early.get("fut") is not None:
        # valid only if everything after the early cut was non-speech
        try:
            from .ears import VAD
            v = VAD(2)
            tail = audio[early["nframes"] * 480:]
            if not any(v.speech(tail[i:i + 480]) for i in range(0, len(tail) - 479, 480)):
                r = early["fut"].result(timeout=15)
                r["early"] = True
        except Exception:
            r = None
    r = r or transcribe_array(audio)
    STATE["last"] = {"stt_ms": r["ms"], "speech_s": r.get("speech_s"), "language": r.get("language"),
                     "rejected": r.get("rejected"), "raw": (r.get("raw") or "")[:120],
                     "vad_end_ts": vad_end, "stt_done_ts": time.time(), "seq": STATE.get("last", {}).get("seq", 0) + 1}
    if r.get("rejected"):
        _not_heard(r["rejected"])
        return
    text = r["text"].strip(" ,.!")
    text = re.sub(r"^(?:hey|hi|ok|okay)?[\s,]*(?:sunday|jarvis)[\s,!.]*", "", text, flags=re.I).strip() or text
    from .persona import detect_language
    STATE["last_lang"] = detect_language(text)
    STATE["transcript"] = text
    db.emit("heard", {"text": text, "stt_ms": r["ms"]})
    try:
        from . import voiceid
        owner = voiceid.is_owner(audio)
    except Exception:
        owner = not config.load_settings().get("voice_id")  # voice ID on but broken: fail closed (L0 only)
    out = _speak_reply(text, "voice", speaker_ok=owner)
    st = STATE["last"]["stt_done_ts"]
    STATE["last"].update(text=text, route=out.get("route"), first_token_ms=out.get("first_token_ms"),
                         first_token_ts=st + (out.get("first_token_ms") or 0) / 1000,
                         first_audio_ts=out.get("first_audio_ts"), done=True)


def _run() -> None:
    from . import audio_hub
    from .ears import listen
    STATE["enabled"] = True
    wake = None
    try:
        from .wake import Wake
        wake = Wake()
        STATE["wake"] = wake.phrase
    except Exception as e:
        STATE["error"] = f"wake word unavailable: {e}"[:200]
    while True:
        s = config.load_settings()
        active = s.get("wake_word", True) and not s.get("meeting_mode") and time.time() >= s.get("paused_until", 0)
        src = audio_hub.ensure_source()
        STATE["source"] = src
        if src is None:
            if _listen_now.is_set():
                _listen_now.clear()
                _not_heard("mic")
            set_state("idle", level=0.0, error="mic: " + (audio_hub.STATS.get("local_error") or "no audio"))
            time.sleep(1.0)
            continue
        if (STATE.get("error") or "").startswith("mic:"):
            STATE["error"] = None   # audio is flowing again
        try:
            triggered = _listen_now.is_set()
            if not triggered and active and wake is not None:
                with audio_hub.Sub(1280) as sub:
                    wake.reset()
                    while not _listen_now.is_set():
                        x = sub.read(timeout=2.0)
                        if x is None:
                            break
                        STATE["level"] = min(1.0, float(np.sqrt(np.mean(x ** 2))) * 12)
                        sc = wake.score(x)
                        if sc >= wake.threshold:
                            db.emit("wake", {"score": round(sc, 3), "phrase": wake.phrase})
                            STATE["wake_hits"] = STATE.get("wake_hits", 0) + 1
                            triggered = True
                            break
                        s2 = config.load_settings()
                        if not s2.get("wake_word", True) or s2.get("meeting_mode"):
                            break
            elif not triggered:
                time.sleep(0.3)
                continue
            if not (triggered or _listen_now.is_set()):
                continue
            _listen_now.clear()
            _stop_listen.clear()
            set_state("listening", transcript="", reply="", error="")
            db.emit("voice", {"state": "listening"})
            _early.clear()
            audio, why = listen(level_cb=_level, stop_flag=_stop_listen, early_cb=_early_cb)
            if audio is None:
                if why != "stopped":
                    _not_heard(why)
                else:
                    set_state("idle", level=0.0)
                continue
            _handle_utterance(audio, time.perf_counter(), dict(_early))
        except Exception as e:
            STATE["error"] = str(e)[:200]
            set_state("idle", level=0.0)
            time.sleep(1)


def start_background() -> None:
    """Called from the server lifespan. Starts the always-on wake loop."""
    global _loop
    _loop = asyncio.get_running_loop()
    threading.Thread(target=_run, name="voice-loop", daemon=True).start()
