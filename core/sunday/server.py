"""SUNDAY core API. Binds 127.0.0.1 only. Every /v1 route needs the local bearer token.

Defenses: token (constant-time compare), Host-header allow-list (DNS rebinding), strict CORS
(Tauri origins only), pydantic input validation, request size limits, no secrets in logs.
"""
from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
import secrets as pysecrets
import time
from contextlib import asynccontextmanager
from logging.handlers import TimedRotatingFileHandler
from typing import Any, Literal

import uvicorn
from fastapi import WebSocket, WebSocketDisconnect, Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import (approvals, brain, claude_bridge, config, control, db, engine, learning, memory,
               routines, scheduler)
from .context import Ctx
from .guard import Turn
from .secrets import redact
from .skillkit import REGISTRY, fast_match, load_all

log = logging.getLogger("sunday")
ALLOWED_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
                   "http://localhost:1420", "http://127.0.0.1:1420"]


def load_token() -> str:
    config.ensure_dirs()
    if config.TOKEN_PATH.exists():
        t = config.TOKEN_PATH.read_text().strip()
        if len(t) >= 32:
            return t
    t = pysecrets.token_urlsafe(32)
    config.TOKEN_PATH.write_text(t)
    os.chmod(config.TOKEN_PATH, 0o600)
    return t


TOKEN = load_token()
EXTRA_HOSTS: set[str] = set()  # Tailscale address added at startup when enabled


def auth(request: Request) -> None:
    h = request.headers.get("authorization", "")
    tok = h[7:] if h.lower().startswith("bearer ") else request.headers.get("x-sunday-token", "")
    if not tok or not hmac.compare_digest(tok, TOKEN):
        raise HTTPException(401, "bad token")


def _setup_logging() -> None:
    config.ensure_dirs()
    h = TimedRotatingFileHandler(config.LOG_DIR / "core.log", when="midnight", backupCount=30)
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))

    class Redact(logging.Filter):
        def filter(self, rec: logging.LogRecord) -> bool:
            rec.msg = redact(str(rec.msg))
            return True

    h.addFilter(Redact())
    log.addHandler(h)
    log.setLevel(logging.INFO)


@asynccontextmanager
async def lifespan(app: FastAPI):
    _setup_logging()
    load_all()
    routines.seed()
    db.conn()
    model = control.brain_model()
    control.track(asyncio.create_task(engine.prime()))

    def _warm_voice() -> None:
        # first MLX TTS / Whisper use costs 15-30 s (model + spaCy load); pay it at startup, not on his first question
        try:
            from . import ears, voice
            voice.synth("ready")
            ears.warm()
        except Exception as e:
            log.warning("voice warm-up failed: %s", type(e).__name__)
    control.track(asyncio.create_task(asyncio.to_thread(_warm_voice)))
    control.track(asyncio.create_task(claude_bridge.status()))
    sched = asyncio.create_task(scheduler.loop())
    try:
        from . import voice_loop
        voice_loop.start_background()
    except Exception as e:  # voice is optional; core must run without it
        log.info(f"voice loop not started: {e}")
    log.info(f"core up; {len(REGISTRY)} skills; model {model}")
    yield
    sched.cancel()


app = FastAPI(title="SUNDAY core", version="2.0", lifespan=lifespan, docs_url=None, redoc_url=None,
              openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_credentials=False,
                   allow_methods=["GET", "POST", "PATCH", "DELETE"],
                   allow_headers=["authorization", "content-type", "x-sunday-token"])


@app.middleware("http")
async def guard_host(request: Request, call_next):
    # Remote access goes only through `tailscale serve` (core itself stays on 127.0.0.1). Tailscale adds
    # Tailscale-User-Login; it must be on the remote_allow list, and only the plain endpoints are exposed.
    tsu = request.headers.get("tailscale-user-login")
    if tsu is not None:
        allow = [a.lower() for a in config.load_settings().get("remote_allow", [])]
        if tsu.lower() not in allow:
            return JSONResponse({"error": "not allowed"}, status_code=403)
        if request.url.path not in ("/health", "/v1/ask", "/v1/approvals") and not request.url.path.startswith("/v1/approvals/"):
            return JSONResponse({"error": "not available remotely"}, status_code=403)
    host = (request.headers.get("host") or "").split(":")[0]
    if host not in ("127.0.0.1", "localhost", *EXTRA_HOSTS) and not (tsu and host.endswith(".ts.net")):
        return JSONResponse({"error": "bad host"}, status_code=421)
    cl = request.headers.get("content-length")
    if cl and int(cl) > 30_000_000:
        return JSONResponse({"error": "too large"}, status_code=413)
    return await call_next(request)


@app.get("/health")
async def health() -> dict:
    return {"ok": True, "name": "sunday", "version": "2.0"}


# ---------------- chat ----------------
class ChatIn(BaseModel):
    text: str = Field(..., max_length=4000)
    session: str = Field("default", max_length=64, pattern=r"^[\w.-]+$")
    brain: Literal["auto", "local", "claude"] | None = None
    voice: bool = False
    origin: Literal["local", "telegram", "voice", "shortcut", "app"] = "app"
    untrusted: list[tuple[str, str]] | None = None
    speaker_ok: bool = True


def _sse(ev: dict) -> bytes:
    return f"data: {json.dumps(ev, ensure_ascii=False)}\n\n".encode()


@app.post("/v1/chat", dependencies=[Depends(auth)])
async def chat(body: ChatIn):
    q: asyncio.Queue = asyncio.Queue()

    async def produce():
        try:
            async for ev in engine.handle(body.text, session=body.session, origin=body.origin,
                                          brain_mode=body.brain, voice=body.voice,
                                          speaker_ok=body.speaker_ok, untrusted=body.untrusted):
                await q.put(ev)
                if ev["type"] == "token" and body.voice:
                    from . import voice_loop
                    voice_loop.feed_tts(ev["text"])
            if body.voice:
                from . import voice_loop
                voice_loop.flush_tts()
        except asyncio.CancelledError:
            await q.put({"type": "done", "source": "Local", "route": "cancelled"})
        except Exception as e:
            log.exception("chat failed")
            await q.put({"type": "error", "error": redact(str(e))[:200]})
            await q.put({"type": "done", "source": "Local", "route": "error"})
        finally:
            await q.put(None)

    task = asyncio.create_task(produce())
    control.track(task)

    async def stream():
        while True:
            ev = await q.get()
            if ev is None:
                break
            yield _sse(ev)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/v1/ask", dependencies=[Depends(auth)])
async def ask(body: ChatIn) -> dict:
    """Non-streaming (iPhone Shortcut, Telegram, tests)."""
    r = await engine.collect(body.text, session=body.session, origin=body.origin, brain_mode=body.brain,
                             voice=False, speaker_ok=body.speaker_ok, untrusted=body.untrusted)
    return {"text": r["text"], "source": r["done"].get("source"), "route": r["done"].get("route"),
            "first_token_ms": r["done"].get("first_token_ms"), "total_ms": r["done"].get("total_ms"),
            "actions": r["actions"], "approvals": r["approvals"]}


@app.post("/v1/stop", dependencies=[Depends(auth)])
async def stop(request: Request) -> dict:
    by = request.headers.get("x-sunday-origin", "app")[:20]
    return control.stop_all(by=by)


# ---------------- events ----------------
@app.get("/v1/events", dependencies=[Depends(auth)])
async def events(after: int = 0, wait: float = 25, kinds: str = "") -> list[dict]:
    """Long-poll: returns events with id > after (waits up to `wait` s)."""
    ks = [k for k in kinds.split(",") if k] if kinds else []
    deadline = time.time() + min(max(wait, 0), 30)
    if after <= 0:
        r = db.q("SELECT max(id) AS m FROM events")
        return [{"id": r[0]["m"] or 0, "kind": "cursor", "payload": {}}]
    while True:
        rows = db.q("SELECT id, ts, kind, payload FROM events WHERE id>? ORDER BY id LIMIT 100", (after,))
        if ks:
            rows = [r for r in rows if r["kind"] in ks]
        if rows or time.time() >= deadline:
            for r in rows:
                r["payload"] = json.loads(r["payload"])
            return rows
        await asyncio.sleep(0.25)


@app.get("/v1/events/stream", dependencies=[Depends(auth)])
async def events_stream(after: int = 0):
    async def gen():
        last = after or (db.q("SELECT max(id) AS m FROM events")[0]["m"] or 0)
        while True:
            rows = db.q("SELECT id, ts, kind, payload FROM events WHERE id>? ORDER BY id LIMIT 100", (last,))
            for r in rows:
                last = r["id"]
                r["payload"] = json.loads(r["payload"])
                yield _sse(r)
            if not rows:
                yield b": ping\n\n"
            await asyncio.sleep(0.2 if rows else 1.0)
    return StreamingResponse(gen(), media_type="text/event-stream")


# ---------------- approvals / activity ----------------
class Decide(BaseModel):
    approve: bool
    by: Literal["app", "telegram", "voice", "cli"] = "app"


@app.get("/v1/approvals", dependencies=[Depends(auth)])
async def list_approvals() -> list[dict]:
    return approvals.pending()


@app.post("/v1/approvals/{aid}", dependencies=[Depends(auth)])
async def decide(aid: str, body: Decide) -> dict:
    if not aid.replace("-", "").replace("_", "").isalnum() or len(aid) > 32:
        raise HTTPException(400, "bad id")
    return await asyncio.to_thread(approvals.decide, aid, body.approve, body.by)


@app.get("/v1/activity", dependencies=[Depends(auth)])
async def activity(limit: int = 50) -> list[dict]:
    return approvals.activity(min(max(limit, 1), 500))


@app.post("/v1/actions/{action_id}/undo", dependencies=[Depends(auth)])
async def undo(action_id: int) -> dict:
    res = await asyncio.to_thread(approvals.undo, action_id, Ctx(Turn(origin="app")))
    return {"ok": res.ok, "text": res.text}


# ---------------- memory ----------------
class FactIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=500)
    kind: Literal["fact", "preference"] | None = None


@app.get("/v1/memory", dependencies=[Depends(auth)])
async def mem_list() -> dict:
    return {"facts": memory.list_all(), "summaries": memory.summaries()}


@app.post("/v1/memory", dependencies=[Depends(auth)])
async def mem_add(f: FactIn) -> dict:
    return {"id": memory.add(f.text, f.kind)}


@app.patch("/v1/memory/{fid}", dependencies=[Depends(auth)])
async def mem_edit(fid: int, f: FactIn) -> dict:
    return {"ok": memory.edit(fid, f.text)}


@app.delete("/v1/memory/{fid}", dependencies=[Depends(auth)])
async def mem_forget(fid: int) -> dict:
    return {"ok": memory.forget(fid)}


# ---------------- settings / status / skills ----------------
@app.get("/v1/settings", dependencies=[Depends(auth)])
async def get_settings() -> dict:
    return config.load_settings()


@app.patch("/v1/settings", dependencies=[Depends(auth)])
async def patch_settings(patch: dict[str, Any]) -> dict:
    try:
        s = config.save_settings(patch)
    except (KeyError, TypeError) as e:
        raise HTTPException(400, str(e))
    db.emit("settings", {k: patch[k] for k in patch})
    if "model" in patch:
        control.track(asyncio.create_task(brain.warm(patch["model"])))
    return s


@app.get("/v1/status", dependencies=[Depends(auth)])
async def status() -> dict:
    s = config.load_settings()
    from . import secrets
    return {"brain": await brain.status(control.brain_model()),
            "claude": claude_bridge.cached_status(),
            "telegram": {"configured": bool(secrets.get("TELEGRAM_BOT_TOKEN") and secrets.get("TELEGRAM_USER_ID")),
                         "last_seen": db.kv_get("telegram_last_poll", 0)},
            "power": control.power(), "low_power": control.low_power(),
            "meeting_mode": s["meeting_mode"], "paused_until": s["paused_until"],
            "pending_approvals": len(approvals.pending()), "skills": len(REGISTRY)}


@app.get("/v1/skills", dependencies=[Depends(auth)])
async def skills_list() -> list[dict]:
    load_all()
    return [{"name": s.name, "category": s.category, "description": s.description, "examples": s.examples,
             "level": s.level, "status": s.status, "note": s.note} for s in sorted(REGISTRY.values(), key=lambda s: (s.category, s.name))]


@app.get("/v1/claude/status", dependencies=[Depends(auth)])
async def claude_status(force: bool = False) -> dict:
    return await claude_bridge.status(force)


@app.get("/v1/claude/answers", dependencies=[Depends(auth)])
async def claude_answers() -> list[dict]:
    return db.q("SELECT id, ts, question, answer, ms FROM claude_answers ORDER BY id DESC LIMIT 50")


# ---------------- routines / learning ----------------
class RoutineIn(BaseModel):
    name: str = Field(..., max_length=60)
    steps: list[dict[str, Any]] = Field(..., max_length=15)
    triggers: list[str] | None = None


@app.get("/v1/routines", dependencies=[Depends(auth)])
async def routines_list() -> list[dict]:
    return routines.all_routines()


@app.post("/v1/routines", dependencies=[Depends(auth)])
async def routines_save(r: RoutineIn) -> dict:
    for s in r.steps:
        if s.get("skill") not in REGISTRY:
            raise HTTPException(400, f"unknown skill {s.get('skill')}")
    return {"id": routines.save(r.name, r.steps, r.triggers)}


@app.delete("/v1/routines/{rid}", dependencies=[Depends(auth)])
async def routines_delete(rid: int) -> dict:
    return {"ok": routines.delete(rid)}


@app.get("/v1/route", dependencies=[Depends(auth)])
async def route_preview(text: str) -> dict:
    """Dashboard routine editor: which skill a spoken step maps to (nothing is run)."""
    m = fast_match(text[:300])
    return {"skill": m.skill.name, "args": m.args, "level": m.skill.level} if m else {"skill": None}


@app.get("/v1/life", dependencies=[Depends(auth)])
async def life() -> dict:
    import time as _t
    from datetime import datetime as _dt
    from skills.personal.habits import streak
    now = _t.time()
    exp = db.q("SELECT category, SUM(amount) s FROM expenses WHERE ts>=? GROUP BY category ORDER BY s DESC", (now - 30 * 86400,))
    habits = [{"habit": r["habit"], "week": r["c"], "streak": streak(r["habit"])}
              for r in db.q("SELECT habit, COUNT(*) c FROM habits WHERE ts>=? GROUP BY habit ORDER BY c DESC", (now - 7 * 86400,))]
    return {"expenses": exp, "expenses_total": sum(r["s"] for r in exp), "habits": habits,
            "journal_count": db.q("SELECT COUNT(*) c FROM journal")[0]["c"],
            "flashcards_due": db.q("SELECT COUNT(*) c FROM flashcards WHERE due<=?", (now,))[0]["c"],
            "flashcards_total": db.q("SELECT COUNT(*) c FROM flashcards")[0]["c"],
            "timetable_today": db.q("SELECT start, end, subject, room FROM timetable WHERE weekday=? ORDER BY start", (_dt.now().weekday(),)),
            "deadlines": db.q("SELECT title, due FROM deadlines WHERE done=0 AND due>? ORDER BY due LIMIT 6", (now - 86400,))}


@app.get("/v1/learned", dependencies=[Depends(auth)])
async def learned() -> dict:
    return {"patterns": learning.learned_list(), "prefs": learning.prefs_list()}


@app.delete("/v1/learned/{lid}", dependencies=[Depends(auth)])
async def learned_del(lid: int) -> dict:
    learning.learned_remove(lid)
    return {"ok": True}


@app.delete("/v1/prefs/{key}", dependencies=[Depends(auth)])
async def pref_del(key: str) -> dict:
    learning.pref_forget(key[:40])
    return {"ok": True}


# ---------------- voice ----------------
@app.get("/v1/voice/state", dependencies=[Depends(auth)])
async def voice_state() -> dict:
    from . import voice_loop
    return voice_loop.STATE


@app.get("/v1/voice/stream", dependencies=[Depends(auth)])
async def voice_stream():
    from . import voice_loop

    async def gen():
        while True:
            yield _sse({k: voice_loop.STATE[k] for k in ("state", "level", "transcript", "reply", "error")})
            await asyncio.sleep(0.05)
    return StreamingResponse(gen(), media_type="text/event-stream")


@app.post("/v1/voice/listen", dependencies=[Depends(auth)])
async def voice_listen() -> dict:
    from . import voice_loop
    if config.load_settings().get("meeting_mode"):
        return {"ok": False, "error": "meeting mode"}
    voice_loop.listen_once()
    return {"ok": True}


class SpeakIn(BaseModel):
    text: str = Field(..., max_length=2000)
    voice: str | None = Field(None, max_length=20, pattern=r"^[a-z]{2}_[a-z]+$")
    format: Literal["wav", "ogg", "play"] = "play"


@app.post("/v1/tts", dependencies=[Depends(auth)])
async def tts(body: SpeakIn):
    from fastapi import Response

    from . import voice
    samples = await asyncio.to_thread(voice.synth, voice.clean_for_speech(body.text), body.voice)
    if body.format == "play":
        import sounddevice as sd
        await asyncio.to_thread(lambda: (sd.play(samples, voice.SR), sd.wait()))
        return {"ok": True}
    data = await asyncio.to_thread(voice.to_ogg_opus if body.format == "ogg" else voice.to_wav, samples)
    return Response(data, media_type="audio/ogg" if body.format == "ogg" else "audio/wav")


@app.post("/v1/stt", dependencies=[Depends(auth)])
async def stt(request: Request) -> dict:
    """Body: raw audio bytes (ogg/m4a/wav). Never stored."""
    from . import ears
    data = await request.body()
    if not data or len(data) > 25_000_000:
        raise HTTPException(400, "bad audio")
    suffix = {"audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/wav": ".wav"}.get(
        request.headers.get("content-type", ""), ".ogg")
    return await asyncio.to_thread(ears.transcribe_bytes, data, suffix)


@app.post("/v1/ocr", dependencies=[Depends(auth)])
async def ocr(request: Request) -> dict:
    """Body: image bytes. Returns text (treat as UNTRUSTED)."""
    import tempfile
    from pathlib import Path

    from skills.screen.read_screen import ocr_image
    data = await request.body()
    if not data or len(data) > 20_000_000:
        raise HTTPException(400, "bad image")
    fd, tmp = tempfile.mkstemp(suffix=".img", dir=config.TMP_DIR)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        text = await asyncio.to_thread(ocr_image, tmp)
    finally:
        Path(tmp).unlink(missing_ok=True)
    return {"text": text[:20000]}


# ---------------- today (dashboard) ----------------
@app.get("/v1/today", dependencies=[Depends(auth)])
async def today() -> dict:
    import datetime as dt
    start = dt.datetime.combine(dt.date.today(), dt.time()).timestamp()
    return {"activity": approvals.activity(30, since=start), "approvals": approvals.pending(),
            "calls": db.q("SELECT * FROM calls WHERE ts>=? ORDER BY ts DESC", (start,)),
            "briefing": db.kv_get("briefing_today", None)}


@app.get("/v1/doctor", dependencies=[Depends(auth)])
async def doctor_report() -> list[dict]:
    from . import doctor
    return await asyncio.to_thread(lambda: doctor.quick() + doctor.permissions())


@app.get("/v1/voices", dependencies=[Depends(auth)])
async def voices() -> list[dict]:
    from . import voice
    return [{"id": k, "label": v[0], "lang": v[1]} for k, v in voice.VOICES.items()]


@app.websocket("/v1/audio")
async def audio_ws(ws: WebSocket) -> None:
    """Mic stream from Sunday.app: binary frames of 16 kHz mono int16 PCM. Token in the header;
    browsers can't set that header, and any web Origin is refused."""
    from . import audio_hub
    h = ws.headers.get("authorization", "")
    tok = h[7:] if h.lower().startswith("bearer ") else ws.headers.get("x-sunday-token", "")
    origin = ws.headers.get("origin")
    host = (ws.headers.get("host") or "").split(":")[0]
    if (not tok or not hmac.compare_digest(tok, TOKEN) or (origin and origin not in ALLOWED_ORIGINS)
            or host not in ("127.0.0.1", "localhost")):
        await ws.close(code=1008)
        return
    src = "test" if ws.headers.get("x-sunday-source") == "test" else "app"
    await ws.accept()
    try:
        while True:
            b = await ws.receive_bytes()
            if b and len(b) <= 64000:
                audio_hub.push_pcm16(b, src)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass


@app.get("/v1/mic/test", dependencies=[Depends(auth)])
async def mic_test() -> dict:
    from . import doctor
    return await asyncio.to_thread(doctor.mic_check)


@app.get("/v1/voiceid", dependencies=[Depends(auth)])
async def voiceid_state() -> dict:
    from . import voiceid
    return {"enrolled": voiceid.enrolled(), "enabled": bool(config.load_settings().get("voice_id"))}


@app.post("/v1/voiceid/enroll", dependencies=[Depends(auth)])
async def voiceid_enroll() -> dict:
    """Record 3 short phrases from the Mac mic (the app shows what to say) and save the voiceprint."""
    from . import ears, voiceid
    clips = []
    for _ in range(3):
        db.emit("voice", {"state": "enroll", "n": len(clips) + 1})
        clips.append(await asyncio.to_thread(ears.record_utterance, 8))
    try:
        n = await asyncio.to_thread(voiceid.enroll, clips)
    except ValueError as e:
        raise HTTPException(400, str(e))
    config.save_settings({"voice_id": True})
    return {"ok": True, "clips": n}


@app.delete("/v1/voiceid", dependencies=[Depends(auth)])
async def voiceid_forget() -> dict:
    from . import voiceid
    voiceid.forget()
    config.save_settings({"voice_id": False})
    return {"ok": True}


@app.get("/v1/briefing", dependencies=[Depends(auth)])
async def briefing_ep() -> dict:
    """Morning briefing: date, weather, calendar, deadlines. Failing parts are skipped."""
    from . import briefing
    return {"text": await asyncio.to_thread(briefing.morning)}


def main() -> None:
    uvicorn.run("sunday.server:app", host=config.HOST, port=config.PORT, log_level="warning",
                access_log=False, workers=1)


if __name__ == "__main__":
    main()
