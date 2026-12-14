# Good morning, Chandan ☀️

SUNDAY **v2.2** (73 skills: messages/email/WhatsApp, study, git, security lab, briefing, voice ID, iPhone via Tailscale) is installed and running in the background (launchd), and it starts by itself at login.
Branch `v2` (merged to `main`), tags `v2.0`, `v2.1` and `v2.2`. Status and decisions are in `PROGRESS.md`, numbers in `docs/benchmarks.md`.

## 1. What works — try it in 30 seconds
1. Look for the red orb in the **menu bar** and click it. That opens the panel: Talk / Type, toggles, Brain, recent actions.
2. Press **⌥Space** for the quick bar, then type:
   - `5 min ka timer lagao` → done instantly, with an **Undo** chip
   - `capital of Japan?` → streamed answer in under 1 s (footer shows `Local · ms`)
   - `safari kholo`, `volume 30`, `battery kitni hai`, `kal ka weather`, `arijit ke gaane chalao`
   - `pay 100 to Rahul` → refused (never-list); `Sunday ruko` → stops everything
3. **⌘⇧D** opens the dashboard: Today (briefing ▶ Play), Activity with Undo, Memory, Learned, Claude answers, and Settings (voice preview, permissions checklist with Open buttons).

Works now: fast path plus 73 skills (list in `docs/skills.md`), streaming local brain (qwen3:8b), approvals with Undo, kill switch, timers/reminders/calendar, YouTube/Music, web answers, file find/open, launchd always-on, and the menu-bar orb with the quick bar.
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
8. **Claude bridge** (optional): `npm i -g @anthropic-ai/claude-code`, then run `claude` once and log in with your Pro account.
9. **Always-on.**
   - Sunday already keeps the Mac awake with the lid open (`caffeinate`, no sudo; the display still sleeps).
   - Lid closed (optional), run in Terminal: `sudo pmset -a disablesleep 1` (undo: `sudo pmset -a disablesleep 0`). ⚠️ The Air has no fan. Don't run it closed inside a bag or on a bed; it can get hot.
   - Battery health: install **AlDente** (free) yourself and cap the charge at 80%.
10. **Voice ID** (after step 2): run `sunday voice-enroll` and say the 3 sentences, or use Dashboard → Settings → *Enroll my voice*. After that, other voices can only do read-only (L0) things.
11. **iPhone** (optional, free): open Tailscale on the Mac and sign in, then follow `docs/remote.md` (`sunday remote allow you@…`, `sunday remote on`, then a 4-action Shortcut).
12. **Contacts / Messages / Mail.** The first message or email you send asks for Contacts and Automation access; click Allow.
13. **Unmute.** I muted the Mac's sound at ~11:50: a live test of "padhai shuru karo" started the study-mode routine, which opened a lofi video on YouTube. Close that Safari tab, then press the volume key (or say "unmute").

14. **Microphone for Sunday.app (v2.2.1).** The mic now lives in Sunday.app, not Python. Click **Allow** on "Sunday would like to access the microphone". If no pop-up appears: System Settings → Privacy & Security → Microphone → turn **Sunday** on, then run `sunday doctor` (it records 1 s and should show ✓ microphone). Each rebuild of the app may ask again.
15. **Wake word is "Hey Jarvis" for now.** A "Hey Sunday" model must be trained; see `docs/train_wake.md` (free Colab, ~1 h). Drop the `.onnx` into `~/Library/Application Support/Sunday/models/wake/hey_sunday.onnx` and restart.
16. **Try it:** say "Hey Jarvis", then "battery kitni hai". If it didn't hear you, it says "Sunai nahi diya, phir se boliye" and shows why.

17. **Bluetooth permission** (for "bluetooth on/off"): System Settings → Privacy & Security → **Bluetooth** → add/allow Sunday (Python), then `sunday restart`.
18. **v2.3: test by talking.** Open `TESTING.md`: 90 spoken checks with expected results and speeds. If something fails, the bottom of TESTING.md says which 3 commands to run and send.

## 3. Benchmarks and choices
- **Brain: qwen3:8b.**
  - Tool calls 8/8 and QA 9/9 across English/Hinglish/Hindi.
  - llama3.1:8b and aya-expanse:8b were much worse at tools and language mirroring.
  - qwen3:4b is used automatically on low battery.
- **Speed:**
  - Fast-path commands: median 3 ms.
  - Typed question: median 0.63–0.72 s to the first word ✅ (up to ~3 s when it first calls a tool).
  - Spoken: STT went from 2.0 s to 1.0 s (language detection skipped; the Hinglish model writes romanized text anyway). Estimated ~2.1–2.6 s to the first spoken word: better, still above the 1.5 s target.
- **Ears:** Hinglish fine-tuned Whisper turbo (word error 0.21 vs 0.58 for stock turbo).
- **Voice:** Kokoro **bm_george** (male; best overall on English/Hinglish/Hindi). Switch voices in Settings.
- **Voice ID:** WeSpeaker ResNet34 ONNX (26 MB, 48 ms). Synthetic test: enrolled voice 0.88, other voices 0.28 / 0.05 (threshold 0.5).
- Tests: pytest 108/108, phrase suite 503/503 (fresh held-out sets: 77–84% for v2.1, 30% for v2.2 skills before fixes), e2e 12/12, doctor 9/13 (the rest are your steps above).

## 4. Known issues / next
- **v2.3** (details in docs/benchmarks.md): 106 skills. New: expenses, habits, journal, flashcards, timetable, calculator/units/currency, windows, file rename/move/copy/zip, typing, settings by voice, Bluetooth. Phrase suite 717 at 100%. Live smoke 33/33 with everything restored. Spoken first audio median 1.96 s; typed first word 0.93 s.
- **Not built (honest):** taking/missed phone calls (no macOS API), gesture mode (skipped). The weekly fine-tune is built but off, and can't train until you install mlx-lm (see docs/learning.md).
- **v2.2.1 numbers** (details in docs/benchmarks.md): spoken first audio median 2.08 s (was 3.5 s); simple commands 1.4–1.8 s ✅; LLM answers 2.7–4 s ✗ (STT ~1.1 s is the floor). Typed first word median 0.61 s ✅.
- **Not yet tested with your real voice:** 20× wake word, false triggers with real music, barge-in. Synthetic: 20/20 hits, 0 false triggers in 35 min.
- Dangerous commands always ask first: shutdown/restart, empty trash, Wi-Fi off, terminal commands, file deletion.
- New phrasings for new skills often fall back to the brain at first (30% fast-path on a fresh set before tuning). Corrections and the learning loop improve this with use.
- Code changes: edit in the repo, then run `sunday deploy && sunday restart`. Agents run a copy in App Support because background jobs can't read ~/Desktop without a permission prompt.
- Overnight tests set your volume to 30% and created and cancelled a test timer.
- Next milestone: **v2.3** missed calls and weekly fine-tune (both flagged off), portfolio README.
