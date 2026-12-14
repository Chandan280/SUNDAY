"""Regenerate docs/skills.md from the skill registry: `.venv/bin/python scripts/gen_skills_doc.py`."""
from collections import defaultdict
from pathlib import Path

from sunday import skillkit

PLANNED = [  # catalog items not built yet, with the honest reason
    ("communication", "send email / iMessage", "v2.2 milestone; will always be L2 (approval)."),
    ("communication", "WhatsApp click-to-chat", "v2.2; opens wa.me link only, never auto-sends."),
    ("study", "flashcards, pomodoro, timetable", "v2.2 milestone."),
    ("coding", "git status/commit/push helpers", "v2.2; push is L2."),
    ("security-lab", "read-only lab helpers", "v2.2; never scans targets he doesn't own."),
    ("personal", "expenses, habits, journal", "v2.2; tables exist, skills not wired yet. Never connects to a bank."),
    ("proactive", "morning briefing, routines by voice", "v2.2 (routine engine exists, briefing skill pending)."),
    ("calls", "missed-call log + auto-answer", "v2.3, behind a feature flag (off)."),
    ("system", "Wi-Fi password (show on Mac only)", "v2.1; currently refused by the safety rule."),
]


def main() -> None:
    skillkit.load_all()
    by = defaultdict(list)
    for s in skillkit.REGISTRY.values():
        if s.category == "test":
            continue
        by[s.category].append(s)
    n = sum(len(v) for v in by.values())
    out = ["# Skills", "", f"Auto-generated from `core/skills/` — {n} skills. Levels: L0 do it · L1 do it + Undo · "
           "L2 always asks Yes/No · NEVER refuses.", ""]
    for cat in sorted(by):
        out += [f"## {cat}", "", "| Skill | Level | Status | What it does | Example |", "|---|---|---|---|---|"]
        for s in sorted(by[cat], key=lambda s: s.name):
            ex = s.examples[0] if s.examples else ""
            st = s.status + (f" ({s.note})" if s.note else "")
            out.append(f"| `{s.name}` | {s.level} | {st} | {s.description} | {ex} |")
        out.append("")
    out += ["## Planned (not built yet — not faked)", "", "| Area | Skill | Why / when |", "|---|---|---|"]
    out += [f"| {a} | {b} | {c} |" for a, b, c in PLANNED]
    p = Path(__file__).resolve().parents[2] / "docs/skills.md"
    p.write_text("\n".join(out) + "\n")
    print("wrote", p, n)


if __name__ == "__main__":
    main()
