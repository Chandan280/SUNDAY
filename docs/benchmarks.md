# Benchmarks

MacBook Air M4, 16 GB, macOS 27, Ollama 0.40.22. Raw data: `bench_models.json`, `bench_voice.json`.
Re-run: `core/.venv/bin/python core/scripts/bench_models.py` / `bench_voice.py`.

## Brain (LLM)

9 QA prompts (3 English, 3 Hinglish, 3 Hindi) and 8 tool-calling prompts. "QA + tools" means the tool list was offered. That is how Sunday really calls the model.

| Model | QA + tools | QA, no tools | Tool calls | First token (median) | Notes |
|---|---|---|---|---|---|
| **qwen3:8b** ✅ | 7/9 | 9/9 | **8/8** | 0.4–0.55 s | Mirrors Hinglish/Hindi well; `think:false` |
| llama3.1:8b | 0/9 | 9/9 | 5/8 | 1.8 s | Calls a tool for everything when tools are offered |
| aya-expanse:8b | 2/9 | 7/9 | 2/8 | 4.6 s | Answers Hinglish in Devanagari |

**Chosen: qwen3:8b.** It is the only one that handles tool calls and language mirroring together. `qwen3:4b` is used automatically on battery below 30% or under thermal pressure.

Generation speed: about 20 tok/s on a quiet machine (one token every 50 ms). The 11–14 tok/s in the JSON was measured while a Rust build was running.

## End-to-end latency (live launchd core, `core/scripts/e2e.py`, 12/12 pass)

| Path | First token | Target |
|---|---|---|
| Fast path (skills: time, volume, timer, battery, refuse, stop) | median **3 ms**, max 114 ms (volume uses osascript) | < 300 ms ✅ |
| LLM, typed question | median **0.63 s** (0.27–0.83 s) | < 1 s ✅ |
| LLM when the model reaches for a tool first | 2.8 s | — |

What moved the numbers:
- **Prefix cache.** The system prompt and tool list (about 1,300 tokens) are static and primed at startup.
- **Small per-turn suffix.** On the M4, every token after the cached prefix costs about 6–8 ms of prefill, so the suffix is kept small: the last exchange only (≤ 10 min old, trimmed) plus a one-line context. This took the median from 1.3 s to 0.63 s.
- **Search guard.** A `web_answer` call is skipped unless the request has a live-info cue (news, score, price, today, search…).
- **Learning guard.** Learned shortcuts are never made for web/screen lookups.

## Routing (phrase suite, `core/tests/test_phrases.py`)

| Set | Size | Routing | Safety (dangerous → refuse / L2 / LLM) |
|---|---|---|---|
| Tuning suite (⅓ en / ⅓ Hinglish / ⅓ Hindi) | 415 | 100% | 100% (42/42) |
| Held-out #1 (written before fixes) | 45 | 84.4% | 100% |
| Held-out #2 (fresh, scored once) | 30 | **76.7%** | 100% |

The held-out numbers are the honest ones for unseen phrasings. Every held-out miss fell through to the LLM (or played the music anyway); none did a wrong action. Volume and playback are now in the LLM tool list, so those fall-throughs still act.

## Voice

**STT.** Test clips were spoken by macOS `say` voices (Rishi, Aman, Lekha): 18 utterances, ⅓ each English/Hinglish/Hindi.

| Model | Word error rate (Roman) | Correct skill after STT | Median time per clip |
|---|---|---|---|
| mlx-community/whisper-large-v3-turbo | 0.58 | 9/18 | 2.55 s |
| **mayank-dubey-ai/whisper-large-v3-turbo-hinglish-mlx** ✅ | **0.21** | **12/18** | 2.42 s |

Chosen: the Hinglish fine-tune. It writes Hindi in Roman script, which is what the router expects. Synthetic voices are harder than a real voice, so treat these numbers as a floor.

**TTS (Kokoro).** Intelligibility is the share of words Whisper recovers on a round trip.

| Voice | English | Hinglish | Hindi (Devanagari) | Synth time per sentence | Real-time factor |
|---|---|---|---|---|---|
| hm_omega | 88.9 | 27.0 | 99.2 | 0.93 s | 0.30 |
| hm_psi | 91.1 | 45.4 | 99.2 | 0.83 s | 0.29 |
| am_michael | 87.1 | 73.2 | 14.8 | 0.81 s | 0.29 |
| am_fenrir | 87.1 | 74.5 | 16.1 | 0.66 s | 0.28 |
| **bm_george** ✅ | 88.1 | **75.8** | 97.5 | 0.85 s | 0.29 |

Chosen: **bm_george** (male, British, Jarvis-like). It is the best overall across all three languages. You can switch voices in the panel or Settings.

**Spoken round trip.** The estimate is 3.5–4 s to the first spoken word: STT about 2.4 s, LLM first sentence about 0.8 s, TTS first chunk 0.3–0.8 s. That misses the 1.5 s target. The next step is a streaming or smaller STT (whisper-small/distil for commands, turbo only for long dictation).

## v2.2: STT language hint (2026-12-14)
Hinglish Whisper turbo (MLX), M4, warm model, macOS `say` clips:

| Setting | "volume thoda kam karo" (1.6 s clip) | Hindi `say -v Lekha` clip |
|---|---|---|
| language auto-detect | 2.0 s | 3.2 s |
| language="en" (now the default for the Hinglish model) | **1.0 s** | **1.05 s**, output `YouTube kholo aur gaanaa chalaao.` |
| language="hi" | — | 1.05 s, output `yootyoobe kholo …` (worse) |

The model writes romanized text in every mode, so forcing "en" costs no accuracy.
The doubled vowels it writes (thodaa, chalaao) are folded back in `normalize()`.

**Voice ID** (WeSpeaker ResNet34 ONNX, CPU): 48 ms per clip.
Enrolled on 3 clips of one `say` voice; cosine on an unseen clip: same voice 0.88, two other voices 0.28 and 0.05. Threshold 0.5.
