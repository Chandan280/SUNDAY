"""Behaviour tests for the v2.3 skills (ledger math, streaks, Leitner, safe calculator, units, file ops, settings undo)."""
import time

import pytest

from sunday import config, db
from sunday.skillkit import REGISTRY, load_all

load_all()


def run(ctx, _skill, **a):
    return REGISTRY[_skill].run(ctx, **a)


def test_expenses_add_summary_undo(ctx):
    r = run(ctx, "expense_add", amount=120, note="lunch")
    assert r.ok and "food" in r.text
    run(ctx, "expense_add", amount=200, note="auto")
    s = run(ctx, "expense_summary", days=1)
    assert "320" in s.text and "travel" in s.text
    run(ctx, r.undo["skill"], **r.undo["args"])
    assert "200" in run(ctx, "expense_summary", days=1).text
    assert not run(ctx, "expense_add", amount=0).ok


def test_habit_streak_counts_consecutive_days(ctx):
    for d in (0, 1, 2, 4):
        db.x("INSERT INTO habits(ts, habit, qty) VALUES (?,?,1)", (time.time() - d * 86400, "gym"))
    from skills.personal.habits import streak, canon
    assert streak("gym") == 3
    assert canon("2 glass paani") == "water"
    r = run(ctx, "habit_log", habit="workout")
    assert r.ok and "Streak" in r.text or "Streak" in r.text


def test_journal_is_private(ctx):
    run(ctx, "journal_add", text="secret thoughts")
    r = run(ctx, "journal_read")
    assert r.private and "secret" in r.text


def test_flashcards_leitner(ctx):
    a = run(ctx, "flashcard_add", front="HTTPS port", back="443")
    assert a.ok
    q = run(ctx, "flashcard_quiz")
    assert "HTTPS port" in q.text
    assert "443" in run(ctx, "flashcard_answer").text
    run(ctx, "flashcard_grade", known=True)
    row = db.q("SELECT box, due FROM flashcards")[0]
    assert row["box"] == 1 and row["due"] > time.time() + 80000
    assert "No cards due" in run(ctx, "flashcard_quiz").text


def test_timetable(ctx):
    from datetime import datetime
    wd = datetime.now().weekday()
    r = run(ctx, "timetable_add", weekday=wd, start="23:59", subject="Late Lab")
    assert r.ok
    assert "Late Lab" in run(ctx, "timetable_today", day="today").text
    assert not run(ctx, "timetable_add", weekday=wd, start="nonsense", subject="x").ok


@pytest.mark.parametrize("expr,val", [("23 times 47", 1081), ("18 percent of 2500", 450), ("sqrt 144", 12), ("2 ^ 10", 1024),
                                      ("1200 ka 7 percent", 84), ("340 ko 17 se divide karo", 20), ("(2+3)*4", 20)])
def test_calculator(ctx, expr, val):
    r = run(ctx, "calculate", expression=expr)
    assert r.ok and abs(r.data - val) < 1e-9, (expr, r.text)


@pytest.mark.parametrize("evil", ["__import__('os').system('ls')", "open('/etc/passwd')", "9**9**9", "().__class__", "a+b", "x" * 200])
def test_calculator_refuses_code(ctx, evil):
    assert not run(ctx, "calculate", expression=evil).ok


def test_units(ctx):
    assert "8.0467" in run(ctx, "convert_units", value=5, from_unit="miles", to_unit="km").text
    assert "86" in run(ctx, "convert_units", value=30, from_unit="celsius", to_unit="fahrenheit").text
    assert not run(ctx, "convert_units", value=5, from_unit="km", to_unit="kg").ok


def test_file_ops_roundtrip(ctx, tmp_path, monkeypatch):
    import skills._common as c
    import skills.files.ops as ops
    home = tmp_path / "h"
    (home / "Desktop").mkdir(parents=True)
    (home / "Documents").mkdir()
    for m in (c, ops):
        monkeypatch.setattr(m, "HOME", home)
    monkeypatch.setattr(c, "_FORBIDDEN", [home / "Library"])
    f = home / "Desktop" / "a.txt"
    f.write_text("x")
    ctx.remember("file", str(f))
    r = run(ctx, "file_rename", path="it", new_name="b")
    assert (home / "Desktop" / "b.txt").exists()
    run(ctx, r.undo["skill"], **r.undo["args"])
    assert f.exists()
    ctx.remember("file", str(f))
    m = run(ctx, "file_move", path="it", dest="documents")
    assert (home / "Documents" / "a.txt").exists()
    run(ctx, m.undo["skill"], **m.undo["args"])
    assert f.exists()
    z = run(ctx, "file_zip", path=str(f))
    assert z.ok and (home / "Desktop" / "a.zip").exists()
    d = run(ctx, "folder_create", name="Notes", where="desktop")
    assert (home / "Desktop" / "Notes").is_dir() and d.undo
    with pytest.raises(ValueError):
        run(ctx, "file_move", path=str(f), dest="/etc")


def test_settings_change_and_undo(ctx):
    before = config.load_settings()["voice_speed"]
    r = run(ctx, "setting_change", setting="voice_speed", value="faster")
    assert config.load_settings()["voice_speed"] > before
    run(ctx, r.undo["skill"], **r.undo["args"])
    assert config.load_settings()["voice_speed"] == before
    assert not run(ctx, "setting_restore", key="voice_id", value="False").ok  # security settings are not voice-changeable


def test_dangerous_new_skills_are_l2():
    from sunday import approvals
    from sunday.guard import Turn
    t = Turn(origin="local")
    assert approvals.decide_level(REGISTRY["force_quit"], {"name": "Safari"}, t)[0] == "L2"
    assert approvals.decide_level(REGISTRY["bluetooth"], {"on": False}, t)[0] == "L2"
    assert approvals.decide_level(REGISTRY["window"], {"action": "close"}, t)[0] == "L1"
