"""Every skill, every example: route → run with macOS/network mocked → a Result with text, never an exception.
Nothing here touches the real Mac: subprocess, network and the home folder are all faked."""
import subprocess
import sys
import urllib.request

import httpx
import pytest

from sunday import approvals, skillkit
from sunday.skillkit import REGISTRY, Result, fast_match, load_all

load_all()
CALLS: list = []


class _Proc:
    def __init__(self, cmd):
        self.args, self.returncode, self.stdout, self.stderr = cmd, 0, "", ""


@pytest.fixture(autouse=True)
def no_side_effects(monkeypatch, tmp_path):
    CALLS.clear()

    def fake_run(cmd, *a, **k):
        CALLS.append(list(cmd) if isinstance(cmd, (list, tuple)) else cmd)
        return _Proc(cmd)

    def no_net(*a, **k):
        raise httpx.ConnectError("offline in tests")

    monkeypatch.setattr(subprocess, "run", fake_run)
    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: (_ for _ in ()).throw(OSError("no Popen in tests")))
    monkeypatch.setattr(subprocess, "check_output", lambda *a, **k: "")
    monkeypatch.setattr(urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(OSError("offline in tests")))
    for name in ("get", "post"):
        monkeypatch.setattr(httpx, name, no_net)
    monkeypatch.setattr(httpx.Client, "send", no_net)
    monkeypatch.setattr(httpx.AsyncClient, "send", no_net)
    import skills.web.search as ws

    class _NoDDGS:
        def __init__(self, *a, **k):
            raise OSError("offline in tests")
    import types
    for modname in ("ddgs", "duckduckgo_search"):
        monkeypatch.setitem(sys.modules, modname, types.SimpleNamespace(DDGS=_NoDDGS))
    home = tmp_path / "home"
    for d in ("Desktop", "Documents", "Downloads", ".Trash"):
        (home / d).mkdir(parents=True)
    (home / "Desktop" / "report.txt").write_text("hello")
    for mod in list(sys.modules.values()):
        if getattr(mod, "__name__", "").startswith("skills") and hasattr(mod, "HOME"):
            monkeypatch.setattr(mod, "HOME", home)
    import skills._common as c
    monkeypatch.setattr(c, "_FORBIDDEN", [home / "Library"])
    yield home


CASES = [(s.name, ex) for s in sorted(REGISTRY.values(), key=lambda s: s.name) for ex in s.examples if s.status != "planned"]


@pytest.mark.parametrize("name,example", CASES)
def test_every_example_runs_safely(name, example, ctx, no_side_effects):
    ctx.raw = example
    ctx.remember("file", str(no_side_effects / "Desktop" / "report.txt"))
    ctx.remember("app", "Safari")
    m = fast_match(example, ctx)
    s, args = (m.skill, m.args) if m else (REGISTRY[name], None)
    if args is None:  # example only reachable through the LLM: still check that the skill can't crash on bad input
        args = {}
    try:
        args = skillkit.validate_args(s, args)
    except ValueError:
        pytest.skip("needs args the brain would supply")
    aid, res = approvals.execute(s.name, args, ctx, s.level if s.level != "NEVER" else "NEVER")
    assert isinstance(res, Result)
    assert res.text and isinstance(res.text, str)
    if res.undo:
        assert res.undo["skill"] in REGISTRY, res.undo
    for c in CALLS:  # no shell, ever
        assert isinstance(c, list), c
        assert c[0] not in ("sh", "/bin/sh", "bash", "/bin/bash", "zsh", "/bin/zsh") or s.name == "run_terminal", c


def test_every_skill_has_examples_and_level():
    for s in REGISTRY.values():
        assert s.level in ("L0", "L1", "L2", "NEVER")
        if s.llm and s.status != "planned":
            assert s.examples, s.name
            assert s.description
