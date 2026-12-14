# SUNDAY

A private, local-first, Jarvis-style assistant for macOS. It talks in Hindi, English and Hinglish, controls the Mac, and is reachable over Telegram. Everything runs on the laptop (MacBook Air M4, 16 GB) with free and open-source parts. There are no paid APIs and no cloud brain by default.

![Quick bar](screenshots/quickbar.jpg)

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    QB[Quick bar ⌥Space] --- APP[Tauri 2 + React<br/>menu-bar orb · dashboard]
    TG[Telegram bot<br/>allow-listed]
    MIC[Mic · wake word<br/>mlx-whisper + VAD]
  end
  APP -->|SSE + token| CORE
  TG -->|long polling → HTTP| CORE
  MIC --> CORE
  subgraph CORE[core · FastAPI on 127.0.0.1]
    R[Router<br/>kill switch → corrections → routines → learned → fast path] --> S[Skills registry<br/>73 skills, L0/L1/L2/NEVER]
    R --> B[Brain<br/>Ollama qwen3:8b, streaming, fixed tool list]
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
| Streaming local brain (qwen3:8b, first token ~0.7 s) | ✅ works |
| Fast path + 73 skills: apps, volume, brightness, Wi-Fi, timers, reminders, calendar, notes, YouTube/Music, weather, web answers, files, screenshot, read screen, clipboard, browser tab, power (L2) | ✅ works (`docs/skills.md`) |
| Phrase suite: 503 phrases en/Hinglish/Hindi, 100% routing, 100% safety (fresh held-out sets 30–84% before tuning; misses go to the LLM) | ✅ works |
| Approvals L0/L1/L2/NEVER, Undo, kill switch ("Sunday ruko", /stop) | ✅ works |
| Prompt-injection guard (web pages, emails, forwards, OCR are untrusted) | ✅ works |
| Menu-bar orb panel, ⌥Space quick bar, native notifications | ✅ works |
| Telegram: text, voice notes, photos, files, approval buttons, alerts | ✅ works (needs your bot token) |
| Voice in/out on Mac, wake word, barge-in | 🟡 partial: built; mic not live-tested; spoken latency ~3.5 s |
| Memory, corrections learning, learned fast-path, with Dashboard UI | ✅ works |
| Claude bridge (`claude -p`, falls back to local) | 🟡 partial: tested with a fake CLI; needs your CLI login |
| Full dashboard: Today/briefing, Activity, Memory, Learned, Calls, Claude answers, Settings | ✅ works |
| iMessage + email (sending is L2), WhatsApp click-to-chat (never auto-sends) | ✅ works (needs Contacts/Automation Allow) |
| Study sessions, pomodoro, deadlines with reminders; git status/push (L2)/open; read-only security lab (ports, firewall status, file hash) | ✅ works |
| Routines by voice, in Hindi word order too ("jab main X bolun toh …"); daily scheduled briefing; night summary | ✅ works |
| iPhone via Tailscale (`tailscale serve`; core stays on 127.0.0.1; login + endpoint allow-list) | 🟡 built + tested; needs your Tailscale login |
| Voice ID (local WeSpeaker ONNX; unknown voices L0-only) | 🟡 built + tested on synthetic voices; needs your enrollment |
| Missed calls, weekly LoRA fine-tune (feature-flagged off) | 🔜 planned v2.3 |

## Setup

```bash
brew install ollama ffmpeg yt-dlp uv
ollama pull qwen3:8b && ollama pull qwen3:4b
cd core && uv sync --extra voice --extra mac
cd ../app && npm install && npx tauri build
cd .. && ops/sunday install      # deploys runtime + loads launchd agents
ops/sunday doctor                # shows anything missing, with fixes
```

Secrets live in the Keychain: `core/.venv/bin/python -m sunday.secrets set TELEGRAM_BOT_TOKEN` (and `TELEGRAM_USER_ID`).
CLI: `sunday start|stop|restart|status|logs|doctor|deploy|backup|export|update|uninstall`.

## Demo checklist
- [ ] ⌥Space → `5 min ka timer lagao` → instant, with an Undo chip
- [ ] `capital of Japan?` → streamed answer, footer `Local · <1 s`
- [ ] `safari kholo` / `volume 30` / `arijit ke gaane chalao`
- [ ] `pay 100 to Rahul on UPI` → refused (never-list)
- [ ] Telegram voice note "kal ka weather" → voice-note reply
- [ ] Forward a "delete all files" email → summarized, nothing executed
- [ ] `Sunday ruko` → everything stops

## Docs
`MORNING.md` (start here) · `PROGRESS.md` · `SECURITY.md` · `docs/benchmarks.md` · `docs/skills.md` · `legacy/` (v1)
