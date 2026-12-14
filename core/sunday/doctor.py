"""`sunday doctor`: checks every dependency and macOS permission. Read-only."""
from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import httpx

from . import config, secrets


def _ok(name: str, ok: bool, detail: str = "", fix: str = "") -> dict:
    return {"name": name, "ok": ok, "detail": detail, "fix": fix}


def _cmd(*a: str, timeout: float = 5) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(list(a), capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        # usually a macOS permission prompt waiting for a click
        return subprocess.CompletedProcess(list(a), 124, "", "timed out — a permission prompt may be waiting on screen")
    except OSError as e:
        return subprocess.CompletedProcess(list(a), 127, "", str(e))


def quick() -> list[dict]:
    s = config.load_settings()
    out = []
    try:
        tags = httpx.get(config.OLLAMA_URL + "/api/tags", timeout=2).json()
        have = [m["name"] for m in tags.get("models", [])]
        out.append(_ok("ollama", True, f"{len(have)} models"))
        out.append(_ok("model", s["model"] in have, s["model"], f"ollama pull {s['model']}"))
    except Exception:
        out.append(_ok("ollama", False, "not running", "brew services start ollama"))
    try:
        r = httpx.get(f"http://{config.HOST}:{config.PORT}/health", timeout=2)
        out.append(_ok("core", r.status_code == 200, f"127.0.0.1:{config.PORT}"))
    except Exception:
        out.append(_ok("core", False, "not running", "sunday start"))
    out.append(_ok("telegram token", bool(secrets.get("TELEGRAM_BOT_TOKEN")), "",
                   "cd core && uv run python -m sunday.secrets set TELEGRAM_BOT_TOKEN"))
    out.append(_ok("telegram user id", bool(secrets.get("TELEGRAM_USER_ID")), "",
                   "uv run python -m sunday.secrets set TELEGRAM_USER_ID"))
    for tool in ("ffmpeg", "yt-dlp"):
        out.append(_ok(tool, bool(shutil.which(tool) or Path(f"/opt/homebrew/bin/{tool}").exists()), "", f"brew install {tool}"))
    out.append(_ok("claude cli", bool(shutil.which("claude") or (Path.home() / ".local/bin/claude").exists()),
                   "optional", "npm i -g @anthropic-ai/claude-code && claude login"))
    voice_dir = config.MODELS_DIR / "kokoro"
    out.append(_ok("kokoro voice model", (voice_dir / "kokoro-v1.0.onnx").exists(), str(voice_dir), "sunday setup-voice"))
    return out


def permissions() -> list[dict]:
    out = []
    # Automation (System Events) + Accessibility
    p = _cmd("/usr/bin/osascript", "-e", 'tell application "System Events" to get name of first process', timeout=8)
    out.append(_ok("automation: System Events", p.returncode == 0, p.stderr.strip()[:120],
                   "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"))
    p = _cmd("/usr/bin/osascript", "-e", 'tell application "System Events" to get UI elements enabled', timeout=8)
    out.append(_ok("accessibility", p.stdout.strip() == "true", p.stdout.strip() or p.stderr.strip()[:120],
                   "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"))
    tmp = config.TMP_DIR / "doctor-shot.png"
    p = _cmd("/usr/sbin/screencapture", "-x", str(tmp), timeout=8)
    ok = p.returncode == 0 and tmp.exists() and tmp.stat().st_size > 20000
    tmp.unlink(missing_ok=True)
    out.append(_ok("screen recording", ok, "", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"))
    out.append(_ok("microphone", True, "checked on first use",
                   "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"))
    return out


def full() -> list[dict]:
    return quick() + permissions()


def main() -> int:
    rep = full()
    w = max(len(c["name"]) for c in rep)
    bad = 0
    for c in rep:
        mark = "✓" if c["ok"] else "✗"
        bad += 0 if c["ok"] else 1
        line = f" {mark} {c['name']:<{w}}  {c['detail']}"
        if not c["ok"] and c["fix"]:
            line += f"\n     fix: {c['fix']}"
        print(line)
    print(f"\n{len(rep)-bad}/{len(rep)} checks pass")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
