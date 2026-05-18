# SUNDAY V1: Design and Evaluation of a Local-First Multimodal Desktop Assistant

Prepared on: 27 April 2026

## Abstract
SUNDAY V1 is a local-first multimodal desktop assistant designed to combine conversational AI, agent routing, desktop automation, memory persistence, and on-device voice interaction inside a single runtime. The system emphasizes low-latency response, privacy-conscious local execution, and agent specialization across chat, coding, memory, communication, and workflow generation. The implemented V1 architecture uses a React frontend, an Express-based backend, an intent-aware router, a persistent SQLite memory layer, an SSE-based streaming protocol, and a locally hosted voice stack built around Faster-Whisper for speech recognition and Kokoro for speech synthesis. The model layer is organized through role-based selection and warmup, allowing fast chat, deep reasoning, coding, and fallback behavior to be served by different local models. Internal V1 evaluation shows 6 out of 6 functional validation scenarios passed, while the latency regression suite also passed all tracked thresholds, including routing, preview generation, workflow detection, setup validation, and evaluation harness execution. These results show that SUNDAY V1 is a credible baseline for a responsive desktop AI assistant, while leaving room for stronger memory hygiene, broader live-device validation, and more rigorous verification for freshness-sensitive factual queries.

## Introduction
SUNDAY V1 was developed as a practical desktop assistant that can answer questions, control local workflows, remember user-specific information, manage communication tasks, and speak naturally in real time. Unlike purely cloud-dependent assistants, the system is intentionally designed around a local-first philosophy so that speech processing, model inference, memory operations, and automation logic can remain close to the user’s device. This reduces dependency on remote services, improves privacy, and allows fast acknowledgment even when tasks become computationally heavier.

The V1 system also responds to a common weakness in conventional assistant design: one general model is often forced to handle every problem, from casual conversation to code generation to memory recall. SUNDAY instead separates responsibilities across specialized agents. Nova handles general conversation, Dex focuses on code generation, Nora manages memory, Ivy coordinates communication, Rex handles Mac control, and Milo supervises larger multi-step tasks such as presentation and website workflows. This structure improves clarity, makes behavior easier to debug, and supports more consistent latency targets.

Another major design goal for SUNDAY V1 is fast-first interaction. The system is built so that the user should receive either a real answer or a verified-start response almost immediately, rather than staring at an idle interface. The implementation therefore combines routing shortcuts, prewarmed local models, SSE streaming, agent fast previews, frontend retries for transient localhost failures, and a local speech path that can begin speaking as soon as meaningful output is available.

## Literature Review
Modern conversational assistants are increasingly shaped by four research and engineering themes: local-first execution, role-specialized orchestration, multimodal interaction, and latency-aware user experience. Local-first AI systems prioritize on-device inference or tightly controlled local services to reduce network dependence and improve data control. In the context of SUNDAY V1, this principle is reflected in the use of Ollama-hosted local language models, SQLite-based memory persistence, and a local speech runtime rather than a cloud-only speech service.

The second theme is multi-agent orchestration. Rather than expecting a single assistant policy to excel at every domain, modern assistant design often delegates different problem types to specialized handlers. SUNDAY V1 applies this strategy through explicit intent routing. Chat requests, coding tasks, communication requests, memory prompts, desktop automation, and multi-step workflows are mapped to dedicated components. This design makes the system more modular and also improves explainability because each route corresponds to an identifiable subsystem.

The third theme is speech-first human-computer interaction. Real-world voice assistants are evaluated not only on answer quality but on how quickly they acknowledge the speaker, whether they can listen continuously, and whether they can generate natural spoken output without long dead zones. SUNDAY V1 addresses this using Faster-Whisper for transcription and Kokoro for local TTS, with fallback capability through macOS speech paths when preferred components are unavailable.

The final theme is latency-aware conversational UX. Streaming interfaces, warm model residency, preview-first task execution, and background context fetching are all now common strategies for reducing the user’s perception of waiting. SUNDAY V1 operationalizes these ideas through its streaming contract, fast-preview fields, quick-retry localhost fetches, model heartbeat warmups, and verified-start semantics for slower actions.

## Methodology
### System Architecture
SUNDAY V1 follows a two-tier architecture. The frontend, implemented in React, handles microphone interaction, speech feedback, streaming state, and user-facing status displays. The backend, implemented in Node.js with Express, exposes the assistant API, routes requests to specialized agents, manages tool invocation, validates runtime readiness, and coordinates model execution.

### Agent Structure
The intent router is the central dispatch component. It examines the input, identifies the dominant task class, chooses a response mode, and then forwards the request to the most appropriate agent. This is supported by dedicated code modules such as `Backend/core/router.js`, `Backend/routes/agentRoutes.js`, and the agent files under `Backend/agents/`.

### Core Implementation Modules
- `Backend/server.js`: backend startup, health endpoints, middleware, and API exposure.
- `Backend/routes/agentRoutes.js`: chat stream contract, acknowledgements, task streaming, and final result delivery.
- `Backend/core/router.js`: intent detection and agent selection.
- `Backend/core/modelPreloader.js`: model warmup, residency management, and heartbeat-based keep-alive.
- `Backend/tools/voiceTool.js`: local TTS/STT execution and caching.
- `Backend/agents/nova.js`, `dex.js`, `ivy.js`, `milo.js`, `nora.js`, `rex.js`: agent-specific logic.
- `frontend/src/App.js`: live voice pipeline, SSE handling, status rendering, and Kokoro-triggered speech playback.

### Model Inventory and Weight Classes
SUNDAY V1 uses role-based model selection. The configured model classes are summarized below.

| Role | Default Model | Approximate Weight Class | Purpose |
|---|---|---:|---|
| Fast chat model | `qwen3:4b` | 4B | short factual and conversational answers |
| Deep chat model | `deepseek-r1:8b` | 8B | reasoning-heavy and deeper answers |
| Coding model | `qwen2.5-coder:7b` | 7B | code generation and development tasks |
| Micro fallback model | `gemma3:4b` | 4B | fast recovery and fallback responses |
| Lightweight fallback | `llama3.2:3b` | 3B | resilient local backup for simple tasks |

### Voice Stack
The preferred local voice stack uses Faster-Whisper for speech-to-text and Kokoro for speech synthesis. The setup validator also checks degraded fallbacks such as Whisper CLI, SoX, and macOS `say` support. This layered design helps the system continue functioning even when part of the preferred voice runtime is unavailable.

### Evaluation Method
Evaluation for V1 is internal but systematic. Functional validation is performed through the V1 evaluation harness, which checks representative interaction types. Latency validation is performed through the latency regression suite, which enforces response-time thresholds on routing, previews, setup readiness, and workflow detection. Additional runtime tests validate the local voice path and the SSE stream contract.

## Experiment & Results
### Functional V1 Evaluation
The internal V1 evaluation report shows 6 out of 6 scenarios passed.

| Scenario | Input | Status | Latency (ms) |
|---|---|---|---:|
| social_chat_fast_path | good morning | PASS | 0 |
| whatsapp_route | send a WhatsApp message to Anmol saying hello | PASS | 0 |
| imessage_route | send an iMessage to Mom saying I reached | PASS | 0 |
| atlas_detection | Build a landing page website for Atlas Coffee | PASS | 0 |
| prism_detection | Create a presentation on machine learning | PASS | 0 |
| email_confirmation | write a mail to hello@example.com saying hello | PASS | 1 |

These results indicate that the V1 baseline already satisfies the main functional categories expected from the assistant: fast chat, communication routing, workflow detection, and email confirmation behavior.

### Latency Regression Results
The latency regression suite also passed all monitored checks.

| Test | Status | Observed (ms) | Target (ms) |
|---|---|---:|---:|
| route_social | PASS | 1 | 25 |
| route_communication | PASS | 0 | 25 |
| route_presentation | PASS | 0 | 25 |
| ivy_preview | PASS | 1 | 400 |
| prism_build | PASS | 1 | 1500 |
| setup_validator | PASS | 212 | 6000 |
| evaluation_harness | PASS | 1 | 2500 |

The most important observation from the latency report is that both routing and preview generation are comfortably inside their thresholds. Setup validation also completes far below the allowed 6000 ms budget, which supports a practical V1 readiness claim.

### Voice and Runtime Readiness
The saved readiness data shows:
- Preferred local voice stack ready: Faster-Whisper = true, Kokoro = true.
- Degraded fallback ready: Whisper CLI = true, SoX = true, macOS speech = true.
- Browser automation readiness: available.
- Accessibility and Messages automation: available.
- WhatsApp readiness: intentionally skipped for the base V1 gate and treated as optional.

The local voice runtime test also confirms that SUNDAY can synthesize audio locally and transcribe it back successfully, validating the closed-loop speech path required for a voice-first assistant.

### Interpretation
Taken together, the results suggest that SUNDAY V1 is not just a prototype UI but a functioning local assistant platform with measurable readiness across routing, workflow generation, voice capability, and latency behavior. The system shows particular strength in quick intent resolution, prompt acknowledgement, and modular specialization.

## Conclusion & Future Work
SUNDAY V1 demonstrates that a local-first desktop assistant can combine multimodal interaction, agent specialization, persistent memory, workflow generation, and low-latency behavior within a single integrated system. The current implementation establishes a strong V1 baseline by unifying React-based interaction, an Express orchestration layer, role-specific local models, and a practical local speech runtime.

The project is especially successful in three areas. First, the architecture is modular and extensible because task classes are separated across agents. Second, the system has measurable V1 readiness through both functional and latency-oriented evaluation. Third, the local voice pipeline and model warmup strategy support the intended fast-first user experience.

Future work should focus on stronger fact verification for freshness-sensitive questions, broader live-device testing across more real user scenarios, memory hygiene improvements to prevent low-quality or synthetic entries from polluting user summaries, and optional-integration hardening for channels such as WhatsApp. Another useful extension would be richer telemetry dashboards for long-term benchmarking across models, devices, and user workflows.

## Reference
1. SUNDAY source implementation: `Backend/server.js`, `Backend/routes/agentRoutes.js`, `Backend/core/router.js`, `Backend/core/modelPreloader.js`, `Backend/tools/voiceTool.js`, and `frontend/src/App.js`.
2. `Backend/reports/v1-evaluation-report.json` and `Backend/reports/v1-evaluation-report.md`.
3. `Backend/reports/latency-regression-report.json` and `Backend/reports/latency-regression-report.md`.
4. `Backend/tests/testLocalVoiceRuntime.js`.
5. `Backend/tests/testStreamContract.js`.
6. `Backend/core/setupValidator.js`.
7. Ollama local model serving documentation.
8. Faster-Whisper runtime documentation.
9. Kokoro local TTS runtime usage as implemented in the SUNDAY voice pipeline.
10. React, Express, and SQLite official documentation used by the project stack.
