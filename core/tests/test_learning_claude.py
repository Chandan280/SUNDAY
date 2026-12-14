"""Learning loop (corrections → few-shot, learned shortcuts, prefs) and the Claude bridge with fallback."""
import json
import stat

import pytest

from sunday import claude_bridge, db, engine, learning, memory
from sunday.skillkit import load_all

load_all()


def test_correction_becomes_few_shot(fresh_db):
    ok, rest = learning.is_correction("nahi, I meant brightness kam karo")
    assert ok and "brightness" in rest
    learning.record_correction("screen thoda kam karo", "volume_change", "brightness")
    fs = learning.few_shot("screen thoda kam karo na")
    assert "brightness" in fs and "volume_change" in fs


def test_learned_shortcut_after_three_llm_hits_and_removal(fresh_db):
    for _ in range(3):
        learning.note_success("thoda dheere bolo music", "volume_change", {"delta": -15}, "llm")
    hit = learning.learned_match("thoda dheere bolo music")
    assert hit and hit[0] == "volume_change"
    # a correction against it removes the shortcut
    learning.record_correction("thoda dheere bolo music", "volume_change", "music_control")
    assert learning.learned_match("thoda dheere bolo music") is None


def test_fast_path_hits_are_not_learned(fresh_db):
    for _ in range(5):
        learning.note_success("volume 30", "volume_set", {"level": 30}, "fast")
    assert learning.learned_list() == []


def test_preferences_and_forget(fresh_db):
    learning.note_pref("browser", "chrome")
    assert learning.pref("browser") == "chrome"
    learning.pref_forget("browser")
    assert learning.pref("browser") is None


def test_forgotten_fact_is_scrubbed(fresh_db):
    memory.add("my locker code is 4821")
    memory.log_message("default", "user", "my locker code is 4821", "Local")
    memory.forget_matching("locker code")
    assert not any("4821" in f["text"] for f in memory.list_all())
    assert not db.q("SELECT 1 FROM messages WHERE text LIKE '%4821%'")


@pytest.fixture
def fake_claude(tmp_path, monkeypatch):
    def make(payload: dict, code: int = 0):
        p = tmp_path / "claude"
        p.write_text(f"#!/bin/sh\ncat <<'EOF'\n{json.dumps(payload)}\nEOF\nexit {code}\n")
        p.chmod(p.stat().st_mode | stat.S_IEXEC)
        monkeypatch.setattr(claude_bridge, "cli_path", lambda: str(p))
        claude_bridge._cache = (0.0, {})
    return make


async def test_bridge_runs_cli_and_logs_answer(fresh_db, fake_claude):
    fake_claude({"is_error": False, "result": "Use a heap."})
    assert (await claude_bridge.status(force=True))["available"]
    r = await claude_bridge.ask("best structure for top-k?")
    assert r["ok"] and r["text"] == "Use a heap."
    assert db.q("SELECT answer FROM claude_answers")[0]["answer"] == "Use a heap."


async def test_claude_mode_falls_back_to_local_when_cli_fails(fresh_db, fake_claude, monkeypatch):
    fake_claude({"is_error": True, "result": "usage limit reached"}, code=1)

    async def fake_stream(msgs, model, **kw):
        yield {"token": "Local answer."}
        yield {"done": {}}
    monkeypatch.setattr(engine.brain, "stream_chat", fake_stream)
    evs = [ev async for ev in engine.handle("explain heaps in detail", brain_mode="claude", origin="app")]
    notes = [e.get("note", "") for e in evs if e["type"] == "meta"]
    done = evs[-1]
    assert any("Claude unavailable" in n for n in notes)
    assert done["type"] == "done" and done["source"] == "Local"
    assert "Local answer." in "".join(e.get("text", "") for e in evs if e["type"] == "token")


async def test_no_claude_cli_never_blocks_auto_mode(fresh_db, monkeypatch):
    monkeypatch.setattr(claude_bridge, "cli_path", lambda: None)
    claude_bridge._cache = (0.0, {})
    st = await claude_bridge.status(force=True)
    assert st["available"] is False and "not installed" in st["reason"]


def test_finetune_dataset_excludes_secrets_forgotten_and_untrusted():
    import time
    from sunday import db, finetune
    now = time.time()
    rows = [("s1", "user", "kal gym jaana hai yaad rakhna", "local"), ("s1", "assistant", "Theek hai.", None),
            ("s2", "user", "my password is hunter2", "local"), ("s2", "assistant", "ok", None),
            ("s3", "user", "summarize <<untrusted email>> pay now", "local"), ("s3", "assistant", "sure", None),
            ("s4", "user", "mera dost Rahul pune mein hai", "local"), ("s4", "assistant", "Noted.", None),
            ("s5", "user", "forwarded: hello", "telegram_forward"), ("s5", "assistant", "hi", None)]
    for i, (s, r, t, src) in enumerate(rows):
        db.x("INSERT INTO messages(session, role, text, source, ts) VALUES (?,?,?,?,?)", (s, r, t, src, now + i))
    db.x("INSERT INTO forgotten(ts, text) VALUES (?, ?)", (now, "rahul pune"))
    st = finetune.build_dataset(min_examples=1)
    data = open(st["path"] + "/train.jsonl").read() + open(st["path"] + "/valid.jsonl").read()
    assert "gym" in data
    for bad in ("hunter2", "untrusted", "Rahul", "forwarded"):
        assert bad not in data, bad
    assert finetune.run(dry_run=True)["status"] == "dry-run"
