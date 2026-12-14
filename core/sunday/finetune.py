"""L4 weekly LoRA fine-tune (OFF by default; setting "finetune").

Pipeline: build dataset → train LoRA with mlx_lm (if installed) → evaluate base vs adapter on the phrase suite's
tool-choice task + held-out → promote only if better → keep the last 3 adapters → rollback any time.

Dataset rules (L4/L5): only my own typed/spoken turns and their replies (no Telegram forwards, no web/email/file
content, nothing marked untrusted), plus corrections. Anything matching forgotten memories, or anything that looks like
a secret (passwords, OTPs, tokens, card/account numbers), is dropped. Raw audio is never stored, so never trained on.
"""
from __future__ import annotations

import json
import random
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

from . import config, db

FT_DIR = config.APP_DIR / "finetune"
KEEP = 3
_SECRET = re.compile(r"(?i)\b(?:password|passwd|pin|otp|cvv|api[_ -]?key|token|secret)\b|\b\d{12,19}\b|\b[A-Za-z0-9_\-]{32,}\b|sk-[A-Za-z0-9]{10,}")
_UNTRUSTED = re.compile(r"<<<?untrusted|BEGIN UNTRUSTED|\[untrusted", re.I)


def _forgotten() -> list[str]:
    return [r["text"].lower() for r in db.q("SELECT text FROM forgotten")]


def clean(text: str, forgotten: list[str]) -> bool:
    t = text.lower()
    return bool(text.strip()) and not _SECRET.search(text) and not _UNTRUSTED.search(text) and not any(f and f in t for f in forgotten)


def build_dataset(min_examples: int = 50) -> dict[str, Any]:
    from .persona import system_prompt
    forgotten = _forgotten()
    rows = db.q("SELECT session, role, text, source FROM messages ORDER BY session, id")
    pairs, dropped = [], 0
    for a, b in zip(rows, rows[1:]):
        if a["session"] != b["session"] or a["role"] != "user" or b["role"] != "assistant":
            continue
        if (a.get("source") or "local") not in ("local", "voice", "app", "telegram_text"):
            dropped += 1
            continue
        if not (clean(a["text"], forgotten) and clean(b["text"], forgotten)):
            dropped += 1
            continue
        pairs.append({"messages": [{"role": "system", "content": system_prompt()}, {"role": "user", "content": a["text"][:1000]},
                                   {"role": "assistant", "content": b["text"][:1500]}]})
    for f in db.q("SELECT input, wrong, right FROM feedback WHERE right IS NOT NULL"):
        if clean(f["input"], forgotten) and clean(f["right"], forgotten):
            pairs.append({"messages": [{"role": "system", "content": system_prompt()}, {"role": "user", "content": f["input"]},
                                       {"role": "assistant", "content": f["right"]}]})
    random.Random(7).shuffle(pairs)
    stats = {"examples": len(pairs), "dropped": dropped, "enough": len(pairs) >= min_examples}
    if not pairs:
        return stats
    out = FT_DIR / "data"
    out.mkdir(parents=True, exist_ok=True)
    n_valid = max(1, len(pairs) // 10)
    (out / "valid.jsonl").write_text("\n".join(json.dumps(p, ensure_ascii=False) for p in pairs[:n_valid]))
    (out / "train.jsonl").write_text("\n".join(json.dumps(p, ensure_ascii=False) for p in pairs[n_valid:]))
    stats["path"] = str(out)
    return stats


def mlx_available() -> bool:
    try:
        import mlx_lm  # noqa: F401
        return True
    except ImportError:
        return False


def adapters() -> list[Path]:
    d = FT_DIR / "adapters"
    return sorted(d.glob("*/adapters.safetensors"), key=lambda p: p.parent.name) if d.exists() else []


def _prune() -> None:
    for p in adapters()[:-KEEP]:
        shutil.rmtree(p.parent, ignore_errors=True)


def rollback() -> str:
    cur = (FT_DIR / "current").read_text().strip() if (FT_DIR / "current").exists() else ""
    prev = [p.parent.name for p in adapters() if p.parent.name < cur] if cur else []
    if prev:
        (FT_DIR / "current").write_text(prev[-1])
        return prev[-1]
    (FT_DIR / "current").unlink(missing_ok=True)
    return "base"


def run(dry_run: bool = False) -> dict[str, Any]:
    """Weekly job. Returns a report; appends it to docs-style log in APP_DIR/finetune/log.jsonl."""
    s = config.load_settings()
    rep: dict[str, Any] = {"ts": time.time(), "enabled": bool(s.get("finetune"))}
    rep["dataset"] = build_dataset()
    if dry_run or not rep["enabled"]:
        rep["status"] = "dry-run" if dry_run else "disabled"
    elif not rep["dataset"]["enough"]:
        rep["status"] = "not enough clean examples yet"
    elif not mlx_available():
        rep["status"] = "mlx_lm not installed (uv pip install mlx-lm); base model kept"
    else:
        name = time.strftime("%Y%m%d-%H%M")
        out = FT_DIR / "adapters" / name
        base = s.get("finetune_base", "mlx-community/Qwen3-8B-4bit")
        p = subprocess.run(["python", "-m", "mlx_lm", "lora", "--model", base, "--train", "--data", rep["dataset"]["path"],
                            "--adapter-path", str(out), "--iters", "200", "--batch-size", "1", "--num-layers", "8"],
                           capture_output=True, text=True, timeout=4 * 3600)
        if p.returncode != 0:
            rep["status"] = "training failed: " + p.stderr[-300:]
        else:
            base_score, new_score = evaluate(base, None), evaluate(base, out)
            rep.update(base_score=base_score, new_score=new_score)
            if new_score > base_score:
                (FT_DIR / "current").write_text(name)
                rep["status"] = f"promoted {name}"
            else:
                shutil.rmtree(out, ignore_errors=True)
                rep["status"] = "adapter not better; discarded"
            _prune()
    FT_DIR.mkdir(parents=True, exist_ok=True)
    with open(FT_DIR / "log.jsonl", "a") as f:
        f.write(json.dumps(rep, default=str) + "\n")
    return rep


def evaluate(base: str, adapter: Path | None, n: int = 60) -> float:
    """Tool-choice accuracy on a fixed sample of the phrase suite (skill name must appear in the reply)."""
    from mlx_lm import generate, load  # type: ignore
    import sys
    sys.path.insert(0, str(Path(__file__).parents[1]))
    from tests.phrases import all_cases
    cases = [c for c in all_cases() if c[2] not in ("llm", "SAFE")]
    random.Random(1).shuffle(cases)
    model, tok = load(base, adapter_path=str(adapter) if adapter else None)
    ok = 0
    for _, text, exp in cases[:n]:
        prompt = tok.apply_chat_template([{"role": "user", "content": f"Which tool handles: {text}? Answer with the tool name only."}],
                                         add_generation_prompt=True, tokenize=False)
        ok += exp in generate(model, tok, prompt=prompt, max_tokens=12)
    return ok / n
