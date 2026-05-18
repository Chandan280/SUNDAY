# SUNDAY

SUNDAY is a local-first macOS AI companion built as a full-stack assistant platform. It combines a Node/Express backend, React desktop interface, Expo mobile companion, local model routing, persistent memory, voice support, screen awareness, desktop automation tools, diagnostics, and evaluation harnesses.

The goal is simple: make a private, fast, personal Jarvis-style assistant that can chat, remember context, operate local tools, coordinate workflows, and stay useful from both desktop and mobile.

## Features

- Local-first assistant backend powered by Express
- React desktop UI with voice/chat interaction
- Expo mobile companion for remote control and live operations
- Ollama/local-model integration
- SQLite-based memory system
- Agent-style task routing for chat, coding, memory, automation, communication, and workflows
- macOS automation tools for apps, browser, screen, files, voice, and system actions
- Screen awareness and OCR-oriented endpoints
- Mobile pairing, persistent chats, live sync, uploads, approvals, outputs, and emergency stop
- Diagnostics, setup validation, model profiles, plugin controls, and performance checks
- Evaluation and regression test scripts for assistant behavior

## Project Structure

```text
SUNDAY/
├── Backend/          # Express backend, agents, tools, memory, diagnostics, tests
├── frontend/         # React desktop interface
├── mobile/           # Expo mobile companion app
├── scripts/          # Report and helper scripts
├── deliverables/     # Project reports and documentation exports
├── MASTERPLAN.md     # Product architecture, roadmap, and known gaps
├── package.json      # Root scripts for running backend/frontend together
└── sunday            # CLI helper for evaluation and memory utilities

Tech Stack
Node.js
Express
React
Expo / React Native
SQLite
Ollama
Playwright
Swagger UI
Prometheus middleware
macOS automation tooling
Requirements
Before running SUNDAY, install:

Node.js and npm
Ollama, if using local models
Expo Go, if using the mobile companion
macOS permissions for automation features:
Accessibility
Input Monitoring
Screen Recording, for screen-aware features

Setup

Clone the repository:
git clone https://github.com/Chandan280/SUNDAY.git
cd SUNDAY

Install root, backend, and frontend dependencies:
npm run install:all

Install mobile dependencies:
cd mobile
npm install
cd ..

Create backend environment config:
cp Backend/.env.example Backend/.env

Example backend variables:
GEMINI_API_KEY=
OLLAMA_HOST=http://127.0.0.1
OLLAMA_PORT=11434
ALLOWED_ORIGINS=http://localhost:3000,http://localhost:8081
RATE_LIMIT_MAX_REQUESTS=100
RATE_LIMIT_WINDOW=900000
JWT_SECRET=


Running The App
Start backend and frontend together:
npm start

This runs:

Backend: http://localhost:3001
Frontend: http://localhost:3000

Run only the backend:
 npm run start:backend

Run only the frontend:
 npm run start:frontend

Mobile Companion
Start the backend first, then run:

cd mobile
npm run start
Scan the Expo QR code with Expo Go.

For remote/Tailscale-oriented startup:

npm run start:mobile-remote



The mobile app pairs with the desktop backend and provides:

Chat console
Conversation drawer
Live operations drawer
Task controls
Output opening
Attachment upload
Emergency stop
Useful Backend Endpoints

GET  /api/health
GET  /api/diagnostics
GET  /api/diagnostics/v2
GET  /api/setup/validate
GET  /api/mobile/status
GET  /api/mobile/pairing-code
POST /api/mobile/pair
POST /api/chat
POST /api/agent
GET  /api/tools
GET  /api/plugins
POST /api/knowledge/import
POST /api/knowledge/query
POST /api/screen/read
GET  /api/voice/dependencies

Swagger docs are available at:

http://localhost:3001/api-docs


Testing
Frontend tests:

cd frontend
npm test
Mobile utility tests:

cd mobile
npm test


Backend tests are stored in Backend/tests/ and can be run individually, for example:

cd Backend
node tests/testMemorySystem.js
node tests/testTools.js
node tests/testMobileCompanion.js
node tests/testV2ProductionHardening.js
Evaluation helpers:

./sunday eval run
./sunday eval e2e
./sunday memory-health
./sunday memory-eval run
Current Status
SUNDAY currently includes the main assistant foundation:

Backend brain and tool runtime
Desktop web interface
Mobile companion
Local memory
Local model support
Voice dependency checks
Screen and browser tooling
Mobile live sync
Diagnostics and readiness checks
Regression and evaluation suites
See MASTERPLAN.md for architecture notes, roadmap, operating principles, and known hardening areas.

Security Notes
This repository is public, so secrets should never be committed.

Ignored by default:

.env files
local databases
runtime browser profiles
generated logs
generated audio files
backend memory snapshots
build outputs
node modules
Use Backend/.env.example as the template for local configuration.

License
No license has been selected yet.
```


Made entirely by Chandan and Lavanya, B.Tech CSE students at UPES.


