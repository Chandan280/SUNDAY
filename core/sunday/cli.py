"""`sunday` CLI: install | start | stop | restart | status | logs | doctor | test | e2e | export |
uninstall | update | rotate-logs | watchdog | selftest | backup.

LaunchAgents (RunAtLoad + KeepAlive) live in ~/Library/LaunchAgents/in.chandan.sunday.*.plist
"""
from __future__ import annotations

import json
import os
import plistlib
import shutil
import subprocess
import sys
import time
from pathlib import Path

from . import config

REPO = config.REPO_ROOT
CORE = REPO / "core"
PY = CORE / ".venv/bin/python"
LA = Path.home() / "Library/LaunchAgents"
UID = os.getuid()
PATH_ENV = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + str(Path.home() / ".local/bin")

# launchd jobs run a deployed copy in App Support: background processes reading ~/Desktop
# hang on a macOS privacy (TCC) prompt, so nothing the agents need may live in the repo folder.
RUNTIME = config.APP_DIR / "runtime"
RT_CORE = RUNTIME / "core"
RT_PY = RT_CORE / ".venv/bin/python"
APP_BIN = RUNTIME / "Sunday.app/Contents/MacOS/sunday"

AGENTS = {
    "core": {"args": [str(RT_PY), "-m", "sunday.server"], "cwd": RT_CORE, "keepalive": True},
    "telegram": {"args": [str(RT_PY), str(RUNTIME / "telegram/bot.py")], "cwd": RUNTIME, "keepalive": True},
    "ollama": {"args": ["/opt/homebrew/bin/ollama", "serve"], "cwd": Path.home(), "keepalive": True,
               "env": {"OLLAMA_HOST": "127.0.0.1:11434", "OLLAMA_KEEP_ALIVE": "-1", "OLLAMA_NUM_PARALLEL": "1",
                       "OLLAMA_MAX_LOADED_MODELS": "2"}},
    # menu-bar app; quitting it from its menu (exit 0) keeps it quit, a crash relaunches it
    "app": {"args": [str(APP_BIN)], "cwd": RUNTIME, "keepalive": {"SuccessfulExit": False}},
    # keep the Mac awake (display may sleep) so Sunday stays reachable; no sudo needed
    "awake": {"args": ["/usr/bin/caffeinate", "-i", "-s"], "cwd": Path.home(), "keepalive": True},
    "watchdog": {"args": [str(RT_PY), "-m", "sunday.cli", "watchdog"], "cwd": RT_CORE, "interval": 300},
    "nightly": {"args": [str(RT_PY), "-m", "sunday.cli", "nightly"], "cwd": RT_CORE, "calendar": {"Hour": 3, "Minute": 30}},
}


def label(name: str) -> str:
    return f"in.chandan.sunday.{name}"


def plist_path(name: str) -> Path:
    return LA / f"{label(name)}.plist"


def render(name: str) -> dict:
    a = AGENTS[name]
    p = {
        "Label": label(name), "ProgramArguments": a["args"], "WorkingDirectory": str(a["cwd"]),
        "EnvironmentVariables": {"PATH": PATH_ENV, "PYTHONUNBUFFERED": "1", **a.get("env", {})},
        "StandardOutPath": str(config.LOG_DIR / f"{name}.out.log"),
        "StandardErrorPath": str(config.LOG_DIR / f"{name}.err.log"),
        "ProcessType": "Interactive" if name in ("core", "ollama") else "Background",
    }
    if a.get("keepalive"):
        p.update(RunAtLoad=True, KeepAlive=a["keepalive"], ThrottleInterval=10)
    if a.get("interval"):
        p.update(StartInterval=a["interval"], RunAtLoad=True)
    if a.get("calendar"):
        p.update(StartCalendarInterval=a["calendar"])
    return p


def lc(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True)


def deploy() -> bool:
    """Copy core/, telegram/ and the built app from the repo into RUNTIME and sync its venv."""
    if REPO.resolve() == RUNTIME.resolve():
        print("already running from the runtime copy")
        return True
    RUNTIME.mkdir(parents=True, exist_ok=True)
    ex = ["--exclude", ".venv", "--exclude", "__pycache__", "--exclude", ".pytest_cache"]
    for src, dst in ((CORE, RUNTIME), (REPO / "telegram", RUNTIME)):
        subprocess.run(["/usr/bin/rsync", "-a", "--delete", *ex, str(src), str(dst)], check=True)
    if (REPO / ".env").exists():
        subprocess.run(["/bin/cp", "-p", str(REPO / ".env"), str(RUNTIME / ".env")])
    app = REPO / "app/src-tauri/target/release/bundle/macos/Sunday.app"
    if app.exists():
        subprocess.run(["/usr/bin/rsync", "-a", "--delete", str(app), str(RUNTIME)], check=True)
    r = subprocess.run(["/opt/homebrew/bin/uv", "sync", "--frozen", "--extra", "voice", "--extra", "mac"],
                       cwd=RT_CORE, capture_output=True, text=True)
    print(f"{'✓' if r.returncode == 0 else '✗'} deployed to {RUNTIME}", r.stderr[-300:] if r.returncode else "")
    return r.returncode == 0


def install() -> None:
    config.ensure_dirs()
    if not deploy():
        return
    LA.mkdir(parents=True, exist_ok=True)
    # we run our own ollama agent (tuned env); stop Homebrew's copy so they don't fight over :11434
    subprocess.run(["/opt/homebrew/bin/brew", "services", "stop", "ollama"], capture_output=True)
    for name in AGENTS:
        path = plist_path(name)
        lc("bootout", f"gui/{UID}/{label(name)}")
        for _ in range(50):  # bootout is async; bootstrapping too early fails with EIO
            if lc("print", f"gui/{UID}/{label(name)}").returncode != 0:
                break
            time.sleep(0.2)
        with open(path, "wb") as f:
            plistlib.dump(render(name), f)
        for _ in range(3):
            r = lc("bootstrap", f"gui/{UID}", str(path))
            if r.returncode == 0:
                break
            time.sleep(1)
        print(f"{'✓' if r.returncode == 0 else '✗'} {label(name)} {r.stderr.strip()}")


def start() -> None:
    for name in AGENTS:
        if plist_path(name).exists():
            lc("bootstrap", f"gui/{UID}", str(plist_path(name)))
            lc("kickstart", f"gui/{UID}/{label(name)}")
    print("started")


def stop() -> None:
    for name in ("app", "telegram", "core", "watchdog", "nightly", "awake"):
        lc("bootout", f"gui/{UID}/{label(name)}")
    print("stopped (ollama left running; `sunday stop --all` to stop it too)")
    if "--all" in sys.argv:
        lc("bootout", f"gui/{UID}/{label('ollama')}")


def restart() -> None:
    for name in ("core", "telegram"):
        lc("kickstart", "-k", f"gui/{UID}/{label(name)}")
    print("restarted core + telegram")


def status() -> None:
    for name in AGENTS:
        r = lc("print", f"gui/{UID}/{label(name)}")
        if r.returncode != 0:
            print(f"  {name:9} not loaded")
            continue
        state = next((l.split("=", 1)[1].strip() for l in r.stdout.splitlines() if l.strip().startswith("state =")), "?")
        pid = next((l.split("=", 1)[1].strip() for l in r.stdout.splitlines() if l.strip().startswith("pid =")), "-")
        runs = next((l.split("=", 1)[1].strip() for l in r.stdout.splitlines() if l.strip().startswith("runs =")), "?")
        print(f"  {name:9} {state:10} pid {pid:7} runs {runs}")
    try:
        import httpx
        tok = config.TOKEN_PATH.read_text().strip()
        s = httpx.get(f"http://{config.HOST}:{config.PORT}/v1/status", headers={"Authorization": f"Bearer {tok}"}, timeout=3).json()
        print(f"\n  brain {s['brain'].get('model')} loaded={s['brain'].get('loaded')} · claude {s['claude'].get('available')} · "
              f"telegram {s['telegram']['configured']} · skills {s['skills']} · pending {s['pending_approvals']}")
    except Exception as e:
        print(f"\n  core API not reachable ({type(e).__name__})")


def logs() -> None:
    name = sys.argv[2] if len(sys.argv) > 2 else "core"
    files = [config.LOG_DIR / f"{name}.log", config.LOG_DIR / f"{name}.err.log"]
    files = [str(f) for f in files if f.exists()]
    if not files:
        print("no logs yet")
        return
    os.execvp("tail", ["tail", "-n", "80", "-F", *files])


def rotate_logs() -> None:
    """Delete logs older than 30 days; cap launchd stdout/err logs at 10 MB."""
    now = time.time()
    for f in config.LOG_DIR.glob("*"):
        if f.is_file() and now - f.stat().st_mtime > 30 * 86400:
            f.unlink()
        elif f.suffix == ".log" and f.stat().st_size > 10_000_000 and (".out" in f.name or ".err" in f.name):
            data = f.read_bytes()[-2_000_000:]
            f.write_bytes(data)
    # clean temp files (screenshots for OCR etc.)
    for f in config.TMP_DIR.glob("*"):
        if f.is_file() and now - f.stat().st_mtime > 3600:
            f.unlink()


def _tg_send(text: str) -> bool:
    from . import secrets
    tok, uid = secrets.get("TELEGRAM_BOT_TOKEN"), secrets.get("TELEGRAM_USER_ID")
    if not (tok and uid):
        return False
    import httpx
    try:
        httpx.post(f"https://api.telegram.org/bot{tok}/sendMessage", json={"chat_id": int(uid), "text": text}, timeout=10)
        return True
    except Exception:
        return False


def watchdog() -> None:
    """T4: every 5 min. Alerts on Telegram if core/bot are down or crash-looping."""
    from . import db
    state = db.kv_get("watchdog", {}) or {}
    problems = []
    for name in ("core", "telegram", "ollama"):
        r = lc("print", f"gui/{UID}/{label(name)}")
        if r.returncode != 0:
            continue
        runs = next((int(l.split("=", 1)[1]) for l in r.stdout.splitlines() if l.strip().startswith("runs =")), 0)
        prev = state.get(name, runs)
        if runs - prev >= 3:
            problems.append(f"{name} restarted {runs - prev}× in 5 min (crash loop?)")
        if "state = running" not in r.stdout:
            problems.append(f"{name} is not running")
        state[name] = runs
    db.kv_set("watchdog", state)
    if problems:
        last = db.kv_get("watchdog_alert_ts", 0) or 0
        if time.time() - last > 1800 and _tg_send("⚠️ Sunday watchdog:\n" + "\n".join(problems) + "\nCheck: sunday logs core"):
            db.kv_set("watchdog_alert_ts", time.time())
    rotate_logs()


def backup() -> Path:
    """T5: encrypted backup of memory + settings. Key lives in the Keychain."""
    from . import secrets
    import secrets as pysecrets
    key = secrets.get("SUNDAY_BACKUP_KEY")
    if not key:
        key = pysecrets.token_urlsafe(32)
        try:
            secrets.set_secret("SUNDAY_BACKUP_KEY", key)
        except Exception:
            print("Keychain unavailable; backup skipped")
            raise SystemExit(1)
    bdir = config.APP_DIR / "backups"
    bdir.mkdir(exist_ok=True)
    import sqlite3
    import tarfile
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        snap = Path(td) / "sunday.db"
        src = sqlite3.connect(config.DB_PATH)
        dst = sqlite3.connect(snap)
        src.backup(dst)
        dst.close()
        src.close()
        tar = Path(td) / "b.tar.gz"
        with tarfile.open(tar, "w:gz") as t:
            t.add(snap, "sunday.db")
            if config.SETTINGS_PATH.exists():
                t.add(config.SETTINGS_PATH, "settings.json")
        out = bdir / f"sunday-{time.strftime('%Y%m%d-%H%M%S')}.tar.gz.enc"
        r = subprocess.run(["/usr/bin/openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "200000", "-salt",
                            "-in", str(tar), "-out", str(out), "-pass", "stdin"], input=key, text=True, capture_output=True)
        if r.returncode != 0:
            raise SystemExit(f"backup failed: {r.stderr[:200]}")
    os.chmod(out, 0o600)
    for old in sorted(bdir.glob("*.enc"))[:-14]:  # keep 14 nightly backups
        old.unlink()
    print(f"backup → {out}")
    return out


def selftest() -> int:
    """Nightly self-test: unit tests + e2e; alert on failure."""
    r1 = subprocess.run([str(PY), "-m", "pytest", "-q", "-x", "--ignore=tests/test_phrases_llm.py"], cwd=CORE, capture_output=True, text=True)
    r2 = subprocess.run([str(PY), "scripts/e2e.py"], cwd=CORE, capture_output=True, text=True)
    ok = r1.returncode == 0 and r2.returncode == 0
    summary = (r1.stdout.strip().splitlines() or ["?"])[-1] + " | e2e: " + (r2.stdout.strip().splitlines() or ["?"])[-1]
    from . import db
    db.kv_set("selftest", {"ts": time.time(), "ok": ok, "summary": summary})
    if not ok:
        _tg_send("⚠️ Sunday nightly self-test failed: " + summary)
    print(summary)
    return 0 if ok else 1


def nightly() -> None:
    try:
        backup()
    except SystemExit:
        pass
    selftest()
    rotate_logs()
    if config.load_settings().get("finetune") and time.localtime().tm_wday == 6:
        from . import finetune
        print(finetune.run())


def export() -> None:
    """T5: export memory, routines, activity, expenses as JSON."""
    from . import db
    out = Path.cwd() / f"sunday-export-{time.strftime('%Y%m%d')}.json"
    data = {t: db.q(f"SELECT * FROM {t}") for t in ("facts", "summaries", "routines", "actions", "expenses", "habits", "journal", "deadlines", "learned", "prefs", "timetable", "flashcards")}
    data["settings"] = config.load_settings()
    out.write_text(json.dumps(data, indent=1, ensure_ascii=False, default=str))
    os.chmod(out, 0o600)
    print(f"exported → {out}")


def uninstall() -> None:
    """Stops and removes LaunchAgents. Keeps your data unless --purge."""
    for name in AGENTS:
        lc("bootout", f"gui/{UID}/{label(name)}")
        plist_path(name).unlink(missing_ok=True)
    print("LaunchAgents removed. To use Homebrew's Ollama again: brew services start ollama")
    if "--purge" in sys.argv:
        from . import secrets
        for n in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_USER_ID", "SUNDAY_BACKUP_KEY"):
            secrets.delete(n)
        shutil.rmtree(config.APP_DIR, ignore_errors=True)
        print(f"purged {config.APP_DIR} and Keychain items")
    else:
        print(f"data kept in {config.APP_DIR} (use --purge to delete)")


def update() -> int:
    """T7: git pull → deps → tests → restart; roll back to the previous commit on failure."""
    def git(*a):
        return subprocess.run(["git", *a], cwd=REPO, capture_output=True, text=True)
    if git("status", "--porcelain").stdout.strip():
        print("working tree has local changes; commit or stash first")
        return 1
    prev = git("rev-parse", "HEAD").stdout.strip()
    r = git("pull", "--ff-only")
    if r.returncode != 0:
        print("pull failed:", r.stderr[:300])
        return 1
    if git("rev-parse", "HEAD").stdout.strip() == prev:
        print("already up to date")
        return 0
    subprocess.run(["uv", "sync", "--extra", "voice", "--extra", "mac"], cwd=CORE)
    t = subprocess.run([str(PY), "-m", "pytest", "-q", "-x", "--ignore=tests/test_phrases_llm.py"], cwd=CORE)
    if t.returncode != 0:
        print("tests failed → rolling back to", prev[:8])
        git("reset", "--hard", prev)  # local checkout only; never force-pushes
        subprocess.run(["uv", "sync", "--extra", "voice", "--extra", "mac"], cwd=CORE)
        deploy()
        restart()
        return 1
    deploy()
    restart()
    time.sleep(4)
    try:
        import httpx
        httpx.get(f"http://{config.HOST}:{config.PORT}/health", timeout=5).raise_for_status()
    except Exception:
        print("core unhealthy after update → rolling back")
        git("reset", "--hard", prev)
        deploy()
        restart()
        return 1
    print("updated", prev[:8], "→", git("rev-parse", "--short", "HEAD").stdout.strip())
    return 0


def doctor() -> int:
    from . import doctor as d
    return d.main()


TS = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"


def remote() -> int:
    """sunday remote on|off|status — expose /v1/ask on your tailnet only (HTTPS via tailscale serve)."""
    arg = sys.argv[2] if len(sys.argv) > 2 else "status"
    if not Path(TS).exists():
        print("Tailscale isn't installed: brew install --cask tailscale")
        return 1
    if arg == "on":
        from . import config
        if not config.load_settings().get("remote_allow"):
            print("First add your Tailscale login to settings.remote_allow (Dashboard → Settings, or `sunday remote allow you@gmail.com`).")
            return 1
        return subprocess.call([TS, "serve", "--bg", "--https=443", "http://127.0.0.1:8765"])
    if arg == "off":
        return subprocess.call([TS, "serve", "--https=443", "off"])
    if arg == "allow" and len(sys.argv) > 3:
        from . import config
        s = config.load_settings()
        s["remote_allow"] = sorted(set(s.get("remote_allow", [])) | {sys.argv[3].lower()})
        config.save_settings(s)
        print("allowed:", ", ".join(s["remote_allow"]))
        return 0
    return subprocess.call([TS, "serve", "status"])


def voice_enroll() -> int:
    """sunday voice-enroll: say 3 sentences; saves your voiceprint and turns voice ID on."""
    sys.path.insert(0, str(CORE))
    from . import config, ears, voiceid
    lines = ["Sunday, what's on my calendar today?", "Aaj mausam kaisa rahega, batao.", "Set a timer for twenty five minutes."]
    clips = []
    for i, l in enumerate(lines, 1):
        input(f"[{i}/3] Press Enter, then say: “{l}” ")
        clips.append(ears.record_utterance(8))
    voiceid.enroll(clips)
    config.save_settings({"voice_id": True})
    print("✓ voice ID on. Other voices can now only do L0 (read-only) things. Undo: sunday voice-forget")
    return 0


def voice_forget() -> int:
    from . import config, voiceid
    voiceid.forget()
    config.save_settings({"voice_id": False})
    print("voiceprint deleted; voice ID off")
    return 0


def finetune_cmd() -> int:
    from . import finetune
    a = sys.argv[2:]
    if a[:1] == ["rollback"]:
        print("now using:", finetune.rollback())
        return 0
    print(json.dumps(finetune.run(dry_run="--dry-run" in a), indent=1, default=str))
    return 0


def diag() -> int:
    sys.path.insert(0, str(CORE))
    from . import diag as d
    return d.main(sys.argv[2:])


def main() -> None:
    cmds = {"install": install, "deploy": lambda: 0 if deploy() else 1, "start": start, "stop": stop, "restart": restart, "status": status, "logs": logs,
            "doctor": doctor, "rotate-logs": rotate_logs, "watchdog": watchdog, "backup": backup,
            "selftest": selftest, "nightly": nightly, "export": export, "uninstall": uninstall, "update": update, "remote": remote, "diag": diag, "finetune": finetune_cmd, "voice-enroll": voice_enroll, "voice-forget": voice_forget,
            "test": lambda: subprocess.call([str(PY), "-m", "pytest", "-q"], cwd=CORE),
            "e2e": lambda: subprocess.call([str(PY), "scripts/e2e.py"], cwd=CORE)}
    if len(sys.argv) < 2 or sys.argv[1] not in cmds:
        print("usage: sunday " + " | ".join(cmds))
        raise SystemExit(2)
    r = cmds[sys.argv[1]]()
    raise SystemExit(r if isinstance(r, int) else 0)


if __name__ == "__main__":
    main()
