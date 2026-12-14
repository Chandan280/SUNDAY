"""Shared helpers for skills: subprocess without shell, AppleScript with argv, path safety."""
from __future__ import annotations

import re
import subprocess
from pathlib import Path

from sunday.skillkit import Result, skill  # noqa: F401  (re-export for skill modules)

S = {"type": "string"}
B = {"type": "boolean"}


def I(lo: int, hi: int) -> dict:  # noqa: E743
    return {"type": "integer", "minimum": lo, "maximum": hi}


def E(*vals: str) -> dict:
    return {"type": "string", "enum": list(vals)}


def run(cmd: list[str], timeout: float = 15, input: str | None = None) -> subprocess.CompletedProcess:
    """argv only — never a shell."""
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, input=input)


def osa(script: str, *argv: str, timeout: float = 15) -> str:
    """AppleScript; user data passed as argv items, never interpolated into the script."""
    p = run(["/usr/bin/osascript", "-e", script, *argv], timeout=timeout)
    if p.returncode != 0:
        err = p.stderr.strip()
        if "-1743" in err or "Not authorized" in err:
            raise PermissionError("macOS blocked this — allow Automation for Sunday in System Settings → Privacy")
        if "-1719" in err or "assistive" in err.lower():
            raise PermissionError("needs Accessibility permission (System Settings → Privacy → Accessibility)")
        raise RuntimeError(err[:300] or "osascript failed")
    return p.stdout.strip()


def jxa(script: str, *argv: str, timeout: float = 15) -> str:
    p = run(["/usr/bin/osascript", "-l", "JavaScript", "-e", script, *argv], timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(p.stderr.strip()[:300] or "osascript failed")
    return p.stdout.strip()


HOME = Path.home().resolve()
_FORBIDDEN = [HOME / "Library", HOME / ".ssh", HOME / ".gnupg", HOME / ".aws", HOME / ".config",
              Path("/System"), Path("/usr"), Path("/bin"), Path("/sbin"), Path("/private")]


def safe_path(p: str, must_exist: bool = True) -> Path:
    path = Path(p).expanduser()
    if not path.is_absolute():
        path = HOME / path
    path = path.resolve()
    if not (path == HOME or HOME in path.parents or Path("/Volumes") in path.parents):
        raise ValueError("path must be inside your home folder")
    for f in _FORBIDDEN:
        if path == f or f in path.parents:
            raise ValueError("that location is off-limits")
    if must_exist and not path.exists():
        raise FileNotFoundError(path.name)
    return path


NUMW = {"ek": 1, "do": 2, "teen": 3, "char": 4, "chaar": 4, "paanch": 5, "panch": 5, "chhe": 6,
        "saat": 7, "aath": 8, "nau": 9, "das": 10, "pandrah": 15, "bees": 20, "pachees": 25,
        "tees": 30, "chalis": 40, "pachas": 50, "saath": 60, "one": 1, "two": 2, "three": 3,
        "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
        "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
        "a": 1, "an": 1}


def num(s: str | None) -> float | None:
    if s is None:
        return None
    s = s.strip().lower()
    try:
        return float(s)
    except ValueError:
        return NUMW.get(s)


def to_seconds(n: float, unit: str) -> int:
    u = unit.lower()
    if u.startswith("s"):
        return int(n)
    if u.startswith(("h", "ghant")):
        return int(n * 3600)
    return int(n * 60)


def human_secs(sec: int) -> str:
    h, r = divmod(int(sec), 3600)
    m, s = divmod(r, 60)
    out = []
    if h:
        out.append(f"{h} hr")
    if m:
        out.append(f"{m} min")
    if s and not h:
        out.append(f"{s} sec")
    return " ".join(out) or "0 sec"


def clean_name(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip(" .,'\"")


def recase(ctx, s: str) -> str:
    """Restore the user's original capitalisation for a span the router lower-cased."""
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(s.lower())
    return raw[i:i + len(s)] if s and i >= 0 else s
