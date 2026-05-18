# SUNDAY Mobile Companion V4

The mobile companion is an Expo Go-compatible, chat-first operations console for the desktop SUNDAY brain. The phone does not run its own assistant and does not use mobile voice input; it pairs over the local network, sends text commands, and receives live workflow state from the Mac.

## Run

1. Start the desktop backend on the Mac.
2. Generate a pairing code from `GET /api/mobile/pairing-code`.
3. Install mobile dependencies with `npm install` inside `mobile/`.
4. Run `npm run start` and scan the terminal QR in Expo Go.
5. Pair with code `2126`. If the Desktop URL is not already correct, enter the SUNDAY backend URL shown by `/api/mobile/status`.

`npm run start` uses the same-Wi-Fi LAN QR and clears Metro cache. This avoids Expo Go's "Failed to download remote update" tunnel failure. Use `npm run start:tunnel` only when LAN is unavailable.

## Current Console

- Pairing: manual code and QR scan.
- Chat-first command surface with persistent server-side threads.
- Conversation drawer: create, rename, pin, archive, and delete chats.
- Live Ops drawer: agent feed, active/recent tasks, approvals, outputs, and stop control.
- Real-time sync through `WS /api/mobile/live` with REST snapshot fallback.
- Local cached state so reconnects do not open to a blank app.

## Mobile APIs

- `GET /api/mobile/status`
- `GET /api/mobile/pairing-code`
- `POST /api/mobile/pair`
- `GET /api/mobile/chats`
- `POST /api/mobile/chats`
- `PATCH /api/mobile/chats/:chatId`
- `DELETE /api/mobile/chats/:chatId`
- `POST /api/mobile/chats/:chatId/archive`
- `POST /api/mobile/chats/:chatId/pin`
- `GET /api/mobile/chats/:chatId/messages`
- `POST /api/mobile/chats/:chatId/messages`
- `GET /api/mobile/live/snapshot`
- `WS /api/mobile/live`
- `GET /api/mobile/suggestions`
- `GET /api/mobile/artifacts/:artifactId`
- `GET /api/mobile/artifacts/:artifactId/download`
- `GET /api/mobile/tasks`
- `POST /api/mobile/tasks/:taskId/cancel`
- `POST /api/mobile/tasks/:taskId/retry`
- `POST /api/mobile/tasks/:taskId/resume`
- `GET /api/mobile/outputs`
- `GET /api/mobile/outputs/:outputId`
- `POST /api/mobile/outputs/:outputId/open`
- `GET /api/mobile/approvals`
- `POST /api/mobile/approvals/:approvalId/approve`
- `POST /api/mobile/approvals/:approvalId/deny`
- `POST /api/mobile/emergency-stop`
