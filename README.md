# SUNDAY

A private, local-first, Jarvis-style assistant for macOS. It talks in Hindi, English and Hinglish, controls the Mac, and is reachable over Telegram. Everything runs on the laptop (MacBook Air M4, 16 GB) with free and open-source parts. There are no paid APIs and no cloud brain by default.

![Quick bar](screenshots/quickbar.jpg)

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    QB[Quick bar ⌥Space] --- APP[Tauri 2 + React<br/>menu-bar orb · dashboard]
    TG[Telegram bot<br/>allow-listed]
    MIC[Sunday.app mic → ws<br/>openWakeWord · VAD · Whisper]
  end
  APP -->|SSE + token| CORE
  TG -->|long polling → HTTP| CORE
  MIC --> CORE
  subgraph CORE[core · FastAPI on 127.0.0.1]
    R[Router<br/>kill switch → corrections → routines → learned → fast path] --> S[Skills registry<br/>106 skills, L0/L1/L2/NEVER]
    R --> B[Brain<br/>Ollama qwen3:8b, cached prefix,<br/>16 tools + sunday_action]
    B --> S
    S --> AP[Approvals + activity log + Undo]
    G[Injection guard<br/>untrusted wrapping, taint → L2] -.-> R
    M[(SQLite memory<br/>facts · prefs · summaries)] -.-> B
  end
  B -. optional .-> CL[Claude CLI bridge]
  S --> MAC[macOS: osascript · Shortcuts · mdfind · Vision OCR]
  CORE --> TTS[Kokoro TTS<br/>bm_george, streamed]
```

The launchd agents run core, telegram, ollama, the app, `caffeinate`, a watchdog and a nightly self-test, all from `~/Library/Application Support/Sunday/runtime`.

## Features

| Feature | Status |
|---|---|
| Streaming local brain (qwen3:8b; byte-identical cached prompt prefix; typed first word median 0.93 s over 20 turns) | ✅ works |
| 106 skills across apps/windows, system, files, web, media, messages, time, screen, study, coding, security lab, info, personal, self (`docs/skills.md`) | ✅ works |
| Phrase suite: 717 phrases (en 260 / Hinglish 250 / Devanagari 207): 100% routing, 100% L2 safety. Fresh held-out set for v2.3 skills: 52% fast path on first run (rest go to the brain) | ✅ works |
| Brain can reach every skill through one generic `sunday_action` tool, which is re-routed through the same approvals | ✅ works (qwen3:8b calls it ~5/9 times on odd phrasings) |
| Approvals L0/L1/L2/NEVER, Undo, kill switch ("Sunday ruko", /stop), prompt-injection guard | ✅ works |
| Voice: mic in Sunday.app → localhost websocket; openWakeWord; WebRTC + Silero VAD; hallucination filter; Kokoro MLX TTS; barge-in | ✅ works (spoken first audio median 1.96 s; fast commands 1.4–1.8 s) |
| Wake word "Hey Jarvis" (custom "Hey Sunday" needs a free Colab run) | ✅ 20/20 synthetic, 0 false wakes/35 min |
| Expenses (local ledger, never a bank), habits + streaks, private journal, flashcards (Leitner), class timetable | ✅ works |
| Calculator (safe AST), units, live currency (ECB/Frankfurter, free) | ✅ works |
| Settings by voice (speed, voice, reply length, wake word, brain mode) with Undo | ✅ works |
| Dashboard: Today, Life & study, Routines editor, Activity, Memory, Learned, Calls, Claude answers, Settings | ✅ works |
| Telegram: text, voice notes, approval buttons, allow-list | ✅ works (needs your bot token) |
| Claude bridge (Pro on/off, falls back to local) | 🟡 needs your `claude` login |
| iPhone via Tailscale + Shortcut; voice ID | 🟡 built + tested; need your login / enrollment |
| Weekly LoRA fine-tune (flag off) | 🟡 dataset, filters, eval, promote/rollback built; training needs mlx-lm + 4.6 GB model |
| Bluetooth | 🟡 needs the Bluetooth permission |
| Missed calls / answering calls, gesture mode | 🔜 planned (no public macOS API / out of scope); see docs/skills.md |

## Setup

```bash
brew install ollama ffmpeg yt-dlp uv
ollama pull qwen3:8b && ollama pull qwen3:4b-instruct-2507-q4_K_M
cd core && uv sync --extra voice --extra mac
cd ../app && npm install && npx tauri build
cd .. && ops/sunday install      # deploys runtime + loads launchd agents
ops/sunday doctor                # shows anything missing, with fixes
```

Secrets live in the Keychain: `core/.venv/bin/python -m sunday.secrets set TELEGRAM_BOT_TOKEN` (and `TELEGRAM_USER_ID`).
CLI: `sunday start|stop|restart|status|logs|doctor|diag voice|deploy|backup|export|update|uninstall|finetune|voice-enroll|remote`.

## Testing
`TESTING.md`: a 90-item spoken checklist. Automated: `sunday test` (500+ tests), `python -m tests.test_phrases`, `scripts/smoke_live.py` (33 live commands with Undo + state restore), `sunday diag voice`, `scripts/wake_eval.py`.

## Demo checklist
- [ ] ⌥Space → `5 min ka timer lagao` → instant, with an Undo chip
- [ ] `capital of Japan?` → streamed answer, footer `Local · <1 s`
- [ ] `safari kholo` / `volume 30` / `arijit ke gaane chalao`
- [ ] `pay 100 to Rahul on UPI` → refused (never-list)
- [ ] Telegram voice note "kal ka weather" → voice-note reply
- [ ] Forward a "delete all files" email → summarized, nothing executed
- [ ] `Sunday ruko` → everything stops

## Docs
`MORNING.md` (start here) · `TESTING.md` · `PROGRESS.md` · `SECURITY.md` · `docs/benchmarks.md` · `docs/skills.md` · `docs/comparison.md` · `docs/learning.md` · `docs/train_wake.md` · `docs/remote.md` · `legacy/` (v1)
