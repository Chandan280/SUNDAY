"""SQLite storage. All SQL is parameterized. One connection per thread."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

from . import config

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS facts (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'fact', text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user', created REAL NOT NULL, updated REAL NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS facts_fts USING fts5(text, content='facts', content_rowid='id',
  tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS facts_ai AFTER INSERT ON facts BEGIN
  INSERT INTO facts_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS facts_ad AFTER DELETE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, text) VALUES('delete', old.id, old.text); END;
CREATE TRIGGER IF NOT EXISTS facts_au AFTER UPDATE ON facts BEGIN
  INSERT INTO facts_fts(facts_fts, rowid, text) VALUES('delete', old.id, old.text);
  INSERT INTO facts_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
  source TEXT, ts REAL NOT NULL);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session, id);
CREATE TABLE IF NOT EXISTS summaries (
  id INTEGER PRIMARY KEY, session TEXT NOT NULL, text TEXT NOT NULL, upto_msg INTEGER NOT NULL,
  created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL,
  status TEXT NOT NULL, result TEXT, undo TEXT, origin TEXT NOT NULL DEFAULT 'core');
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, ts REAL NOT NULL, tool TEXT NOT NULL, args TEXT NOT NULL,
  summary TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT, decided_ts REAL, result TEXT);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL,
  tg_sent INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, due REAL NOT NULL, payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created REAL NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, due);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, caller TEXT, status TEXT NOT NULL,
  transcript TEXT, summary TEXT);
CREATE TABLE IF NOT EXISTS claude_answers (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL,
  ms INTEGER);
CREATE TABLE IF NOT EXISTS ignored_senders (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, user_id TEXT, username TEXT, kind TEXT);
CREATE TABLE IF NOT EXISTS routines (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, triggers TEXT NOT NULL, steps TEXT NOT NULL,
  builtin INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, amount REAL NOT NULL, category TEXT NOT NULL, note TEXT);
CREATE TABLE IF NOT EXISTS habits (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, habit TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, note TEXT);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clipboard_hist (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS timetable (
  id INTEGER PRIMARY KEY, weekday INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
  subject TEXT NOT NULL, room TEXT);
CREATE TABLE IF NOT EXISTS deadlines (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, due REAL NOT NULL, done INTEGER NOT NULL DEFAULT 0,
  created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS study_sessions (
  id INTEGER PRIMARY KEY, start REAL NOT NULL, end REAL, subject TEXT);
CREATE TABLE IF NOT EXISTS aliases (
  alias TEXT PRIMARY KEY, target TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, input TEXT NOT NULL, wrong TEXT, right TEXT,
  kind TEXT NOT NULL DEFAULT 'correction');
CREATE TABLE IF NOT EXISTS learned (
  id INTEGER PRIMARY KEY, utterance TEXT NOT NULL UNIQUE, skill TEXT NOT NULL, args TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS prefs (
  k TEXT PRIMARY KEY, v TEXT NOT NULL, counts TEXT NOT NULL DEFAULT '{}', updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS flashcards (
  id INTEGER PRIMARY KEY, deck TEXT NOT NULL, front TEXT NOT NULL, back TEXT NOT NULL, box INTEGER NOT NULL DEFAULT 0,
  due REAL NOT NULL, created REAL NOT NULL);
CREATE TABLE IF NOT EXISTS forgotten (id INTEGER PRIMARY KEY, ts REAL NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
"""

_local = threading.local()
_path_override: Path | None = None


def set_path(p: Path | None) -> None:
    """Tests point the DB at a temp file."""
    global _path_override
    _path_override = p
    _local.__dict__.clear()


def conn() -> sqlite3.Connection:
    path = _path_override or config.DB_PATH
    c: sqlite3.Connection | None = getattr(_local, "c", None)
    if c is None or getattr(_local, "p", None) != path:
        path.parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(path, timeout=10, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.executescript(SCHEMA)
        _local.c, _local.p = c, path
        try:
            path.chmod(0o600)
        except OSError:
            pass
    return c


def q(sql: str, params: tuple | dict = ()) -> list[dict[str, Any]]:
    return [dict(r) for r in conn().execute(sql, params).fetchall()]


def x(sql: str, params: tuple | dict = ()) -> int:
    c = conn()
    cur = c.execute(sql, params)
    c.commit()
    return cur.lastrowid or 0


def emit(kind: str, payload: dict[str, Any]) -> int:
    """Append to the events outbox (read by app SSE + Telegram bot)."""
    return x("INSERT INTO events(ts, kind, payload) VALUES (?,?,?)",
             (time.time(), kind, json.dumps(payload, ensure_ascii=False)))


def kv_get(k: str, default: Any = None) -> Any:
    r = q("SELECT v FROM kv WHERE k=?", (k,))
    return json.loads(r[0]["v"]) if r else default


def kv_set(k: str, v: Any) -> None:
    x("INSERT INTO kv(k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
      (k, json.dumps(v, ensure_ascii=False)))
