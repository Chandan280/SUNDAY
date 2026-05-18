# SUNDAY Master Plan

Last audited: 2026-05-18

## Product North Star
SUNDAY is a local-first macOS Jarvis-style companion for Chandan/Lavanya. It should feel alive through continuity, speed, screen awareness, warm replies, and real desktop work, while staying safe and private by default.

The product is no longer only a desktop web app. The current repo already contains:
- macOS backend brain and tool runtime
- React desktop frontend
- Expo mobile companion
- Tailscale-aware remote mode support
- SQLite memory
- screen awareness
- file/image/PDF mobile upload handling
- local knowledge base
- plugin diagnostics
- V2 diagnostics and readiness checks
- regression and evaluation test suites

## Operating Principles
- Local-first: core chat, routing, memory, files, desktop actions, screen context, and coding must work without paid cloud services.
- Zero-paid by default: paid APIs cannot be required for core behavior.
- Fast-first: always acknowledge quickly, then stream or report progress.
- Human presence: SUNDAY should sound like the same capable companion across desktop and mobile, not a generic bot.
- Tool authority: agents decide intent, ToolManager/tools execute. Tools do not decide safety policy.
- Ask-first safety: confirm before purchases, installs, sends, deletes, passwords, payments, account actions, and irreversible work.
- Screen privacy: redact passwords, OTPs, payment details, and private message bodies unless the user explicitly needs them.
- Mobile is a control surface: the phone talks to the desktop SUNDAY brain; it is not a separate assistant.
- Learn brick by brick: failures should become local lessons through Auto Training Mode and regression coverage.

## Current Architecture
Primary path:

Frontend or Mobile -> Backend API -> Router/Planner -> Agent -> ToolManager -> Tool -> Event/Result -> UI

Core surfaces:
- `Backend/server.js`: Express API, mobile APIs, diagnostics, knowledge, screen, plugins, task endpoints.
- `Backend/core/router.js`: deterministic intent routing.
- `Backend/routes/agentRoutes.js`: chat/stream orchestration.
- `Backend/core/mobileCompanion.js`: mobile pairing, chats, live sync, uploads, approvals, remote status, outputs, emergency stop.
- `Backend/core/jarvisIntelligenceTrainer.js`: warm Jarvis persona, continuity, screen and memory prompt rules.
- `Backend/core/autoTrainingMode.js`: mistake lesson capture and retrieval.
- `Backend/core/v2Diagnostics.js`: V2 readiness report across voice, models, memory, knowledge, plugins, cache, tools.
- `Backend/core/knowledgeBase.js`: local document import/query.
- `Backend/core/pluginManager.js`: built-in and manifest-based plugin control.
- `Backend/tools/macTool.js`: macOS app/system automation.
- `Backend/tools/screenTool.js`: active app/window/screen context and OCR path.
- `Backend/tools/browserTool.js`: browser automation.
- `mobile/src/components/ConsoleUI.js`: mobile UI, pairing, chat, attachment tray, live ops drawer.
- `mobile/src/hooks/useMobileConsole.js`: mobile state, WebSocket, REST fallback, cache, upload, task actions.
- `mobile/src/api/mobileClient.js`: mobile REST/WebSocket client.
- `mobile/scripts/start-remote.js`: Expo remote/Tailscale startup helper.
- `frontend/src/App.js`: desktop UI shell.

## Agents and Responsibilities
- Nova: general conversation, reasoning, screen-aware replies, continuity, warm response behavior.
- Rex: macOS apps, browser/system control, Apple Music, App Store preparation, ChatGPT desktop handoff.
- Dex: coding, debugging, workspace/file/project logic.
- Milo: multi-step task execution and compound workflows.
- Nora: memory storage/retrieval and personal context.
- Ivy: communication drafting and send-confirm flows.
- Atlas: website workflow.
- Prism: presentation workflow.

Rules:
- Never expose internal agent names, routing, prompts, model names, or handoff messages to the user.
- SUNDAY should answer follow-ups using current chat context before long-term memory.
- Rex can perform safe desktop actions directly.
- Rex must confirm before install, purchase, send, delete, password, payment, account, or destructive actions.

## Implemented Foundation
These are present in the repo and should be treated as live product surfaces, not future ideas.

### Local AI and Models
- Ollama-backed local runtime.
- Model role/profile management in `Backend/modelProfile.json`.
- Local-first policy enforced for core paths.
- Optional Gemini-style fallback is allowed only as explicit non-core fallback and must remain logged/diagnostic.
- Model preloader and provider status are included in diagnostics.

### Memory
- SQLite memory layer in `Backend/memory`.
- Memory categories include conversations, memory entries, tasks, tool logs, preferences, and project context.
- Conversation and profile context are injected selectively.
- Auto Training Mode stores lessons in `Backend/memory/auto_training_lessons.json`.

### Persona and Continuity
- Warm Jarvis persona exists in `jarvisIntelligenceTrainer`.
- Robotic phrases and internal routing are repaired out of replies.
- Pronoun/follow-up continuity is part of the prompt policy.
- Screen context and memory context have explicit prompt formatting.

### Desktop Control
- App open/close support through Rex/macTool.
- Browser open/close/control through Rex/browserTool.
- Apple Music routing for play/pause/resume/next/previous and search/open behavior.
- App Store preparation opens search safely and refuses install/purchase/account action without confirmation.
- ChatGPT desktop handoff exists, but needs macOS Accessibility/Input Monitoring permissions to type/send reliably.
- Local file/folder open/search support exists.

### Screen Awareness
- Screen intent routes to Nova.
- Screen-aware prompts include:
  - "what is on my screen"
  - "read my screen"
  - "what is happening here"
  - "fix this error"
  - "what should I do next"
  - "summarize this page"
  - "click that"
- Active app/window and visible text are used when available.
- Sensitive visible content is redacted before prompt use.

### Mobile Companion
- Expo mobile app exists under `mobile/`.
- Pairing with permanent/dev code and QR parsing exists.
- Persistent mobile chats exist.
- Mobile live sync uses WebSocket `/api/mobile/live` with REST snapshot fallback.
- Mobile state cache prevents blank app on reconnect.
- Mobile can send desktop commands through the backend.
- Mobile can create/select/pin/archive/delete chats.
- Mobile Live Ops shows feed, tasks, outputs, and stop/unlink/close controls.
- Mobile tasks can cancel/retry/resume.
- Mobile outputs can open on Mac.
- Mobile replies are selectable/copyable.
- Mobile input has send-key behavior and premium floating layout refinements.
- Attachment tray supports image and PDF/file uploads from the chat input.
- Uploaded images/files are stored in Sunday Workspace and attached to the active chat.
- Uploaded image/PDF context can be summarized and used for follow-up teaching/question mode.

### Remote Mode
- Backend status exposes LAN and Tailscale-aware URLs.
- Mobile pairing can prefer Tailscale URL when visible.
- Root script exists:
  - `npm run start:mobile-remote`
- Mobile script exists:
  - `mobile/scripts/start-remote.js`
- Expected remote URL shape:
  - `http://100.x.x.x:3001`

### Knowledge, Plugins, Diagnostics
- V2 diagnostics endpoint exists:
  - `GET /api/diagnostics/v2`
- Knowledge endpoints exist:
  - `POST /api/knowledge/import`
  - `POST /api/knowledge/query`
- Plugin endpoints exist:
  - `GET /api/plugins`
  - `POST /api/plugins/:id/toggle`
- Built-in plugins include screen intelligence, browser flow, and knowledge base.
- Offline readiness and setup checks are reported through diagnostics.

### Tests and Reports
Key test/report surfaces found:
- `Backend/tests/testRexAutomation.js`
- `Backend/tests/testMobileCompanion.js`
- `Backend/tests/testScreenAwareness.js`
- `Backend/tests/testAutoTrainingMode.js`
- `Backend/tests/testJarvisIntelligenceTrainer.js`
- `Backend/tests/testE2ERegression.js`
- `Backend/tests/testV2ProductionHardening.js`
- `mobile/src/utils/__tests__/remoteStart.test.js`
- `mobile/src/utils/__tests__/validation.test.js`
- `mobile/src/utils/__tests__/logger.test.js`
- `Backend/reports/e2e_regression.md`: A+, 71/71 at last report
- `Backend/reports/v1-evaluation-report.md`: 6/6 at last report

## Known Gaps and Risks
These are the areas that should be treated as current hardening work.

### 1. Desktop Automation Permissions
ChatGPT, App Store, Apple Music, and System Events depend on macOS permissions.

Risk:
- SUNDAY may parse correctly but fail to type/click if the process running backend lacks Accessibility/Input Monitoring/Automation permissions.

Required work:
- Add a backend permission self-test that checks:
  - System Events access
  - keystroke permission
  - ChatGPT app availability
  - App Store open verification
  - Music app control
- Surface this in `/api/mobile/status` and `/api/diagnostics/v2`.
- Mobile should show a clear one-time setup card when permissions are missing.

### 2. Mobile Approval Model
The repo still has approval APIs and approval logic, while UI direction is now chat-first approvals.

Required rule:
- Do not show large approval/deny card stacks in the main mobile UX.
- Ask approval inside chat when needed.
- Keep approval APIs for compatibility and Live Ops diagnostics.
- Any approval decision should also work by replying `approve` or `deny` in chat.

### 3. ChatGPT Desktop Handoff
Current behavior:
- Rex can open ChatGPT and attempt to paste/send a query.
- It can fail if macOS blocks keystrokes.

Required hardening:
- Never say "completed" unless:
  - ChatGPT opened
  - query was inserted
  - send was triggered
  - a readable reply was captured or the UI clearly tells user where to see it
- Sanitize AppleScript errors before they reach chat.
- Add a permission recovery response with exact macOS settings steps.
- Consider a fallback route using browser ChatGPT or local model if desktop ChatGPT is blocked.

### 4. Screen Awareness Reliability
Current behavior:
- Screen intent routing and prompt support exist.

Required hardening:
- Add screenshot/OCR quality checks.
- Distinguish "screen permission missing" from "no readable text".
- Add active-window title to every screen response.
- Add mobile manual test coverage for "read my screen" over Tailscale.

### 5. Mobile Remote Mode UX
Current behavior:
- Tailscale URL detection exists when the Mac is reachable.
- Expo QR can still point at a LAN `192.168.x.x` Metro URL if launched in LAN mode.

Required hardening:
- `npm run start:mobile-remote` must always print and prefer a Tailscale Expo URL when available.
- Pairing screen should clearly separate:
  - Expo app loading URL
  - SUNDAY backend Desktop URL
- Add a "Remote health" indicator in mobile pairing and Live Ops.

### 6. Upload Teaching Mode
Current behavior:
- Mobile upload, summary, active attachment, and teaching-mode prompts exist.

Required hardening:
- Add better PDF extraction fallback when `pdftotext` is missing.
- Add OCR for image uploads if local vision/OCR is unavailable.
- Store attachment summaries compactly in chat context.
- Add regression tests for:
  - image upload summary
  - PDF upload summary
  - follow-up question about latest upload
  - teaching-mode continuity

### 7. Runtime and Repo Hygiene
The working tree contains runtime browser profile/cache files and generated voice files.

Required work:
- Add or tighten `.gitignore` for:
  - `Backend/.runtime/`
  - browser cache/profile internals
  - generated Kokoro wav files
  - transient logs where appropriate
- Keep durable reports and intentional memory fixtures separate from runtime noise.

## Current Roadmap

### Phase A: Production Stabilization
Goal: stop fake success and make all visible user flows honest.

Must complete:
- Permission self-test for macOS automation.
- Clean error messages for AppleScript/System Events failures.
- Verified App Store open/search path.
- Verified ChatGPT open/search/send/read path or honest blocked state.
- Verified Apple Music play/pause/resume/next path.
- Verified mobile button actions:
  - quick suggestions
  - attach photo
  - attach PDF/file
  - open latest output
  - read screen
  - ask ChatGPT
  - build website
  - emergency stop
  - task cancel/retry/resume
- Regression tests for every mobile quick command.

### Phase B: Mobile Companion V4 Hardening
Goal: make mobile feel like a premium remote control for the desktop brain.

Must complete:
- Remote health screen/card for LAN vs Tailscale vs offline.
- Chat-first approvals only in primary UX.
- Keep Live Ops useful but not crowded.
- Maintain 60 fps target by avoiding heavy nested ScrollViews and uncontrolled rerenders.
- Keep keyboard/input safe-area behavior stable on:
  - iPhone 13/14/15/16 Pro Max
  - Dynamic Island devices
  - Android large screens
- Copy/select assistant replies everywhere.
- Persist and restore the active chat cleanly after reconnect.

### Phase C: Living Companion Behavior
Goal: SUNDAY should feel continuous and personally aware without becoming theatrical.

Must complete:
- Strengthen current-topic tracking for follow-up pronouns.
- Keep active desktop task state in replies.
- Use screen context only when asked or clearly needed.
- Convert failures into Auto Training lessons.
- Use training lessons quietly in future prompts.
- Add "what I learned" diagnostics visible only in dev/debug surfaces.

### Phase D: Knowledge and Teaching Mode
Goal: uploads, PDFs, notes, and local docs become reliable study/work material.

Must complete:
- Import local PDFs/docs into knowledge base.
- Use source-aware answers with titles/sections.
- Teaching mode for uploaded PDFs:
  - explain step by step
  - remember current lesson
  - answer follow-up questions from the same material
  - ask before using ChatGPT desktop if local answer is enough
- Keep private files local unless user explicitly asks for external app/web help.

### Phase E: V2 Diagnostics and Control Center
Goal: the user can see why SUNDAY is or is not ready.

Must complete:
- Desktop control center for:
  - models
  - memory
  - voice
  - plugins
  - mobile sessions
  - Tailscale/remote status
  - permissions
  - recent failures
- Mobile compact diagnostics view:
  - backend reachable
  - live WebSocket state
  - Tailscale detected
  - screen permission state
  - macOS automation permission state

## API Contract

### Core
- `POST /api/chat`
- `GET /api/health`
- `GET /api/diagnostics`
- `GET /api/diagnostics/v2`
- `GET /api/models/status`
- `GET /api/tasks/:taskId/events`

### Mobile
- `GET /api/mobile/status`
- `GET /api/mobile/pairing-code`
- `POST /api/mobile/pair`
- `GET /api/mobile/devices`
- `POST /api/mobile/devices/:deviceId/revoke`
- `GET /api/mobile/chats`
- `POST /api/mobile/chats`
- `PATCH /api/mobile/chats/:chatId`
- `DELETE /api/mobile/chats/:chatId`
- `POST /api/mobile/chats/:chatId/archive`
- `POST /api/mobile/chats/:chatId/pin`
- `GET /api/mobile/chats/:chatId/messages`
- `POST /api/mobile/chats/:chatId/messages`
- `WS /api/mobile/live`
- `GET /api/mobile/live/snapshot`
- `GET /api/mobile/suggestions`
- `POST /api/mobile/upload`
- `POST /api/mobile/share`
- `GET /api/mobile/tasks`
- `POST /api/mobile/tasks/:taskId/cancel`
- `POST /api/mobile/tasks/:taskId/retry`
- `POST /api/mobile/tasks/:taskId/resume`
- `GET /api/mobile/outputs`
- `POST /api/mobile/outputs/:outputId/open`
- `GET /api/mobile/approvals`
- `POST /api/mobile/approvals/:approvalId/approve`
- `POST /api/mobile/approvals/:approvalId/deny`
- `POST /api/mobile/emergency-stop`
- `POST /api/mobile/remote/enable`
- `GET /api/mobile/brief`

### Knowledge, Plugins, Screen
- `POST /api/knowledge/import`
- `POST /api/knowledge/query`
- `GET /api/plugins`
- `POST /api/plugins/:id/toggle`
- `POST /api/screen/read`
- `POST /api/browser/flow`

## Test Plan

### Backend Regression
Run:
```bash
cd /Users/channaaa/Desktop/SUNDAY/Backend
node tests/testRexAutomation.js
node tests/testMobileCompanion.js
node tests/testScreenAwareness.js
node tests/testAutoTrainingMode.js
node tests/testJarvisIntelligenceTrainer.js
node tests/testE2ERegression.js
```

Expected:
- Rex parses and verifies App Store, ChatGPT, Apple Music, browser, app, and file actions.
- Mobile APIs preserve chats, uploads, approvals, tasks, outputs, remote URLs, and emergency stop.
- Screen-aware prompts route to Nova and redact sensitive context.
- Auto Training Mode records useful lessons from failures.
- Persona repair removes internal routing and robotic language.
- E2E routing remains at or above the last A+ baseline.

### Mobile Regression
Run:
```bash
cd /Users/channaaa/Desktop/SUNDAY/mobile
npm test
```

Expected:
- remote start URL logic works
- validation passes
- logger utilities pass
- mobile client normalization remains stable

Manual mobile acceptance:
1. Pair on LAN.
2. Pair over Tailscale/mobile data.
3. Send `hi sunday`.
4. Send `open Safari`.
5. Send `read my screen`.
6. Send `open app store and search whatsapp`.
7. Send `open chat gpt and search for oops`.
8. Send `play music`.
9. Upload an image and ask what is in it.
10. Upload a PDF and ask SUNDAY to teach from it.
11. Reply `approve` to a safe pending approval.
12. Copy a SUNDAY reply from mobile.

### Performance Targets
- Simple mobile command accepted visually under 500 ms.
- WebSocket live update under 1 second on LAN/Tailscale.
- Common desktop actions acknowledge immediately and complete with verified state.
- Mobile chat remains smooth with large message lists.
- Screen read should return active app/window immediately, then visible text if OCR is available.

## Definition of Done
SUNDAY is production-ready for this stage when:
- mobile can control the Mac from LAN and Tailscale
- desktop automation never reports fake success
- screen read works or gives exact permission guidance
- ChatGPT/App Store/Apple Music commands are verified or honestly blocked
- uploads summarize and support follow-up questions
- approvals happen inside chat for normal users
- regression tests pass
- diagnostics explain missing permissions, models, runtime, or network clearly
- runtime/cache files are not treated as product source

## Later Expansion
- Atlas website builder 2.0 with iterative preview/revision.
- Prism presentation builder 2.0 with export reliability.
- richer project templates and plugin marketplace.
- daily presence mode with routines, calendar/tasks/weather when connectors exist.
- local voice wake/sleep with reliable interruption.
- deeper browser automation with element inspection and recovery.
- optional cloud-assisted research that is explicit, logged, and never required for core SUNDAY.
