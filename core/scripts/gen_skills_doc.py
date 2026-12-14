"""Regenerate docs/skills.md from the skill registry: `.venv/bin/python scripts/gen_skills_doc.py`."""
from collections import defaultdict
from pathlib import Path

from sunday import skillkit

PLANNED = [  # catalog items not built, with the honest reason
    ("calls", "missed-call log, answering calls", "Planned, not built: macOS has no public API for incoming/missed calls; reading the FaceTime/Continuity "
     "database needs Full Disk Access and breaks between macOS versions. Flag `missed_calls` stays off."),
    ("input", "gesture mode", "Skipped by scope for v2.3 (camera always on = privacy + battery cost)."),
    ("communication", "read incoming iMessage/mail aloud", "Not planned: needs Full Disk Access to chat.db; too much access for the benefit."),
    ("system", "Wi-Fi password (show on Mac only)", "Refused by the safety rule (passwords are NEVER)."),
    ("learning", "weekly LoRA fine-tune — training step", "Partial: dataset, filters, eval, promote/rollback are built and tested; training "
     "needs `mlx-lm` + a 4.6 GB MLX copy of Qwen3-8B, and Ollama can't load MLX adapters for qwen3, so a promoted adapter "
     "is only used by mlx_lm, not by the live brain. Flag `finetune` is off."),
    ("system", "Bluetooth on/off", "Partial: works via blueutil once the Bluetooth privacy permission is granted to Sunday."),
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
