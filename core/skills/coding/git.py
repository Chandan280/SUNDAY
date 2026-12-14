import re
import subprocess
from pathlib import Path

from skills._common import HOME, S, Result, run, skill

_ROOTS = [HOME / "Desktop", HOME / "Documents", HOME / "Projects", HOME / "code", HOME / "dev", HOME]


def _find_repo(name: str) -> Path | None:
    name = name.strip().lower()
    for root in _ROOTS:
        try:
            for d in root.iterdir():
                if d.is_dir() and d.name.lower() == name and (d / ".git").exists():
                    return d
        except OSError:
            continue
    p = run(["/usr/bin/mdfind", "-onlyin", str(HOME), f"kMDItemFSName == '{name}'c && kMDItemContentType == public.folder"], timeout=10)
    for line in p.stdout.splitlines():
        if (Path(line) / ".git").exists() and "/Library/" not in line:
            return Path(line)
    return None


def _git(repo: Path, *args: str, timeout: float = 30) -> subprocess.CompletedProcess:
    return run(["/usr/bin/git", "-C", str(repo), *args], timeout=timeout)


def _status(ctx, repo: str) -> Result:
    p = _find_repo(repo)
    if not p:
        return Result(False, ctx.t(f"No git repo called {repo} found.", f"{repo} naam ka git repo nahi mila."))
    ctx.remember("repo", repo)
    st = _git(p, "status", "-sb").stdout.strip().splitlines()
    last = _git(p, "log", "-1", "--format=%h %s (%cr)").stdout.strip()
    changed = len(st) - 1
    head = st[0].replace("## ", "") if st else "?"
    return Result(True, ctx.t(f"{p.name}: {head}. {changed} changed file(s). Last commit: {last}",
                              f"{p.name}: {head}. {changed} files badle. Last commit: {last}"))


def _push(ctx, repo: str) -> Result:
    p = _find_repo(repo)
    if not p:
        return Result(False, ctx.t(f"No git repo called {repo} found.", f"{repo} naam ka git repo nahi mila."))
    r = _git(p, "push", timeout=120)  # never --force
    out = (r.stdout + r.stderr).strip()
    return Result(r.returncode == 0, ctx.t("Pushed. ", "Push ho gaya. ") + out[-300:] if r.returncode == 0 else out[-400:])


def _open(ctx, repo: str) -> Result:
    p = _find_repo(repo)
    if not p:
        return Result(False, ctx.t(f"Couldn't find {repo}.", f"{repo} nahi mila."))
    run(["/usr/bin/open", "-a", "Visual Studio Code", str(p)])
    return Result(True, ctx.t(f"Opened {p.name} in VS Code.", f"{p.name} VS Code mein khol diya."))


_R = r"(?P<r>[a-z0-9_.\-]{2,40})"
STATUS = skill(
    "git_status", "coding", "Git status + last commit of one of his repos (read-only).", _status,
    examples=["SUNDAY repo ka git status", "git status of vulnx"], params={"repo": S}, required=["repo"], level="L0", priority=25,
    patterns=[rf"git status (?:of |for )?{_R}", rf"(?:what'?s |whats )?(?:the )?status of (?:my |the )?{_R} repo", rf"{_R} (?:repo )?(?:ka|ki) (?:git )?status(?: batao| dikhao)?"],
    parse=lambda m, c: {"repo": m.group("r")})
PUSH = skill(
    "git_push", "coding", "git push a repo (never force). Always asks first.", _push,
    examples=["SUNDAY repo push karo", "push vulnx"], params={"repo": S}, required=["repo"], level="L2", priority=25,
    patterns=[rf"(?:git )?push {_R}(?: repo)?", rf"{_R} (?:repo )?(?:ko )?push (?:karo|kardo|kar do)"],
    parse=lambda m, c: None if re.search(r"force|-f\b", m.group(0)) else {"repo": m.group("r")},
    summary=lambda a: f"git push {a.get('repo')} (no force)")
OPEN = skill(
    "project_open", "coding", "Open one of his projects in VS Code.", _open,
    examples=["SUNDAY project VS Code mein kholo", "open vulnx in vs code"], params={"repo": S}, required=["repo"], level="L0", priority=24,
    patterns=[rf"(?:open )?{_R} (?:project )?(?:in|mein|me) (?:vs ?code|code)(?: {{OPEN}})?", rf"open (?:the )?{_R} project"],
    parse=lambda m, c: {"repo": m.group("r")})
SKILL = STATUS
