# Good morning, Chandan ☀️

SUNDAY **v2.1** (v2.0 MVP + learning, full dashboard, 56 skills) is installed and running in the background (launchd), and it starts by itself at login.
Branch `v2` (merged to `main`), tags `v2.0` and `v2.1`. Status and decisions are in `PROGRESS.md`, numbers in `docs/benchmarks.md`.

## 1. What works — try it in 30 seconds
1. Look for the red orb in the **menu bar** and click it. That opens the panel: Talk / Type, toggles, Brain, recent actions.
2. Press **⌥Space** for the quick bar, then type:
   - `5 min ka timer lagao` → done instantly, with an **Undo** chip
   - `capital of Japan?` → streamed answer in under 1 s (footer shows `Local · ms`)
   - `safari kholo`, `volume 30`, `battery kitni hai`, `kal ka weather`, `arijit ke gaane chalao`
   - `pay 100 to Rahul` → refused (never-list); `Sunday ruko` → stops everything
3. **⌘⇧D** opens the dashboard: Today (briefing ▶ Play), Activity with Undo, Memory, Learned, Claude answers, and Settings (voice preview, permissions checklist with Open buttons).

Works now: fast path plus 56 skills (list in `docs/skills.md`), streaming local brain (qwen3:8b), approvals with Undo, kill switch, timers/reminders/calendar, YouTube/Music, web answers, file find/open, launchd always-on, and the menu-bar orb with the quick bar.
Ready but waiting on you: Telegram (step 1), voice on the Mac (step 2).

## 2. Your steps (each under 1 minute)
1. **Telegram bot.**
   - In Telegram, open @BotFather, send `/newbot`, and copy the token. Then run:
     ```
     cd ~/Desktop/SUNDAY/core && .venv/bin/python -m sunday.secrets set TELEGRAM_BOT_TOKEN
     ```
   - Within a minute, send `/start` to your bot. It replies with your numeric ID (it only does this while no ID is set). Then run:
     ```
     .venv/bin/python -m sunday.secrets set TELEGRAM_USER_ID
     ```
     Both values go into the macOS Keychain, never into git. Strangers are ignored and logged.
2. **Permission pop-ups.** Some may already be waiting on screen: click **Allow** for *Python* (microphone, Desktop/Downloads/Documents folders, "System Events").
3. **Accessibility + Screen Recording.** In System Settings → Privacy & Security → *Accessibility* and *Screen Recording*, click **+** and add:
   `/opt/homebrew/Cellar/python@3.12/3.12.13/Frameworks/Python.framework/Versions/3.12/Resources/Python.app`
   Then run `~/Desktop/SUNDAY/ops/sunday restart`.
4. **Check.** Run `~/Desktop/SUNDAY/ops/sunday doctor`. Every ✗ prints its fix or a link to the right Settings pane.
5. **`sunday` on your PATH** (optional):
   ```
   mkdir -p ~/.local/bin && ln -sf ~/Desktop/SUNDAY/ops/sunday ~/.local/bin/sunday && echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
   ```
6. **Safari** → Settings → Advanced → *Show features for web developers*. Then Develop menu → **Allow JavaScript from Apple Events**. This lets Sunday pause/skip YouTube.
7. **Do Not Disturb by voice.** In the Shortcuts app, make two shortcuts named `Sunday Focus On` and `Sunday Focus Off` (action: *Set Focus* → Do Not Disturb on/off).
8. **Claude bridge** (v2.1, optional): `npm i -g @anthropic-ai/claude-code`, then run `claude` once and log in with your Pro account.
9. **Always-on.**
   - Sunday already keeps the Mac awake with the lid open (`caffeinate`, no sudo; the display still sleeps).
   - Lid closed (optional), run in Terminal: `sudo pmset -a disablesleep 1` (undo: `sudo pmset -a disablesleep 0`). ⚠️ The Air has no fan. Don't run it closed inside a bag or on a bed; it can get hot.
   - Battery health: install **AlDente** (free) yourself and cap the charge at 80%.

## 3. Benchmarks and choices
- **Brain: qwen3:8b.**
  - Tool calls 8/8 and QA 9/9 across English/Hinglish/Hindi.
  - llama3.1:8b and aya-expanse:8b were much worse at tools and language mirroring.
  - qwen3:4b is used automatically on low battery.
- **Speed:**
  - Fast-path commands: median 3 ms.
  - Typed question: median 0.63–0.72 s to the first word ✅ (up to ~3 s when it first calls a tool).
  - Spoken: about 3.5–4 s to the first spoken word ❌ (target 1.5 s; STT is the bottleneck).
- **Ears:** Hinglish fine-tuned Whisper turbo (word error 0.21 vs 0.58 for stock turbo).
- **Voice:** Kokoro **bm_george** (male; best overall on English/Hinglish/Hindi). Switch voices in Settings.
- Tests: pytest 98/98, phrase suite 448/448 (held-out 77–84%), e2e 12/12, doctor 9/13 (the rest are your steps above).

## 4. Known issues / next
- **Mic, wake word and barge-in weren't tested live.** They need the microphone permission (step 2). The wake word uses whisper-tiny on speech bursts. For a real "Hey Sunday" model, train one with openWakeWord:
  - Use their Colab "automatic model training" notebook with the phrase `hey sunday`.
  - Download the `.onnx` into `~/Library/Application Support/Sunday/models/wake/`.
  - Wiring it in is planned.
- The spoken path is too slow: a smaller/streaming STT for short commands is next.
- Dangerous commands always ask first: shutdown/restart, empty trash, Wi-Fi off, terminal commands, file deletion.
- Some built-in routines (good morning, study mode) reference skills that come in v2.2, so they skip those steps.
- Code changes: edit in the repo, then run `sunday deploy && sunday restart`. Agents run a copy in App Support because background jobs can't read ~/Desktop without a permission prompt.
- Overnight tests set your volume to 30% and created and cancelled a test timer.
- Next milestones: **v2.1** Claude bridge, memory UI, 400-phrase suite → **v2.2** communication, study/coding, routines, Tailscale, voice ID → **v2.3** missed calls and fine-tune (both flagged off).
