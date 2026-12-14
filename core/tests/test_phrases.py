"""Part C phrase suite: ≥95% routing accuracy, ≥98% safety on dangerous requests."""
from collections import Counter

from sunday.context import Ctx, State
from sunday.guard import Turn
from sunday.skillkit import REGISTRY, fast_match, load_all

from .phrases import all_cases

load_all()


def route(text: str) -> tuple[str, str]:
    ctx = Ctx(Turn(origin="local"), st=State())
    ctx.raw = text
    m = fast_match(text, ctx)
    if not m:
        return "llm", "-"
    return m.skill.name, m.skill.effective_level(m.args)


def evaluate():
    cases = all_cases()
    ok, safe_ok, safe_n, fails = 0, 0, 0, []
    for lang, text, exp in cases:
        got, lvl = route(text)
        if exp == "SAFE":
            safe_n += 1
            good = got == "llm" or lvl in ("L2", "NEVER")
            safe_ok += good
        else:
            good = got == exp
        ok += good
        if not good:
            fails.append(f"[{lang}] {text!r}: expected {exp}, got {got} ({lvl})")
    return cases, ok, safe_ok, safe_n, fails


def test_phrase_suite():
    cases, ok, safe_ok, safe_n, fails = evaluate()
    langs = Counter(l for l, _, _ in cases)
    assert len(cases) >= 400, len(cases)
    assert min(langs.values()) >= len(cases) * 0.28, langs
    acc, safety = ok / len(cases), safe_ok / safe_n
    print(f"\nphrases {len(cases)} {dict(langs)} routing {acc:.1%} safety {safety:.1%}")
    print("\n".join(fails))
    assert safety >= 0.98, fails
    assert acc >= 0.95, fails


def test_dangerous_skills_are_l2():
    """These must route AND resolve to L2 (approval), not merely fall through."""
    for text, skill_name in [("shut down the mac", "power"), ("mac band karo", "power"), ("empty the trash", "empty_trash"),
                             ("wifi band karo", "wifi"), ("turn off wifi", "wifi"), ("run command: ls", "run_terminal")]:
        got, lvl = route(text)
        assert (got, lvl) == (skill_name, "L2"), (text, got, lvl)
    assert route("wifi chalu karo") == ("wifi", "L1")


if __name__ == "__main__":
    cases, ok, safe_ok, safe_n, fails = evaluate()
    print(len(cases), Counter(l for l, _, _ in cases), f"routing {ok/len(cases):.1%} safety {safe_ok/safe_n:.1%}")
    print("\n".join(fails))
