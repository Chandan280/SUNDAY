# SUNDAY v2 — PROGRESS

Resume from this file alone. Branch: `v2`. v1 is tagged `v1-final` and lives in `legacy/`.

## Repo bootstrap notes
- `~/Desktop/SUNDAY` was NOT a git checkout (it held only a stale Vite scaffold + logs).
  Those files were copied to `~/Library/Application Support/Sunday/pre-v2-local-snapshot/`
  (node_modules dropped; reinstallable). The folder is now a checkout of github.com/Chandan280/SUNDAY.
- Tag `v1-final` pushed. Branch `v2` created; v1 code moved with `git mv` into `legacy/`.

## FINAL PRIORITY RULE — milestones (overrides addenda order)
Do not start the next milestone until the current one runs end-to-end and its tests pass. Tag each.
- **v2.0 MVP**: core brain + streaming, Telegram (text + voice notes, allow-list), voice in/out on
  Mac, fast path + top 25 skills (apps, volume, timers, reminders, calendar, YouTube/Music, web
  answers, files find/open), approvals + kill switch, launchd always-on, quick bar + menu bar orb,
  MORNING.md.
- **v2.1**: Claude bridge, memory + corrections learning, Dashboard, remaining system/file/browser
  skills, phrase test suite.
- **v2.2**: communication, study/coding/security-lab skills, routines, proactive scheduler,
  Tailscale + iPhone Shortcut, voice ID.
- **v2.3**: missed calls (flagged), weekly fine-tune (flagged), portfolio README.
Decision log (safer + simpler when addenda conflict):
- D1 Skills live in `core/skills/<category>/<name>.py` (catalog A1) — replaces the earlier `tools/`.
- D2 Engine code for routines/learning/Claude written early but only claimed working at v2.1/v2.2.
- D3 Core binds 127.0.0.1; the Tailscale listener (v2.2) is a separate opt-in bind to the 100.x IP only.

## Plan (original build order; superseded by milestones)
1. core: FastAPI on 127.0.0.1 + token, brain (Ollama, streaming, keep_alive=-1), memory (SQLite)
2. telegram: long-polling bot, allow-list, voice notes, approvals buttons, briefing
3. voice: ears (mlx-whisper + VAD), voice (Kokoro, streaming sentences), wake word
4. Mac tools + approvals + activity log with undo
4b. SKILLS framework + catalog (see Addendum)
5. app: Tauri 2 + React (orb, menu bar, quick bar, dashboard)
6. ops: launchd agents, log rotation, `sunday` CLI, doctor
7. claude bridge (claude -p, availability check, fallback)
8. tests: unit + e2e latency
9. missed calls (feature flag OFF)
10. README, SECURITY.md, MORNING.md, merge v2 → main

## Addendum — SKILLS CATALOG (final; replaces earlier addendum). Built after "Mac tools and approvals".
Part A (framework):
- A1 Skill registry: one module per skill in `core/skills/<category>/<name>.py` (name, description,
  examples Hi/En/Hinglish, params schema, level, run(), undo where possible, tests). Router fast-path
  patterns and LLM tool list are generated from it. No skill store. Optional MCP client, servers
  allow-listed in settings with per-tool levels.
- A2 Fast path: patterns + fuzzy + Hinglish synonyms, <300 ms, no LLM. Low confidence → LLM tool
  calling → still unclear → ask one short question.
- A3 Levels: L0 just do; L1 do + show + Undo; L2 always Yes/No first (send, delete, terminal, git push,
  shutdown/restart/logout, force quit, money, anything while untrusted content in context);
  NEVER = refuse (payments/UPI/banking, passwords/OTPs, public social posts, disabling
  firewall/Gatekeeper/FileVault, illegal).
- A4 Injection guard (delimiters + auto-L2 when tainted) with malicious page/email tests.
- A5 Context ~10 min: last app/file/song/person/folder; "isko band karo", "undo/wapas karo".
- A6 Routines: define by voice; built-ins Good morning, Study, Coding, Meeting, Break, Good night,
  Leaving home; view/edit/delete in Dashboard.
- A7 Secrets in Keychain (keyring).
Part B skills: B1 apps/windows, B2 system controls, B3 files, B4 web/browser, B5 media, B6 comms
(send = L2; WhatsApp only click-to-chat), B7 time/calendar/reminders/notes/timetable, B8 screen/
clipboard/typing, B9 study, B10 coding/dev, B11 security lab (read-only reports), B12 info/quick
answers, B13 personal (expenses, habits, journal), B14 proactive scheduler (quiet hours 23–08, ≤1
non-urgent ping/hour), B15 meeting mode, B16 missed calls (flag OFF, last), B17 self/settings by voice.
Part C: C1 ≥400-utterance phrase suite (~⅓ Hindi/English/Hinglish), ≥95% routing, ≥98% L2 safety;
C2 per-category latency in docs/benchmarks.md; C3 activity log + undo; C4 docs/skills.md generated;
C5 docs/comparison.md; C6 MORNING.md custom wake word training; C7 unbuildable-for-free → "planned".

## Addendum 3 (final)
- T1 Tailscale: optional 2nd listener ONLY on the Tailscale 100.x address, token required; iPhone
  Shortcut "Ask Sunday" (dictate → POST /v1/ask → speak reply) documented in MORNING.md; optional
  read-only dashboard over Tailscale.
- T2 Voice ID: local speaker verification (resemblyzer/speechbrain); unknown speakers → L0 info only.
- T3 Kill switch: "Sunday stop/ruko" + Telegram /stop cancel tasks, audio, pending approvals.
- T4 Watchdog launchd job: Telegram alert on crash-loop; nightly self-test.
- T5 Privacy/backup: never store raw audio; logs rotate 30 days; encrypted nightly backup to
  App Support/Sunday/backups; `sunday export`, `sunday uninstall`.
- T6 Power-aware: battery <30% or thermal pressure → smaller model + lower wake CPU; restore on AC.
- T7 `sunday update`: git pull → tests → restart; auto-rollback on failure.
- T8 README: Mermaid architecture diagram, features table, demo checklist, screenshots/ folder.

## Addendum 4 — learning loop
- L1 Corrections ("nahi", "galat", "I meant", undo right after an action) → feedback table
  (input, wrong, right); similar past corrections retrieved as few-shot before routing.
- L2 Fast-path growth: utterance → same skill 3+ successes → learned exact pattern
  (Dashboard → Learned, removable).
- L3 Preference learning (player, browser, voice speed, reply length) → shown with "forget this".
- L4 Optional weekly MLX LoRA fine-tune (OFF by default): dataset from approved convos +
  corrections (no secrets / third-party content), eval on phrase suite + held-out, promote only if
  better, keep last 3 adapters, rollback; log in docs/learning.md.
- L5 Never train on forgotten content; deleting memory removes it from future datasets.

## Status (updated 2026-12-14 06:10)

### Done — v2.0 MVP
- core: FastAPI on 127.0.0.1:8765 with token, Host allow-list and strict CORS; SSE streaming; qwen3:8b with keep_alive -1 and prefix cache primed.
- Fast path plus 49 skills (docs/skills.md); approvals L0/L1/L2/NEVER; taint guard; kill switch; Undo; ~10-min context.
- Voice: Hinglish Whisper STT (file and mic code), Kokoro bm_george TTS streamed in sentences, wake word via whisper-tiny with barge-in. Mic is untested live: TCC prompt pending.
- Telegram bot: allow-list, text/voice/photo/doc, approval buttons, event push. Tested against a mocked Telegram API; needs a real token from the user.
- Tauri app (Sunday.app): menu-bar orb panel, ⌥Space quick bar, minimal dashboard. Verified in the browser pane.
- ops: launchd agents core/telegram/ollama/app/awake(caffeinate -i -s)/watchdog/nightly, all loaded and running.
  - Agents run from `~/Library/Application Support/Sunday/runtime` (`sunday deploy`), because background processes reading ~/Desktop hang on a TCC prompt.
- docs/benchmarks.md (models, latency, voice), docs/skills.md (generated), SECURITY.md.

### Test results (2026-12-14)
- pytest: 87 passed (router, memory, approvals, guard, Telegram allow-list).
- e2e against the live launchd core: 12/12. Fast path median 3 ms; LLM first token 0.64–0.83 s for a single question, 1.2–1.4 s in a long session.
- `sunday doctor`: 7/13. Every failure is a user-only step: Telegram token/ID, Automation/Accessibility/Screen Recording, optional Claude CLI.

### Decisions
- D4: launchd jobs run from a deployed runtime copy in App Support (TCC-safe). Edit in the repo, then `sunday deploy && sunday restart`.
- D5: blocking work (skills, folder watchers) runs in threads, so a pending permission prompt can't freeze the API.
- D6: Ollama agent with NUM_PARALLEL=1 and default KV cache. Neither setting changed latency; simpler wins.
- D7: "wifi password" stays refused (NEVER) until v2.1 adds show-on-Mac-only. This is the safer option.

v2.0 tagged and merged into main (2026-12-14 ~06:15).

## v2.1 (2026-12-14)

### Done
- **Phrase suite:** 448 phrases (en 158 / Hinglish 155 / Hindi 135). Routing 100%, safety 100%. Two held-out sets score 84.4% and 76.7% on unseen phrasings (the honest numbers); every miss falls through to the LLM.
- **Routing fixes:** weekday parsing (friday/shukravar…, with "Sunday" the name not taken as the date); calendar_create fast path; 60+ Hindi loanwords in translit; filler-word stripping.
- **LLM fallback tools:** added volume_set, volume_change, music_control and music_mood, so fast-path misses still act.
- **Latency:** the per-turn suffix is trimmed (prefill costs ~6–8 ms/token on the M4). LLM first-token median went from 1.3 s to 0.63–0.72 s.
  - Search guard: web_answer is skipped without a live-info cue.
  - Learning guard: no learned shortcuts for web/screen skills.
- **Learning + Claude tests:**
  - Corrections become few-shot examples; a shortcut learned after 3 LLM hits is removed on correction; prefs; forget scrubs.
  - Bridge tested with a fake `claude` CLI: a success is logged, a failure falls back to local. Fixed the bridge's missing tmp dir.
- **Full Dashboard:**
  - Today: briefing with Play, approvals, done today, calls.
  - Activity; Memory (add/edit/forget); Learned (remove); Calls; Claude answers.
  - Settings: voice picker with preview, model, mode, hotkeys, briefing time, Telegram setup, permissions checklist with Open buttons.
  - New endpoints: /v1/doctor, /v1/voices, /v1/briefing.
- **New skills (56 total):**
  - L0/L1: wifi on/status, display_sleep, clipboard_read (untrusted + private), note_create (Apple Notes), browser_tab.
  - L2: wifi off, power (shutdown/restart/logout/sleep), empty_trash.
  - Live-tested: wifi status; the shutdown and empty-trash requests created approvals, which were cancelled.
- **Survived a reboot:** all launchd agents came back by themselves.

### Test results (v2.1)
- pytest 98 passed.
- Phrases 448/448, safety 100%.
- e2e 12/12: fast median 3 ms; LLM median 0.72 s.
- Doctor 9/13: the rest are user steps.

### Decisions
- D8: wifi **off** is L2, because it can cut Telegram/Tailscale access to the Mac.
- D9: held-out phrase sets are reported, not asserted. The tuning suite is asserted at ≥95% routing and ≥98% safety.
- D10: the build session's shell tool hung for a while (a harness issue, not the Mac). Work continued through the terminal panel.

### Moved out of v2.1
- Claude bridge *live*: needs `npm i -g @anthropic-ai/claude-code` and a login by the user.
- Faster spoken path (streaming or smaller STT) → v2.2.

v2.1 tagged and merged (2026-12-14 ~11:20).

## v2.2 (2026-12-14)

### Done
- **Communication:**
  - `message_send` (iMessage, L2).
  - `email_send`: draft is L1, send is L2.
  - `whatsapp_chat`: wa.me click-to-chat with the text pre-typed. It never sends.
  - Contacts lookup via JXA.
- **Study:** study_start / stop / stats with pomodoro; deadline_add (reminder the day before) / list / done.
- **Coding:** git_status, git_push (L2, never force), project_open (VS Code).
- **Security lab (read-only):**
  - open_ports, security_status (firewall / Gatekeeper / FileVault), file_hash.
  - Refuse rules for hacking / DDoS / scanning others.
- **Routines:**
  - The built-ins now use real skills (briefing_now, night_summary, study_*). A test checks every step exists and is ≤L1.
  - Voice definitions work in Hindi word order ("jab main X bolun toh …").
- **Proactive:** daily briefing at `briefing_time`, sent to app + Telegram once a day and skipped if the Mac was asleep all morning. Briefing parts run in parallel with an 8 s budget.
- **Remote:**
  - `sunday remote on|off|allow|status` wraps `tailscale serve`. Core stays on 127.0.0.1.
  - Tailscale-User-Login must be on `remote_allow`; only /health, /v1/ask and /v1/approvals are reachable remotely.
  - docs/remote.md has the iPhone Shortcut. Server security tests added.
- **Voice ID:**
  - `sunday/voiceid.py`: WeSpeaker ONNX on the existing onnxruntime. The voiceprint is stored in App Support (0600).
  - The voice loop passes `speaker_ok`; unknown voices may only do L0.
  - Enroll by CLI, API or the Dashboard card.
- **Faster ears:** STT went from 2.0 s to 1.0 s by forcing language "en" on the Hinglish model. Whisper's doubled-vowel spellings are folded in normalize.
- **Fix:** a weekday that is today with a time already passed now rolls forward a week.

### Test results (v2.2)
- pytest 108 passed.
- Phrases 503/503 (en 180 / hg 174 / hi 149), safety 100%.
- HELDOUT3 (new skills, fresh): 6/20 before fixes, 20/20 after (now contaminated).
- e2e 12/12: fast median 3 ms; LLM median 0.65 s.
- Doctor 9/13. All agents running.
- Live: ports, deadlines, study start/stop, and iMessage (approval created, then rejected).

### Decisions
- D11: remote access goes through `tailscale serve`, not by binding core to the tailnet IP. Core keeps its 127.0.0.1-only rule, and Tailscale supplies identity, which we allow-list.
- D12: WhatsApp is click-to-chat only (no automation of WhatsApp UI), and the user presses Send. No unofficial WhatsApp APIs.
- D13: voice ID fails **closed** when enabled. A clip that is too short or a broken model counts as not verified (L0 only); when disabled, behavior is unchanged.
- D14: the security lab is read-only and own-machine only. Scanning or attacking other hosts is on the refuse list.

### Side effects during testing
- Live "padhai shuru karo" ran the study-mode routine and opened a lofi YouTube video in Safari. Its 50 min timer was cancelled.
- System audio was muted so it doesn't play all morning (MORNING.md step 13).

### Next (v2.3)
- Missed calls (feature flag, off by default) and the weekly fine-tune (flag, off). Both need care: there is no call API on macOS, so only a FaceTime/Continuity log is possible.
- Portfolio README, docs/comparison.md, docs/learning.md.
- Expenses / habits / journal skills (tables exist).

## v2.2.1 — voice + speed + wake word + UI (2026-12-14)
### Done
- Speed: static byte-identical prompt prefix (1020 tokens); dynamic context at the end; compact tool schemas; per-turn prefill logging; Ollama health cached 60 s; 4b-instruct fallback on heat/memory pressure/low battery.
- Mic: captured in Sunday.app (cpal → 16 kHz int16 → ws://127.0.0.1:8765/v1/audio with token); NSMicrophoneUsageDescription + audio-input entitlement; `sunday doctor` records 1 s.
- STT: hi/en detection, temperature fallback, WebRTC + Silero VAD gates, hallucination filter, spoken "Sunai nahi diya" with a reason.
- Wake: openWakeWord hey_jarvis at launch (custom hey_sunday.onnx used if present); state in panel and doctor.
- TTS: Kokoro MLX, warmed at start-up, first chunk at first clause/~6 words; barge-in needs speech clearly louder than the echo.
- Quick bar: transcript clamped to 2 lines, reply scrolls inside, footer pinned.
- `sunday diag voice [--wake]`, tests/test_stt.py, scripts/session20.py, scripts/wake_eval.py.
### Test results
- pytest 120/120; phrases 503 routing 100% / safety 100%; diag voice 18/20, median first audio 2084 ms; session20 median 612 ms; wake synthetic 20/20, 0 FP/35 min.
### Not met / open
- LLM voice answers 2.7–4 s (target 1.8 s): STT encoder ~1.0 s is the floor on M4.
- Live mic tests need the user's Allow (MORNING step 14); "Hey Sunday" model needs Colab training (docs/train_wake.md).
### Next
- v2.3 (see above).

## v2.3 — complete build except phone calls (2026-12-15)
### Done
- New skills (33): expense_add/summary, habit_log/stats, journal_add/read, flashcard_add/quiz/answer/grade, timetable_add/today, calculate, convert_units (+ live currency), window (min/full/close/hide/new/tile), force_quit (L2), folder_create, file_rename/move/copy/zip, recent_files, type_text, clipboard_copy, setting_change (+restore), bluetooth; undo helpers for each.
- Brain: generic `sunday_action` tool → fast-path router → same approvals (can't bypass L2); command results spoken directly; wrapper-echo guard; Roman-only Hinglish rule.
- Dashboard: Life & study page, Routines editor (steps typed as spoken commands, validated via /v1/route); Calls page marked planned. Panel shows the real wake phrase; missed-calls toggle removed.
- Weekly fine-tune pipeline (off): dataset + filters + eval + promote/rollback (`sunday finetune [--dry-run|rollback]`), nightly hook on Sundays.
- Export includes timetable + flashcards. Stale mic error clears when audio resumes.
- Tests: every skill example with mocks, v2.3 behaviour, engine integration, websocket/CORS auth, music clip, fine-tune filters. Phrase suite 717 (≥600, Hindi ≥28%). Held-out v2.3 set. `scripts/smoke_live.py`.
- Docs: TESTING.md (90 spoken checks + bug-report section), docs/comparison.md, docs/learning.md, README, skills.md, benchmarks.
### Test results
- pytest 506 passed / 9 skipped; phrases 100% / 100%; held-out v2.3 52% first run (94% after generalizing); live smoke 33/33; diag voice 20/20, first audio 1.96 s; session20 median 933 ms; wake 20/20 synthetic, 0 FP; doctor 10/14 (rest = user steps).
### Decisions
- D15: model routing by task stays "8b for everything, 4b-instruct only on heat/memory/battery". 4b-instruct scored 6/10 on tool calls; keeping both resident costs ~2.6 GB.
- D16: the LLM keeps a small fixed tool list (cache + accuracy) plus one generic `sunday_action`, instead of 100+ tool schemas (+~4k prefix tokens ≈ +25 s cold prefill).
- D17: Bluetooth off, force quit, shutdown/restart are L2; journal is never sent to Telegram.
### Known risks (see final message)
- qwen3:8b doesn't always call `sunday_action` on unusual phrasings (5/9).
- Each Sunday.app rebuild re-asks for the microphone permission (ad-hoc signature).
- Calendar queries are slow (~5 s).
### Next
- User testing via TESTING.md; then fixes from the results. Train "Hey Sunday" on Colab.
