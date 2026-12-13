# SUNDAY v2 — PROGRESS

Resume from this file alone. Branch: `v2`. v1 is tagged `v1-final` and lives in `legacy/`.

## Repo bootstrap notes
- `~/Desktop/SUNDAY` was NOT a git checkout (it held only a stale Vite scaffold + logs).
  Those files were copied to `~/Library/Application Support/Sunday/pre-v2-local-snapshot/`
  (node_modules dropped; reinstallable). The folder is now a checkout of github.com/Chandan280/SUNDAY.
- Tag `v1-final` pushed. Branch `v2` created; v1 code moved with `git mv` into `legacy/`.

## Plan (build order)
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

## Status
### Done
- Repo bootstrap, v1-final tag, v2 branch, legacy/ move

### In progress
- core

### Next
- see plan
