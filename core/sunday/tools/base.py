"""Tool registry. Tools are plain Python in this repo (A3: no skill store).

risk:  safe     -> runs immediately (unless the turn is tainted, see guard.py)
       approve  -> always needs Yes/No first
untrusted_output -> the tool returns outside content; the turn becomes tainted
"""
from __future__ import annotations

import json
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from .. import db
from ..secrets import redact

ToolFn = Callable[..., "ToolResult"]


@dataclass
class ToolResult:
    ok: bool
    text: str                                  # short human/LLM readable result
    data: Any = None
    undo: dict[str, Any] | None = None         # {"tool": name, "args": {...}}


@dataclass
class Tool:
    name: str
    description: str
    params: dict[str, Any]                     # JSON schema "properties"
    required: list[str]
    fn: ToolFn
    risk: str = "safe"
    untrusted_output: bool = False
    summary: Callable[[dict[str, Any]], str] | None = None
    hidden: bool = False                       # not offered to the LLM (fast-path / undo only)
    extra: dict[str, Any] = field(default_factory=dict)

    def schema(self) -> dict[str, Any]:
        return {"type": "function", "function": {
            "name": self.name, "description": self.description,
            "parameters": {"type": "object", "properties": self.params, "required": self.required}}}

    def describe(self, args: dict[str, Any]) -> str:
        if self.summary:
            try:
                return self.summary(args)
            except Exception:
                pass
        return f"{self.name}({json.dumps(args, ensure_ascii=False)})"


REGISTRY: dict[str, Tool] = {}


def tool(name: str, description: str, params: dict[str, Any] | None = None,
         required: list[str] | None = None, risk: str = "safe", untrusted_output: bool = False,
         summary: Callable[[dict[str, Any]], str] | None = None, hidden: bool = False):
    def deco(fn: ToolFn) -> ToolFn:
        REGISTRY[name] = Tool(name, description, params or {}, required or [], fn, risk,
                              untrusted_output, summary, hidden)
        return fn
    return deco


def validate_args(t: Tool, args: Any) -> dict[str, Any]:
    if not isinstance(args, dict):
        raise ValueError("args must be an object")
    for r in t.required:
        if r not in args:
            raise ValueError(f"missing arg: {r}")
    clean: dict[str, Any] = {}
    for k, v in args.items():
        spec = t.params.get(k)
        if spec is None:
            continue  # drop unknown args silently
        typ = spec.get("type")
        if typ == "string":
            if not isinstance(v, str):
                v = str(v)
            if len(v) > spec.get("maxLength", 2000):
                raise ValueError(f"{k} too long")
            if "enum" in spec and v not in spec["enum"]:
                raise ValueError(f"{k} must be one of {spec['enum']}")
        elif typ in ("integer", "number"):
            try:
                v = int(v) if typ == "integer" else float(v)
            except (TypeError, ValueError):
                raise ValueError(f"{k} must be a number")
            lo, hi = spec.get("minimum"), spec.get("maximum")
            if lo is not None and v < lo or hi is not None and v > hi:
                raise ValueError(f"{k} out of range")
        elif typ == "boolean":
            v = bool(v)
        clean[k] = v
    return clean


def execute(name: str, args: dict[str, Any], origin: str = "core") -> tuple[int, ToolResult]:
    """Run a tool NOW (approval already checked by caller) and log it."""
    t = REGISTRY.get(name)
    if t is None:
        return 0, ToolResult(False, f"unknown tool {name}")
    try:
        args = validate_args(t, args)
        res = t.fn(**args)
    except Exception as e:  # tool errors never crash the turn
        res = ToolResult(False, f"{name} failed: {redact(str(e))[:300]}")
    aid = db.x(
        "INSERT INTO actions(ts,tool,args,status,result,undo,origin) VALUES (?,?,?,?,?,?,?)",
        (time.time(), name, redact(json.dumps(args, ensure_ascii=False))[:2000],
         "done" if res.ok else "failed", redact(res.text)[:2000],
         json.dumps(res.undo) if res.undo else None, origin))
    db.emit("action", {"id": aid, "tool": name, "ok": res.ok, "text": redact(res.text)[:300],
                       "summary": t.describe(args), "undo": bool(res.undo)})
    return aid, res


# ---------- shared helpers ----------

def run(cmd: list[str], timeout: float = 15, input: str | None = None) -> subprocess.CompletedProcess:
    """No shell. argv only."""
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, input=input)


def osa(script: str, *argv: str, timeout: float = 15) -> str:
    """Run AppleScript; user data is passed as argv (never string-interpolated)."""
    p = run(["/usr/bin/osascript", "-e", script, *argv], timeout=timeout)
    if p.returncode != 0:
        raise RuntimeError(p.stderr.strip()[:300] or "osascript failed")
    return p.stdout.strip()


HOME = Path.home().resolve()
_FORBIDDEN = [HOME / "Library", HOME / ".ssh", HOME / ".gnupg", Path("/System"), Path("/usr"),
              Path("/bin"), Path("/sbin"), Path("/private/etc")]


def safe_path(p: str, must_exist: bool = True) -> Path:
    path = Path(p).expanduser().resolve()
    if not (path == HOME or HOME in path.parents or Path("/Volumes") in path.parents):
        raise ValueError("path must be inside your home folder")
    for f in _FORBIDDEN:
        if path == f or f in path.parents:
            raise ValueError("that location is off-limits")
    if must_exist and not path.exists():
        raise FileNotFoundError(str(path))
    return path
