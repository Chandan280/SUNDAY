import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "telegram"))
import bot as tg  # noqa: E402

from sunday import db  # noqa: E402


def test_is_allowed():
    assert tg.is_allowed(123, 123)
    assert not tg.is_allowed(124, 123)
    assert not tg.is_allowed(None, 123)
    assert not tg.is_allowed(123, None)  # empty allow-list rejects everyone


class FakeBot(tg.Bot):
    def __init__(self, allow):
        self.allow = allow
        self.sent = []
        self.handled = []

    async def call(self, method, **p):
        self.sent.append((method, p))

    async def on_message(self, msg):
        self.handled.append(msg)

    async def on_callback_inner(self, cq):
        pass


def _msg(uid, text="volume 0", chat="private"):
    return {"update_id": 1, "message": {"from": {"id": uid, "username": "x"}, "chat": {"id": uid, "type": chat}, "text": text}}


def test_stranger_ignored_and_logged():
    b = FakeBot(111)
    asyncio.run(b.handle_update(_msg(999)))
    assert b.handled == [] and b.sent == []
    assert db.q("SELECT user_id FROM ignored_senders")[0]["user_id"] == "999"


def test_owner_handled():
    b = FakeBot(111)
    asyncio.run(b.handle_update(_msg(111)))
    assert len(b.handled) == 1


def test_group_chat_ignored_even_for_owner():
    b = FakeBot(111)
    asyncio.run(b.handle_update(_msg(111, chat="group")))
    assert b.handled == []


def test_stranger_callback_ignored():
    b = FakeBot(111)
    asyncio.run(b.handle_update({"callback_query": {"id": "1", "from": {"id": 5}, "data": "ap:abc:y", "message": {"message_id": 1}}}))
    assert b.sent == []


def test_setup_mode_reveals_only_own_id():
    b = FakeBot(None)
    asyncio.run(b.handle_update(_msg(777, "/start")))
    assert b.handled == [] and "777" in b.sent[0][1]["text"]
