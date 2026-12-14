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

## v2.2.1: voice + speed + wake word (2026-12-14)
MacBook Air M4 16 GB, warm models, Ollama defaults (flash attention and q8_0 KV made no difference).

**Prompt cache.** The system prompt and tools are now byte-identical for every turn and origin; date, language, memories and the voice rule go at the end of the turn.
- Before: voice and text prompts differed, so ~1410 tokens were re-evaluated (8.7 s).
- After: prefix 1020 tokens (tool schemas shrunk from 1343). Warm prefill ~140 ms; ~85–150 new tokens per turn at ~7 ms/token.
- Typed 20-turn session (`scripts/session20.py`): median first token **612 ms**, max 2392 ms. The over-1 s turns are extra tool-call rounds, not cache misses.

**Brain models** (10 voice-style cases): qwen3:8b 9/10 (~20 tok/s); qwen3:4b 4/10 (ignores think:false); qwen3:4b-instruct-2507 6/10 (~35 tok/s, weak tools/Hindi). 8b stays the default; 4b-instruct is used only on heat, memory pressure ≥4 or low battery.

**STT** (Hinglish Whisper turbo, MLX fp16): one encoder pass, language detection limited to hi/en, temperatures 0/0.2/0.4, no conditioning on previous text. ~1.1 s per clip; the encoder alone is ~1.0 s.
Tried and rejected: q4 turbo (same speed, worse Hinglish), bf16 and mx.compile (slower), truncated audio context (loops; similarity 95 → 12).
Gates: WebRTC VAD trim (700 ms end, 10 s max, <0.4 s speech dropped), then Silero VAD (hum, fan and typing passed WebRTC and became invented Hinglish), then a hallucination filter (repeated n-grams >40%, too much text for the audio, phantom phrases).
`tests/test_stt.py`: silence, white, pink, hum, fan+clicks and keyboard noise → 0 transcripts; English/Hinglish/Hindi speech → no loops. Every rejection speaks a reason.

**TTS:** Kokoro on MLX 175–365 ms vs ONNX 544–1357 ms per first chunk, same intelligibility. It is warmed at start-up. The first chunk is spoken at the first clause, or after ~6 words.

**Spoken pipeline** (`sunday diag voice`, 20 `say` clips streamed in real time through the websocket):

| stage (median) | ms |
|---|---|
| end of speech detected | 600 |
| STT | 1133 |
| LLM first token | 340 |
| TTS first chunk | 403 |
| **first audio** | **2084** (was 3481) |

- 18/20 correct = 90%. The two misses ("mausam kaisa aayaa hai", "kitna padta") were then patched in `normalize`, so the same clips can't be re-scored fairly.
- Fast-path commands (time, battery, date, weather): 1.4–1.8 s ✅ ≤1.8 s.
- LLM answers: 2.7–4 s ✗. The floor is STT (~1.1 s) + end-of-speech (0.6 s).
- The final re-run after the early-TTS change was interrupted, so it isn't counted.

**Wake word** (openWakeWord 0.6, bundled `hey_jarvis`, threshold 0.5, `scripts/wake_eval.py`, synthetic): 20/20 hits across `say` voices; 0 false triggers in 35 min of procedural music + speech. Not yet measured: real voice at the mic, and real music.

## v2.3 (2026-12-15)
MacBook Air M4 16 GB, on battery charging at ~40%, warm models.

**Prompt cache (re-checked).** Prefix = system prompt + 16 tools + the new `sunday_action` tool (~1,100 tokens, byte-identical every turn). In a 20-turn typed session, each warm turn re-processed ~60–150 tokens (prefill 150–1,000 ms) ✅ ≤300.
Typed first token: **median 933 ms**, max 2,665 ms (turns where the brain calls a tool). v2.2.1 was 612 ms; the bigger prefix and longer history each cost a little. Target ≤1 s median: met, but with less headroom.

**Voice (`sunday diag voice`, one run, 20 clips).** 20/20 correct (2 of the clips had been patched in v2.2.1, so 18/20 is the fair number). Median: end of speech 600 ms · STT 1,103 ms · brain first token 37 ms (most of the 20 are fast-path) · TTS 338 ms · **first audio 1,958 ms**.

**Wake word (`scripts/wake_eval.py`, synthetic).** 20/20 hits ("Hey Jarvis", threshold 0.5); 0 false wakes in 35 min of procedural music + speech. Not yet measured with your real voice or real music; see TESTING.md #1–3.

**STT regression (`tests/test_stt.py`).** Silence, white/pink noise, mains hum, fan + clicks, keyboard, instrumental music → 0 transcripts, 0 loops. English/Hinglish/Hindi speech → no loops. Every rejection speaks a reason.

**Routing.**

| Set | Result |
|---|---|
| Phrase suite (717: en 260 · Hinglish 250 · Devanagari 207) | 100% routing · 100% L2 safety |
| Fresh held-out set for v2.3 skills (52), **first run** | 27/52 = **52%** fast path · safety 5/5 |
| Same set after generalizing patterns (no longer truly held-out) | 49/52 = 94% |
| Older held-out sets (v2.1/v2.2) | unchanged |
| Brain on 9 odd phrasings needing a v2.3 skill (via `sunday_action`) | 5/9 acted correctly; 4 replied without acting (now never fakes "done"; the wrapper-echo guard catches garbage) |

**Tests.** `pytest`: 515 (506 passed + 9 skipped: examples that need brain-supplied args). This includes every example of every skill run with macOS and the network mocked, engine → skill → approval → undo integration, injection, Telegram allow-list, server/websocket auth, fine-tune data filters.
**Live smoke on this Mac (`scripts/smoke_live.py`).** 33/33 correct. All L1 actions were undone, and volume, mute, dark mode, clipboard, apps, Desktop, Trash and settings were restored and checked.
Slowest live L0: calendar (5.4 s, EventKit through AppleScript), apps list (2.1 s), Bluetooth status (1.9 s).
