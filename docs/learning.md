# Learning loop (Addendum 4)

Everything Sunday learns is local, visible in the Dashboard, and removable.

| Part | What it does | Where you see it | Status |
|---|---|---|---|
| L1 Corrections | "nahi, 30" / "galat" / "I meant …" within 2 min of an action → saved (input, wrong, right). Similar past corrections are added as hints before routing. | Dashboard → Learned | ✅ works |
| L2 Fast-path growth | The same sentence → the same skill 3+ times → becomes an exact learned shortcut (no AI needed next time). | Dashboard → Learned (remove any) | ✅ works |
| L3 Preferences | Player, browser, reply length, voice speed, picked up from what you choose and say ("chhote jawab do"). | Dashboard → Learned → Preferences, with "forget this" | ✅ works |
| L4 Weekly LoRA fine-tune | **Off by default** (`finetune` setting). Sunday night: build a dataset → train with `mlx_lm lora` → score base vs. new on the phrase suite's tool-choice task → promote only if better → keep the last 3 → `sunday finetune rollback`. | `sunday finetune --dry-run`; log in `~/Library/Application Support/Sunday/finetune/log.jsonl` | 🟡 partial (see below) |
| L5 Forgetting | Deleted memories go to a `forgotten` list; any training example containing that text is dropped. | Dashboard → Memory → Forget | ✅ works (tested) |

## Dataset rules (tested in `tests/test_learning_claude.py`)
- Only your own typed/spoken turns and Sunday's replies, plus corrections.
- Dropped: Telegram forwards, anything that held web/email/file/screen content (untrusted), anything matching a forgotten memory, anything that looks like a secret (password/OTP/PIN/token/API key, 12–19 digit numbers, long random strings).
- Raw audio is never stored, so it is never trained on.

## Why L4 is "partial"
- Training needs `mlx-lm` and an MLX copy of Qwen3-8B (~4.6 GB). It was not downloaded during the build; `sunday finetune` says so instead of pretending.
- The live brain runs in Ollama, which cannot load an MLX LoRA adapter for qwen3. A promoted adapter would only be usable through `mlx_lm`, so the benefit for daily use is small today.
- With few conversations, there is not enough clean data anyway (minimum 50 examples).
