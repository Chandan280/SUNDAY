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
5. app: Tauri 2 + React (orb, menu bar, quick bar, dashboard)
6. ops: launchd agents, log rotation, `sunday` CLI, doctor
7. claude bridge (claude -p, availability check, fallback)
8. tests: unit + e2e latency
9. missed calls (feature flag OFF)
10. README, SECURITY.md, MORNING.md, merge v2 → main

## Status
### Done
- Repo bootstrap, v1-final tag, v2 branch, legacy/ move

### In progress
- core

### Next
- see plan
