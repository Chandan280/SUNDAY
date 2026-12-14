import subprocess

from skills._common import HOME, Result, skill


def _run(ctx, command: str) -> Result:
    p = subprocess.run(["/bin/zsh", "-lc", command], capture_output=True, text=True, timeout=120, cwd=str(HOME))
    out = (p.stdout + ("\n" + p.stderr if p.stderr else "")).strip()
    return Result(p.returncode == 0, f"exit {p.returncode}\n{out[-3000:]}" if out else f"exit {p.returncode}")


def _parse(m, ctx):
    c = (m.groupdict().get("c") or "").strip().strip("`")
    raw = getattr(ctx, "raw", "") or ""
    i = raw.lower().find(c)
    if c and i >= 0:
        c = raw[i:i + len(c)]  # keep original case
    return {"command": c} if c else None


SKILL = skill(
    "run_terminal", "dev", "Run a terminal command. ALWAYS asks first and shows the full command.", _run,
    examples=["run command: ls ~/Desktop", "terminal mein `git status` chalao", "run `brew update`"],
    params={"command": {"type": "string", "maxLength": 1000}}, required=["command"], level="L2", priority=8,
    patterns=[r"(?:run|execute)(?: the)?(?: terminal)? command[: ]+(?P<c>.+)", r"run `(?P<c>.+)`",
              r"terminal (?:mein|me|pe) [`]?(?P<c>.+?)[`]? (?:chalao|run karo|chala do)"],
    parse=_parse, summary=lambda a: f"Run in Terminal:\n$ {a.get('command')}")
