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
    out += _core_voice_checks()
    return out


MIC_FIX = ("Open Sunday.app once and click Allow for the microphone (System Settings → Privacy & Security → "
           "Microphone → Sunday on): x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")


def mic_check() -> dict:
    """Runs INSIDE core (where the mic stream lives): record 1 s, check it isn't silent."""
    import numpy as np
    from . import audio_hub
    src = audio_hub.ensure_source()
    if src is None:
        return _ok("microphone", False, "no audio stream (" + (audio_hub.STATS.get("local_error") or "denied?") + ")", MIC_FIX)
    a = audio_hub.record_seconds(1.0)
    if a is None:
        return _ok("microphone", False, f"stream from {src} stalled", MIC_FIX)
    rms = float(np.sqrt(np.mean(a ** 2)))
    if rms < 1e-5:
        return _ok("microphone", False, f"source {src}: all-zero audio (permission denied or muted input)", MIC_FIX)
    return _ok("microphone", True, f"source {src}, 1 s RMS {rms:.4f}" + ("  (very quiet: check input level)" if rms < 3e-4 else ""))


def _core_voice_checks() -> list[dict]:
    """Ask the running core (it owns the mic stream and wake loop)."""
    from .server_client import get
    out = []
    try:
        m = get("/v1/mic/test", timeout=8)
        out.append(_ok(m["name"], m["ok"], m["detail"], m["fix"]))
    except Exception as e:
        out.append(_ok("microphone", False, f"core not reachable ({type(e).__name__})", "sunday restart"))
        return out
    try:
        v = get("/v1/voice/state", timeout=4)
        on = bool(v.get("enabled")) and bool(v.get("wake"))
        out.append(_ok("wake word", on, f"“{v.get('wake') or '?'}” via {v.get('source') or 'no mic'}"
                       + (f" · {v.get('error')}" if v.get("error") else ""),
                       "pip extras: uv sync --extra voice; then sunday restart"))
    except Exception:
        out.append(_ok("wake word", False, "core not reachable", "sunday restart"))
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
