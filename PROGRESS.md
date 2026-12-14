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

### In progress
- v2.0 tag (MORNING.md is last).

### Next (v2.1)
- Claude bridge live (needs `claude` CLI login from the user).
- Memory and corrections UI; full Dashboard (Memory/Activity/Learned/Settings).
- Remaining system/file/browser skills; 400-phrase suite (≥95% routing, ≥98% L2 safety).
- Faster spoken path: smaller/streaming STT for commands.
