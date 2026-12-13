from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt


ROOT = Path("/Users/channaaa/Desktop/SUNDAY")
REPORT_DIR = ROOT / "deliverables"
DOCX_PATH = REPORT_DIR / "SUNDAY_V1_Detailed_Report.docx"
MD_PATH = REPORT_DIR / "SUNDAY_V1_Detailed_Report.md"
V1_JSON = ROOT / "Backend/reports/v1-evaluation-report.json"
LATENCY_JSON = ROOT / "Backend/reports/latency-regression-report.json"


def load_json(path: Path) -> dict:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def set_cell_text(cell, text: str, bold: bool = False) -> None:
    cell.text = ""
    paragraph = cell.paragraphs[0]
    run = paragraph.add_run(text)
    run.bold = bold
    run.font.name = "Times New Roman"
    run.font.size = Pt(11)


def shade_cell(cell, fill: str = "D9EAF7") -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:fill"), fill)
    tc_pr.append(shd)


def add_table(document: Document, headers: list[str], rows: list[list[str]]) -> None:
    table = document.add_table(rows=1, cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"

    for idx, header in enumerate(headers):
        set_cell_text(table.rows[0].cells[idx], header, bold=True)
        shade_cell(table.rows[0].cells[idx])

    for row in rows:
        cells = table.add_row().cells
        for idx, value in enumerate(row):
            set_cell_text(cells[idx], value)

    document.add_paragraph("")


def add_bullet(document: Document, text: str) -> None:
    paragraph = document.add_paragraph(style="List Bullet")
    paragraph.paragraph_format.space_after = Pt(0)
    run = paragraph.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(12)


def add_numbered(document: Document, text: str) -> None:
    paragraph = document.add_paragraph(style="List Number")
    paragraph.paragraph_format.space_after = Pt(0)
    run = paragraph.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(12)


def add_body_paragraph(document: Document, text: str) -> None:
    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    paragraph.paragraph_format.space_after = Pt(8)
    paragraph.paragraph_format.line_spacing = 1.5
    run = paragraph.add_run(text)
    run.font.name = "Times New Roman"
    run.font.size = Pt(12)


def build_markdown(v1_report: dict, latency_report: dict) -> str:
    generated = datetime.now().strftime("%d %B %Y")
    v1_rows = "\n".join(
        f"| {item['id']} | {item['input']} | {'PASS' if item['passed'] else 'FAIL'} | {item['latency_ms']} |"
        for item in v1_report["results"]
    )
    latency_rows = "\n".join(
        f"| {item['id']} | {'PASS' if item['passed'] else 'FAIL'} | {item['latency_ms']} | {item['threshold_ms']} |"
        for item in latency_report["results"]
    )

    return f"""# SUNDAY V1: Design and Evaluation of a Local-First Multimodal Desktop Assistant

Prepared on: {generated}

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
{v1_rows}

These results indicate that the V1 baseline already satisfies the main functional categories expected from the assistant: fast chat, communication routing, workflow detection, and email confirmation behavior.

### Latency Regression Results
The latency regression suite also passed all monitored checks.

| Test | Status | Observed (ms) | Target (ms) |
|---|---|---:|---:|
{latency_rows}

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
"""


def build_docx(v1_report: dict, latency_report: dict) -> None:
    document = Document()

    section = document.sections[0]
    section.top_margin = Inches(1)
    section.bottom_margin = Inches(1)
    section.left_margin = Inches(1.1)
    section.right_margin = Inches(1.1)

    normal_style = document.styles["Normal"]
    normal_style.font.name = "Times New Roman"
    normal_style.font.size = Pt(12)

    title = document.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_run = title.add_run("SUNDAY V1: Design and Evaluation of a Local-First Multimodal Desktop Assistant")
    title_run.bold = True
    title_run.font.name = "Times New Roman"
    title_run.font.size = Pt(18)

    subtitle = document.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle_run = subtitle.add_run("Detailed Project Report")
    subtitle_run.italic = True
    subtitle_run.font.name = "Times New Roman"
    subtitle_run.font.size = Pt(13)

    meta = document.add_paragraph()
    meta.alignment = WD_ALIGN_PARAGRAPH.CENTER
    meta_run = meta.add_run(f"Prepared on {datetime.now().strftime('%d %B %Y')}")
    meta_run.font.name = "Times New Roman"
    meta_run.font.size = Pt(11)

    document.add_paragraph("")

    sections = [
        (
            "Abstract",
            [
                "SUNDAY V1 is a local-first multimodal desktop assistant designed to combine conversational AI, agent routing, desktop automation, memory persistence, and on-device voice interaction inside a single runtime. The system emphasizes low-latency response, privacy-conscious local execution, and agent specialization across chat, coding, memory, communication, and workflow generation. The implemented V1 architecture uses a React frontend, an Express-based backend, an intent-aware router, a persistent SQLite memory layer, an SSE-based streaming protocol, and a locally hosted voice stack built around Faster-Whisper for speech recognition and Kokoro for speech synthesis. The model layer is organized through role-based selection and warmup, allowing fast chat, deep reasoning, coding, and fallback behavior to be served by different local models. Internal V1 evaluation shows 6 out of 6 functional validation scenarios passed, while the latency regression suite also passed all tracked thresholds, including routing, preview generation, workflow detection, setup validation, and evaluation harness execution. These results show that SUNDAY V1 is a credible baseline for a responsive desktop AI assistant, while leaving room for stronger memory hygiene, broader live-device validation, and more rigorous verification for freshness-sensitive factual queries."
            ]
        ),
        (
            "Introduction",
            [
                "SUNDAY V1 was developed as a practical desktop assistant that can answer questions, control local workflows, remember user-specific information, manage communication tasks, and speak naturally in real time. Unlike purely cloud-dependent assistants, the system is intentionally designed around a local-first philosophy so that speech processing, model inference, memory operations, and automation logic can remain close to the user’s device. This reduces dependency on remote services, improves privacy, and allows fast acknowledgment even when tasks become computationally heavier.",
                "The V1 system also responds to a common weakness in conventional assistant design: one general model is often forced to handle every problem, from casual conversation to code generation to memory recall. SUNDAY instead separates responsibilities across specialized agents. Nova handles general conversation, Dex focuses on code generation, Nora manages memory, Ivy coordinates communication, Rex handles Mac control, and Milo supervises larger multi-step tasks such as presentation and website workflows. This structure improves clarity, makes behavior easier to debug, and supports more consistent latency targets.",
                "Another major design goal for SUNDAY V1 is fast-first interaction. The system is built so that the user should receive either a real answer or a verified-start response almost immediately, rather than staring at an idle interface. The implementation therefore combines routing shortcuts, prewarmed local models, SSE streaming, agent fast previews, frontend retries for transient localhost failures, and a local speech path that can begin speaking as soon as meaningful output is available."
            ]
        ),
        (
            "Literature Review",
            [
                "Modern conversational assistants are increasingly shaped by four research and engineering themes: local-first execution, role-specialized orchestration, multimodal interaction, and latency-aware user experience. Local-first AI systems prioritize on-device inference or tightly controlled local services to reduce network dependence and improve data control. In the context of SUNDAY V1, this principle is reflected in the use of Ollama-hosted local language models, SQLite-based memory persistence, and a local speech runtime rather than a cloud-only speech service.",
                "The second theme is multi-agent orchestration. Rather than expecting a single assistant policy to excel at every domain, modern assistant design often delegates different problem types to specialized handlers. SUNDAY V1 applies this strategy through explicit intent routing. Chat requests, coding tasks, communication requests, memory prompts, desktop automation, and multi-step workflows are mapped to dedicated components. This design makes the system more modular and also improves explainability because each route corresponds to an identifiable subsystem.",
                "The third theme is speech-first human-computer interaction. Real-world voice assistants are evaluated not only on answer quality but on how quickly they acknowledge the speaker, whether they can listen continuously, and whether they can generate natural spoken output without long dead zones. SUNDAY V1 addresses this using Faster-Whisper for transcription and Kokoro for local TTS, with fallback capability through macOS speech paths when preferred components are unavailable.",
                "The final theme is latency-aware conversational UX. Streaming interfaces, warm model residency, preview-first task execution, and background context fetching are all now common strategies for reducing the user’s perception of waiting. SUNDAY V1 operationalizes these ideas through its streaming contract, fast-preview fields, quick-retry localhost fetches, model heartbeat warmups, and verified-start semantics for slower actions."
            ]
        ),
        (
            "Methodology",
            [
                "SUNDAY V1 follows a two-tier architecture. The frontend, implemented in React, handles microphone interaction, speech feedback, streaming state, and user-facing status displays. The backend, implemented in Node.js with Express, exposes the assistant API, routes requests to specialized agents, manages tool invocation, validates runtime readiness, and coordinates model execution.",
                "The intent router is the central dispatch component. It examines the input, identifies the dominant task class, chooses a response mode, and then forwards the request to the most appropriate agent. This is supported by dedicated code modules such as Backend/core/router.js, Backend/routes/agentRoutes.js, and the agent files under Backend/agents/.",
                "SUNDAY V1 uses role-based model selection and startup warmup. The model preloader initializes the installed local models, performs warmup prompts, and keeps critical models resident so that the assistant can hit aggressive first-response targets. Voice processing is likewise local-first: Faster-Whisper handles STT, Kokoro handles the preferred TTS path, and the setup validator confirms accessibility, browser, messaging, and voice readiness before declaring the base V1 system ready."
            ]
        )
    ]

    for heading, paragraphs in sections:
        document.add_heading(heading, level=1)
        for paragraph in paragraphs:
            add_body_paragraph(document, paragraph)

        if heading == "Methodology":
            document.add_heading("System Architecture and Agent Mapping", level=2)
            add_table(
                document,
                ["Agent", "Primary Responsibility", "Representative Module"],
                [
                    ["Nova", "General conversation and factual response", "Backend/agents/nova.js"],
                    ["Dex", "Coding and code artifact generation", "Backend/agents/dex.js"],
                    ["Nora", "Memory storage and retrieval", "Backend/agents/nora.js"],
                    ["Ivy", "Communication workflows", "Backend/agents/ivy.js"],
                    ["Rex", "Mac and browser automation", "Backend/agents/rex.js"],
                    ["Milo", "Multi-step planning and workflow execution", "Backend/agents/milo.js"],
                ]
            )

            document.add_heading("Core Implementation Modules", level=2)
            for line in [
                "Backend/server.js: backend startup, middleware, health endpoints, and API exposure.",
                "Backend/routes/agentRoutes.js: streaming chat contract, acknowledgements, progress events, and final responses.",
                "Backend/core/router.js: intent detection, response-mode selection, and agent mapping.",
                "Backend/core/modelPreloader.js: local model warmup, residency, and heartbeat-based keep-alive.",
                "Backend/tools/voiceTool.js: local speech synthesis, transcription, and caching.",
                "frontend/src/App.js: live voice handling, SSE consumption, status rendering, and Kokoro playback orchestration.",
            ]:
                add_bullet(document, line)

            document.add_heading("Model Inventory and Weight Classes", level=2)
            add_table(
                document,
                ["Role", "Default Model", "Approx. Parameters", "Purpose"],
                [
                    ["Fast chat model", "qwen3:4b", "4B", "Short factual and conversational answers"],
                    ["Deep chat model", "deepseek-r1:8b", "8B", "Reasoning-heavy and deeper answers"],
                    ["Coding model", "qwen2.5-coder:7b", "7B", "Code generation and development tasks"],
                    ["Micro fallback model", "gemma3:4b", "4B", "Fast fallback and recovery responses"],
                    ["Lightweight backup", "llama3.2:3b", "3B", "Simple-task resilience path"],
                ]
            )

            document.add_heading("Voice Stack", level=2)
            for line in [
                "Preferred STT: Faster-Whisper.",
                "Preferred TTS: Kokoro.",
                "Fallback tools: Whisper CLI, SoX, and macOS say.",
                "Configured default speaking voice: af_bella.",
            ]:
                add_bullet(document, line)

            document.add_heading("Evaluation Method", level=2)
            for line in [
                "Functional validation through the internal V1 evaluation harness.",
                "Latency validation through the latency regression suite.",
                "Voice-loop verification through the local voice runtime test.",
                "Streaming protocol verification through the SSE contract test.",
            ]:
                add_numbered(document, line)

    experiment_heading = document.add_heading("Experiment & Results", level=1)
    experiment_heading.alignment = WD_ALIGN_PARAGRAPH.LEFT
    add_body_paragraph(
        document,
        "The V1 evaluation strategy was designed to confirm both correctness and responsiveness. Functional behavior was checked using scenario-based tests, while latency-sensitive behaviors were validated against explicit timing thresholds. This section summarizes the main measured outputs that support the V1 claim."
    )

    document.add_heading("Functional V1 Evaluation", level=2)
    add_body_paragraph(
        document,
        f"The internal V1 evaluation report recorded {v1_report['summary']['passed']} passes out of {v1_report['summary']['total']} total scenarios, with zero failures. The evaluated scenarios cover social chat, communication routing, workflow detection, and email confirmation behavior."
    )
    add_table(
        document,
        ["Scenario", "Representative Input", "Status", "Latency (ms)"],
        [
            [
                item["id"],
                item["input"],
                "PASS" if item["passed"] else "FAIL",
                str(item["latency_ms"])
            ]
            for item in v1_report["results"]
        ]
    )

    document.add_heading("Latency Regression Results", level=2)
    add_body_paragraph(
        document,
        "The latency regression suite passed every tracked check. Routing for short requests stays far inside its budget, preview generation is effectively immediate, and the base readiness validator executes comfortably under the allowed threshold."
    )
    add_table(
        document,
        ["Test", "Status", "Observed (ms)", "Target (ms)"],
        [
            [
                item["id"],
                "PASS" if item["passed"] else "FAIL",
                str(item["latency_ms"]),
                str(item["threshold_ms"])
            ]
            for item in latency_report["results"]
        ]
    )

    setup_result = next(item for item in latency_report["results"] if item["id"] == "setup_validator")["result"]["status"]
    document.add_heading("Voice and Runtime Readiness", level=2)
    for line in [
        f"Preferred local voice stack ready: Faster-Whisper = {setup_result['voice']['preferred']['stt']}, Kokoro = {setup_result['voice']['preferred']['tts']}.",
        f"Fallback support ready: Whisper CLI = {setup_result['voice']['currentLocalFallback']['whisperCli']}, SoX = {setup_result['voice']['currentLocalFallback']['sox']}, macOS say = {setup_result['voice']['currentLocalFallback']['macSay']}.",
        f"Browser automation available: {setup_result['browser']['ok']}.",
        f"Messages automation available: {setup_result['messages']['ok']}.",
        "WhatsApp readiness was skipped intentionally for the base V1 gate and treated as optional.",
    ]:
        add_bullet(document, line)

    add_body_paragraph(
        document,
        "The local voice runtime test further confirms that SUNDAY can synthesize speech locally and successfully transcribe the generated audio back into text. This validates the closed-loop speech path required for a voice-first assistant."
    )

    document.add_heading("Interpretation", level=2)
    add_body_paragraph(
        document,
        "Taken together, the results suggest that SUNDAY V1 is not just a prototype UI but a functioning local assistant platform with measurable readiness across routing, workflow generation, voice capability, and latency behavior. The system shows particular strength in quick intent resolution, prompt acknowledgement, and modular specialization."
    )

    document.add_heading("Conclusion & Future Work", level=1)
    for paragraph in [
        "SUNDAY V1 demonstrates that a local-first desktop assistant can combine multimodal interaction, agent specialization, persistent memory, workflow generation, and low-latency behavior within a single integrated system. The current implementation establishes a strong V1 baseline by unifying React-based interaction, an Express orchestration layer, role-specific local models, and a practical local speech runtime.",
        "The project is especially successful in three areas. First, the architecture is modular and extensible because task classes are separated across agents. Second, the system has measurable V1 readiness through both functional and latency-oriented evaluation. Third, the local voice pipeline and model warmup strategy support the intended fast-first user experience.",
        "Future work should focus on stronger fact verification for freshness-sensitive questions, broader live-device testing across more real user scenarios, memory hygiene improvements to prevent low-quality or synthetic entries from polluting user summaries, and optional-integration hardening for channels such as WhatsApp. Another useful extension would be richer telemetry dashboards for long-term benchmarking across models, devices, and user workflows.",
    ]:
        add_body_paragraph(document, paragraph)

    document.add_heading("Reference", level=1)

    refs = [
        "SUNDAY source implementation: Backend/server.js, Backend/routes/agentRoutes.js, Backend/core/router.js, Backend/core/modelPreloader.js, Backend/tools/voiceTool.js, and frontend/src/App.js.",
        "Backend/reports/v1-evaluation-report.json and Backend/reports/v1-evaluation-report.md.",
        "Backend/reports/latency-regression-report.json and Backend/reports/latency-regression-report.md.",
        "Backend/tests/testLocalVoiceRuntime.js.",
        "Backend/tests/testStreamContract.js.",
        "Backend/core/setupValidator.js.",
        "Ollama local model serving documentation.",
        "Faster-Whisper runtime documentation.",
        "Kokoro local TTS runtime usage as implemented in the SUNDAY voice pipeline.",
        "React, Express, and SQLite official documentation used by the project stack.",
    ]
    for ref in refs:
        add_numbered(document, ref)

    document.save(DOCX_PATH)


def main() -> None:
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    v1_report = load_json(V1_JSON)
    latency_report = load_json(LATENCY_JSON)

    markdown = build_markdown(v1_report, latency_report)
    MD_PATH.write_text(markdown, encoding="utf-8")
    build_docx(v1_report, latency_report)

    print(f"Created {DOCX_PATH}")
    print(f"Created {MD_PATH}")


if __name__ == "__main__":
    main()
