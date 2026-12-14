"""SUNDAY Telegram bot — long polling (no open ports), allow-listed to ONE user id.

Talks to core over 127.0.0.1 with the local token. Accepts text, voice notes (transcribed by core),
photos (OCR) and files (text extracted). Photos/files/forwards are UNTRUSTED data (guard.py):
any action they lead to needs an explicit Yes/No.

Run: core/.venv/bin/python telegram/bot.py
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import sys
import time
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from sunday import config, db, secrets  # noqa: E402
from sunday.secrets import redact  # noqa: E402

API = "https://api.telegram.org"
CORE = f"http://{config.HOST}:{config.PORT}"
NOTIFY_KINDS = {"timer", "reminder", "battery", "download", "notify", "approval", "approval_done",
                "briefing", "call", "site_down", "task_done"}
log = logging.getLogger("sunday.telegram")


def allowed_user() -> int | None:
    v = secrets.get("TELEGRAM_USER_ID")
    try:
        return int(v) if v else None
    except ValueError:
        return None


def is_allowed(user_id: int | None, allow: int | None) -> bool:
    """The allow-list check. Exactly one id; anything else (incl. None) is rejected."""
    return allow is not None and user_id is not None and int(user_id) == int(allow)


class Bot:
    def __init__(self, token: str, allow: int | None) -> None:
        self.token = token
        self.allow = allow
        self.base = f"{API}/bot{token}"
        self.http = httpx.AsyncClient(timeout=httpx.Timeout(70, connect=10))
        self.core_token = config.TOKEN_PATH.read_text().strip()
        self.core = httpx.AsyncClient(base_url=CORE, timeout=httpx.Timeout(200, connect=5),
                                      headers={"Authorization": f"Bearer {self.core_token}"})
        self.offset = int(db.kv_get("telegram_offset", 0) or 0)
        self.reply_voice = False

    # ---------- Telegram API ----------
    async def call(self, method: str, **params):
        files = params.pop("_files", None)
        r = await self.http.post(f"{self.base}/{method}", data=params if files else None,
                                 json=None if files else params, files=files)
        data = r.json()
        if not data.get("ok"):
            log.warning(redact(f"{method} failed: {data.get('description')}"))
        return data.get("result")

    async def send(self, text: str, **kw):
        if not self.allow:
            return None
        text = text[:4000] or "…"
        return await self.call("sendMessage", chat_id=self.allow, text=text, **kw)

    async def edit(self, msg_id: int, text: str, **kw):
        return await self.call("editMessageText", chat_id=self.allow, message_id=msg_id, text=text[:4000] or "…", **kw)

    async def download(self, file_id: str, max_bytes: int = 20_000_000) -> bytes:
        f = await self.call("getFile", file_id=file_id)
        if not f or f.get("file_size", 0) > max_bytes:
            raise ValueError("file too large")
        r = await self.http.get(f"{API}/file/bot{self.token}/{f['file_path']}")
        return r.content

    # ---------- core ----------
    async def ask_stream(self, text: str, untrusted: list | None = None) -> None:
        """Stream the reply into one Telegram message (edit as tokens arrive)."""
        await self.call("sendChatAction", chat_id=self.allow, action="typing")
        body = {"text": text, "session": "telegram", "origin": "telegram", "untrusted": untrusted}
        msg_id, buf, last_edit, meta, done, approvals, files = None, "", 0.0, {}, {}, [], []
        async with self.core.stream("POST", "/v1/chat", json=body) as r:
            async for line in r.aiter_lines():
                if not line.startswith("data: "):
                    continue
                ev = json.loads(line[6:])
                t = ev.get("type")
                if t == "token":
                    buf += ev["text"]
                    if msg_id is None and len(buf.strip()) >= 12:
                        m = await self.send(buf)
                        msg_id = m and m["message_id"]
                        last_edit = time.time()
                    elif msg_id and time.time() - last_edit > 0.9:
                        await self.edit(msg_id, buf)
                        last_edit = time.time()
                elif t == "meta":
                    meta.update(ev)
                elif t == "approval":
                    approvals.append(ev)
                elif t == "action" and ev.get("file") and not ev.get("private"):
                    files.append(ev["file"])
                elif t == "done":
                    done = ev
        src = done.get("source", "Local")
        footer = f"\n\n— {src} · {done.get('total_ms', 0)} ms"
        final = (buf.strip() or "Done.") + footer
        if msg_id:
            await self.edit(msg_id, final)
        else:
            await self.send(final)
        for ap in approvals:
            await self.send_approval(ap)
        for f in files:
            await self.send_file(f)
        if self.reply_voice and buf.strip():
            await self.send_voice(buf)

    async def send_approval(self, ap: dict) -> None:
        kb = {"inline_keyboard": [[{"text": "✅ Haan", "callback_data": f"ap:{ap['id']}:y"},
                                   {"text": "❌ Nahi", "callback_data": f"ap:{ap['id']}:n"}]]}
        await self.send(f"⚠️ Approve?\n{ap['summary']}\n\nWhy: {ap.get('reason', '')}", reply_markup=kb)

    async def send_voice(self, text: str) -> None:
        try:
            r = await self.core.post("/v1/tts", json={"text": text[:1500], "format": "ogg"})
            if r.status_code == 200:
                await self.call("sendVoice", chat_id=str(self.allow), _files={"voice": ("reply.ogg", r.content, "audio/ogg")})
        except Exception as e:
            log.warning(f"voice reply failed: {type(e).__name__}")

    async def send_file(self, path: str) -> None:
        p = Path(path)
        home = Path.home().resolve()
        if not p.exists() or home not in p.resolve().parents or p.stat().st_size > 45_000_000:
            return
        await self.call("sendDocument", chat_id=str(self.allow), _files={"document": (p.name, p.read_bytes())})

    # ---------- updates ----------
    async def handle_update(self, u: dict) -> None:
        if "callback_query" in u:
            return await self.on_callback(u["callback_query"])
        msg = u.get("message") or u.get("edited_message")
        if not msg:
            return
        user = msg.get("from") or {}
        uid = user.get("id")
        if not is_allowed(uid, self.allow):
            db.x("INSERT INTO ignored_senders(ts,user_id,username,kind) VALUES (?,?,?,?)",
                 (time.time(), str(uid), str(user.get("username", ""))[:64], "message"))
            log.info(f"ignored message from non-allowed user {uid}")
            if self.allow is None and msg.get("text", "").startswith("/start"):
                # setup mode only (no allow-list configured yet): tell the sender their id
                await self.call("sendMessage", chat_id=msg["chat"]["id"],
                                text=f"Your Telegram user ID is {uid}. Store it with:\n"
                                     "cd ~/Desktop/SUNDAY/core && uv run python -m sunday.secrets set TELEGRAM_USER_ID")
            return
        if msg.get("chat", {}).get("type") != "private":
            return
        try:
            await self.on_message(msg)
        except Exception as e:
            log.exception("handler failed")
            await self.send(f"⚠️ {redact(str(e))[:200]}")

    async def on_message(self, msg: dict) -> None:
        text = (msg.get("text") or msg.get("caption") or "").strip()
        untrusted: list = []
        self.reply_voice = False
        if msg.get("forward_origin") or msg.get("forward_from") or msg.get("forward_date"):
            untrusted.append(["telegram_forward", text])
            text = "Chandan forwarded this message. Summarise it briefly."
        if text.startswith("/"):
            return await self.on_command(text)
        if msg.get("voice") or msg.get("audio"):
            v = msg.get("voice") or msg.get("audio")
            await self.call("sendChatAction", chat_id=self.allow, action="typing")
            data = await self.download(v["file_id"])
            r = await self.core.post("/v1/stt", content=data, headers={"content-type": "audio/ogg"})
            text = r.json().get("text", "").strip()
            if not text:
                return await self.send("Samajh nahi aaya — dobara bolo?")
            await self.send(f"🎙 “{text}”")
            self.reply_voice = True
        elif msg.get("photo"):
            data = await self.download(msg["photo"][-1]["file_id"])
            ocr = (await self.core.post("/v1/ocr", content=data)).json().get("text", "")
            untrusted.append(["telegram_file", ocr or "(no text found in the photo)"])
            text = text or "What's in this photo? Summarise the text in it."
        elif msg.get("document"):
            d = msg["document"]
            data = await self.download(d["file_id"])
            untrusted.append(["telegram_file", self.extract_text(d.get("file_name", ""), data)])
            text = text or f"Summarise this file ({d.get('file_name', 'file')})."
        if not text:
            return
        await self.ask_stream(text, untrusted or None)

    @staticmethod
    def extract_text(name: str, data: bytes) -> str:
        if name.lower().endswith(".pdf"):
            import io

            from pypdf import PdfReader
            r = PdfReader(io.BytesIO(data))
            return "\n".join((p.extract_text() or "") for p in r.pages[:30])[:20000]
        try:
            return data.decode("utf-8", errors="ignore")[:20000]
        except Exception:
            return "(binary file)"

    async def on_command(self, text: str) -> None:
        cmd = text.split()[0].lower().split("@")[0]
        if cmd == "/start":
            await self.send("Sunday here, Chandan. Text or send a voice note. /stop cancels everything, /status for health.")
        elif cmd == "/stop":
            r = (await self.core.post("/v1/stop", headers={"x-sunday-origin": "telegram"})).json()
            await self.send(f"⏹ Stopped. Cancelled {r.get('approvals', 0)} pending approvals.")
        elif cmd == "/status":
            s = (await self.core.get("/v1/status")).json()
            b = s["brain"]
            await self.send(f"Brain: {'✓' if b.get('up') else '✗'} {b.get('model')}\nClaude: {'✓' if s['claude'].get('available') else '✗'}\n"
                            f"Battery: {s['power'].get('battery')}%\nMeeting mode: {s['meeting_mode']}\nPending approvals: {s['pending_approvals']}")
        elif cmd == "/pending":
            aps = (await self.core.get("/v1/approvals")).json()
            if not aps:
                await self.send("No pending approvals.")
            for ap in aps:
                await self.send_approval(ap)
        elif cmd == "/meeting":
            await self.ask_stream("meeting mode on")
        else:
            await self.ask_stream(text.lstrip("/"))

    async def on_callback(self, cq: dict) -> None:
        uid = (cq.get("from") or {}).get("id")
        if not is_allowed(uid, self.allow):
            db.x("INSERT INTO ignored_senders(ts,user_id,username,kind) VALUES (?,?,?,?)",
                 (time.time(), str(uid), "", "callback"))
            return
        m = re.fullmatch(r"ap:([\w-]{1,32}):([yn])", cq.get("data", ""))
        if not m:
            return
        r = (await self.core.post(f"/v1/approvals/{m.group(1)}", json={"approve": m.group(2) == "y", "by": "telegram"})).json()
        await self.call("answerCallbackQuery", callback_query_id=cq["id"], text="OK" if r.get("ok") else r.get("error", ""))
        text = ("✅ " + r.get("text", "Done.")) if r.get("approved") else ("❌ Cancelled." if r.get("ok") else f"⚠️ {r.get('error')}")
        await self.edit(cq["message"]["message_id"], cq["message"].get("text", "") + "\n\n" + text)

    # ---------- loops ----------
    async def poll_loop(self) -> None:
        while True:
            try:
                ups = await self.call("getUpdates", offset=self.offset, timeout=50,
                                      allowed_updates=["message", "callback_query"])
                db.kv_set("telegram_last_poll", time.time())
                for u in ups or []:
                    self.offset = u["update_id"] + 1
                    db.kv_set("telegram_offset", self.offset)
                    asyncio.create_task(self.handle_update(u))
            except Exception as e:
                log.warning(f"poll error: {type(e).__name__}")
                await asyncio.sleep(3)

    async def events_loop(self) -> None:
        """Push notifications from core (timers, reminders, approvals from the Mac, alerts)."""
        while True:
            try:
                rows = db.q("SELECT id, kind, payload FROM events WHERE tg_sent=0 AND id>? ORDER BY id LIMIT 50",
                            (int(db.kv_get("telegram_events_cursor", 0) or 0),))
                for r in rows:
                    db.x("UPDATE events SET tg_sent=1 WHERE id=?", (r["id"],))
                    db.kv_set("telegram_events_cursor", r["id"])
                    p = json.loads(r["payload"])
                    if r["kind"] not in NOTIFY_KINDS:
                        continue
                    if r["kind"] == "approval":
                        if p.get("origin") != "telegram":  # telegram-originated ones are sent inline already
                            await self.send_approval(p)
                    elif r["kind"] == "approval_done":
                        continue
                    else:
                        await self.send(f"{p.get('title', r['kind'])}\n{p.get('body', '')}".strip())
            except Exception as e:
                log.warning(f"events error: {type(e).__name__}")
            await asyncio.sleep(1)


async def amain() -> None:
    config.ensure_dirs()
    h = TimedRotatingFileHandler(config.LOG_DIR / "telegram.log", when="midnight", backupCount=30)
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(h)
    log.setLevel(logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)  # httpx logs URLs, which contain the bot token
    token = secrets.get("TELEGRAM_BOT_TOKEN")
    if not token:
        log.info("TELEGRAM_BOT_TOKEN not set — sleeping (see MORNING.md)")
        while not secrets.get("TELEGRAM_BOT_TOKEN"):
            await asyncio.sleep(60)
        token = secrets.get("TELEGRAM_BOT_TOKEN")
    # skip anything queued before startup so we don't replay old notifications
    m = db.q("SELECT max(id) AS m FROM events")[0]["m"] or 0
    if not db.kv_get("telegram_events_cursor"):
        db.kv_set("telegram_events_cursor", m)
    bot = Bot(token, allowed_user())
    log.info(f"telegram bot up; allow-list {'set' if bot.allow else 'EMPTY (setup mode)'}")
    await asyncio.gather(bot.poll_loop(), bot.events_loop())


def main() -> None:
    asyncio.run(amain())


if __name__ == "__main__":
    main()
