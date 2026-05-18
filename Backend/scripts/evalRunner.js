#!/usr/bin/env node
/**
 * SUNDAY Evaluation Runner — Full production-grade scenario suite.
 * Usage: ./sunday eval run
 */

const fs = require('fs');
const path = require('path');
const router = require('../core/router');
const brainRouter = require('../core/brainRouter');
const shadowEvaluator = require('../core/shadowEvaluator');
const memoryDb = require('../memory/db');
const toolRegistry = require('../tools/toolRegistry');
const performanceMonitor = require('../core/performanceMonitor');
const reliabilityOS = require('../core/reliabilityOS');
const v1Harness = require('../core/v1EvaluationHarness');

const REPORT_DIR = path.join(__dirname, '..', 'reports');

// ─────────────────── Scenario Definitions ───────────────────

const INTENT_SCENARIOS = [
    { id: 'chat_greeting',       input: 'good morning',                                     expectedIntent: 'chat',          expectedAgent: 'nova' },
    { id: 'chat_howAreYou',      input: 'hey how are you doing today',                      expectedIntent: 'chat',          expectedAgent: 'nova' },
    { id: 'chat_deepExplain',    input: 'explain quantum computing in simple terms',        expectedIntent: 'chat',          expectedAgent: 'nova' },
    { id: 'mac_openApp',         input: 'open Safari',                                      expectedIntent: 'macControl',    expectedAgent: 'rex' },
    { id: 'mac_closeApp',        input: 'close Finder',                                     expectedIntent: 'macControl',    expectedAgent: 'rex' },
    { id: 'mac_launchURL',       input: 'open youtube.com',                                 expectedIntent: 'macControl',    expectedAgent: 'rex' },
    { id: 'mac_volume',          input: 'turn up the volume',                                expectedIntent: 'macControl',    expectedAgent: 'rex' },
    { id: 'code_writeScript',    input: 'write a python script to parse json files',        expectedIntent: 'coding',        expectedAgent: 'dex' },
    { id: 'code_debugBug',       input: 'debug this javascript function for me',            expectedIntent: 'coding',        expectedAgent: 'dex' },
    { id: 'code_reactComponent', input: 'create a React login component',                   expectedIntent: 'coding',        expectedAgent: 'dex' },
    { id: 'memory_recall',       input: 'what do you remember about me?',                   expectedIntent: 'memory',        expectedAgent: 'nora' },
    { id: 'memory_save',         input: 'remember my favorite color is blue',               expectedIntent: 'memory',        expectedAgent: 'nora' },
    { id: 'multistep_website',   input: 'build a landing page website for my coffee shop',  expectedIntent: 'multiStep',     expectedAgent: 'milo' },
    { id: 'multistep_present',   input: 'create a presentation on machine learning',        expectedIntent: 'multiStep',     expectedAgent: 'milo' },
    { id: 'comm_whatsapp',       input: 'send a whatsapp message to John saying hello',     expectedIntent: 'communication', expectedAgent: 'ivy' },
    { id: 'comm_imessage',       input: 'send an iMessage to Mom saying I reached',         expectedIntent: 'communication', expectedAgent: 'ivy' },
    { id: 'comm_email',          input: 'write an email to boss@company.com about leave',   expectedIntent: 'communication', expectedAgent: 'ivy' },
    { id: 'comm_reminder',       input: 'create a reminder to call the doctor at 5pm',      expectedIntent: 'communication', expectedAgent: 'ivy' },
    { id: 'math_calculate',      input: 'calculate 25 percent of 400',                      expectedIntent: 'math',          expectedAgent: 'nova' },
    { id: 'screen_analyze',      input: 'what is on my screen right now',                   expectedIntent: 'screen',        expectedAgent: 'nova' },
];

const BRAIN_ROUTER_SCENARIOS = [
    { id: 'brain_coding',     input: 'write a python function to sort a list',   expectedType: 'coding' },
    { id: 'brain_math',       input: 'solve x^2 + 3x - 10 = 0',                expectedType: 'math' },
    { id: 'brain_messaging',  input: 'send a text to Mom saying I am late',      expectedType: 'messaging' },
    { id: 'brain_macControl', input: 'open terminal',                            expectedType: 'macControl' },
    { id: 'brain_website',    input: 'build a portfolio website for me',         expectedType: 'website' },
    { id: 'brain_general',    input: 'tell me a joke',                           expectedType: 'general' },
];

const RESPONSE_MODE_SCENARIOS = [
    { id: 'mode_fast_hi',      input: 'hi',                                                       expectedMode: 'fast' },
    { id: 'mode_fast_thanks',  input: 'thanks',                                                   expectedMode: 'fast' },
    { id: 'mode_coding',       input: 'write a react component for a todo list',                   expectedMode: 'coding' },
    { id: 'mode_workflow',     input: 'set up a new project with react and node',                  expectedMode: 'workflow' },
    { id: 'mode_standard',     input: 'what is the capital of France',                             expectedMode: 'fast' },
];

const VOICE_WER_SCENARIOS = [
    { id: 'wer_perfect',    expected: 'hello sunday how are you',     actual: 'hello sunday how are you',     wer: 0.0 },
    { id: 'wer_minor',      expected: 'turn on the lights please',    actual: 'turn on the light please',     wer: 0.2 },
    { id: 'wer_moderate',   expected: 'open safari and search for ai', actual: 'open safari and search for',  wer: 0.167 },
    { id: 'wer_bad',        expected: 'send a message to anmol',      actual: 'send message animal',          wer: 0.6 },
];

const TOOL_REGISTRY_SCENARIOS = [
    { id: 'tool_safe',      tool: 'open_app',        expectedPermission: 'safe' },
    { id: 'tool_askFirst',  tool: 'run_terminal',    expectedPermission: 'ask-first' },
    { id: 'tool_dangerous', tool: 'send_imessage',   expectedPermission: 'dangerous' },
    { id: 'tool_notFound',  tool: 'nonexistent_xyz', expectedPermission: null },
];

// ─────────────────── WER Calculator ───────────────────

function computeWER(reference, hypothesis) {
    const ref = reference.trim().toLowerCase().split(/\s+/);
    const hyp = hypothesis.trim().toLowerCase().split(/\s+/);
    const n = ref.length, m = hyp.length;
    const d = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = 0; i <= n; i++) d[i][0] = i;
    for (let j = 0; j <= m; j++) d[0][j] = j;
    for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
            const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        }
    }
    return ref.length > 0 ? d[n][m] / ref.length : 0;
}

// ─────────────────── Runner ───────────────────

async function runAll() {
    console.log('\n╔══════════════════════════════════════════════╗');
    console.log('║   SUNDAY — Full Evaluation Suite             ║');
    console.log('╚══════════════════════════════════════════════╝\n');

    shadowEvaluator.isEnabled = () => true; // force on for isolated run

    const report = { timestamp: new Date().toISOString(), sections: {} };

    // ── 1. Intent Classification ──
    console.log('▶ [1/7] Intent Classification...');
    const intentResults = [];
    for (const s of INTENT_SCENARIOS) {
        const t0 = Date.now();
        try {
            const route = await router.routeRequest(s.input, {});
            const latency = Date.now() - t0;
            intentResults.push({
                ...s, actualIntent: route.intent, actualAgent: route.agent,
                passedIntent: route.intent === s.expectedIntent,
                passedAgent: route.agent === s.expectedAgent,
                passed: route.intent === s.expectedIntent && route.agent === s.expectedAgent,
                latencyMs: latency, model: route.preferredModel || 'default'
            });
        } catch (e) {
            intentResults.push({ ...s, passed: false, error: e.message, latencyMs: Date.now() - t0 });
        }
    }
    report.sections.intentClassification = summarizeSection(intentResults);

    // ── 2. Brain Router ──
    console.log('▶ [2/7] Brain Router Detection...');
    const brainResults = [];
    for (const s of BRAIN_ROUTER_SCENARIOS) {
        const t0 = Date.now();
        try {
            const type = brainRouter.detectRequestType(s.input);
            brainResults.push({ ...s, actualType: type, passed: type === s.expectedType, latencyMs: Date.now() - t0 });
        } catch (e) {
            brainResults.push({ ...s, passed: false, error: e.message, latencyMs: Date.now() - t0 });
        }
    }
    report.sections.brainRouter = summarizeSection(brainResults);

    // ── 3. Response Mode ──
    console.log('▶ [3/7] Response Mode Detection...');
    const modeResults = [];
    for (const s of RESPONSE_MODE_SCENARIOS) {
        const t0 = Date.now();
        const mode = router.detectResponseMode(s.input);
        modeResults.push({ ...s, actualMode: mode, passed: mode === s.expectedMode, latencyMs: Date.now() - t0 });
    }
    report.sections.responseMode = summarizeSection(modeResults);

    // ── 4. Voice WER ──
    console.log('▶ [4/7] Voice WER Calculation...');
    const werResults = VOICE_WER_SCENARIOS.map(s => {
        const computedWer = computeWER(s.expected, s.actual);
        return { ...s, computedWer: parseFloat(computedWer.toFixed(3)), passed: computedWer < 0.3 };
    });
    report.sections.voiceWER = {
        total: werResults.length,
        passed: werResults.filter(r => r.passed).length,
        failed: werResults.filter(r => !r.passed).length,
        avgWER: parseFloat((werResults.reduce((sum, r) => sum + r.computedWer, 0) / werResults.length).toFixed(3)),
        results: werResults
    };

    // ── 5. Tool Registry ──
    console.log('▶ [5/7] Tool Registry Permissions...');
    const toolResults = TOOL_REGISTRY_SCENARIOS.map(s => {
        const tool = toolRegistry.getTool(s.tool);
        const actual = tool ? tool.permissionLevel : null;
        return { ...s, actualPermission: actual, passed: actual === s.expectedPermission };
    });
    report.sections.toolRegistry = summarizeSection(toolResults);

    // ── 6. Memory System ──
    console.log('▶ [6/7] Memory System...');
    const memResults = [];
    try {
        const mem = await memoryDb.getMemory();
        memResults.push({ id: 'memory_load', passed: !!mem, detail: `facts=${(mem.facts||[]).length} prefs=${Object.keys(mem.preferences||{}).length}` });
        const searchRes = await memoryDb.searchMemoryByKeyword('name', 5);
        memResults.push({ id: 'memory_search', passed: Array.isArray(searchRes), detail: `results=${searchRes.length}` });
    } catch (e) {
        memResults.push({ id: 'memory_load', passed: false, error: e.message });
    }
    report.sections.memorySystem = { total: memResults.length, passed: memResults.filter(r => r.passed).length, failed: memResults.filter(r => !r.passed).length, results: memResults };

    // ── 7. V1 Harness (existing) ──
    console.log('▶ [7/7] V1 Evaluation Harness...');
    let v1Report = null;
    try {
        v1Report = await v1Harness.run();
        report.sections.v1Harness = v1Report;
    } catch (e) {
        report.sections.v1Harness = { passed: false, error: e.message };
    }

    // ── Aggregate ──
    const allResults = [...intentResults, ...brainResults, ...modeResults, ...werResults, ...toolResults, ...memResults];
    const totalPassed = allResults.filter(r => r.passed).length;
    const totalCount = allResults.length;
    const avgLatency = intentResults.reduce((s, r) => s + (r.latencyMs || 0), 0) / (intentResults.length || 1);

    report.aggregate = {
        totalScenarios: totalCount,
        passed: totalPassed,
        failed: totalCount - totalPassed,
        successRate: `${((totalPassed / totalCount) * 100).toFixed(1)}%`,
        avgRoutingLatencyMs: parseFloat(avgLatency.toFixed(2)),
        grade: totalPassed === totalCount ? 'A+' : totalPassed / totalCount >= 0.9 ? 'A' : totalPassed / totalCount >= 0.8 ? 'B' : totalPassed / totalCount >= 0.7 ? 'C' : 'D'
    };

    // ── Save ──
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'eval_summary.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'eval_summary.md'), generateMarkdown(report));

    printSummary(report);
    console.log(`\n✅ Reports saved to ${REPORT_DIR}/eval_summary.{json,md}\n`);
}

function summarizeSection(results) {
    return {
        total: results.length,
        passed: results.filter(r => r.passed).length,
        failed: results.filter(r => !r.passed).length,
        avgLatencyMs: parseFloat((results.reduce((s, r) => s + (r.latencyMs || 0), 0) / (results.length || 1)).toFixed(2)),
        results
    };
}

// ─────────────────── Markdown Report ───────────────────

function generateMarkdown(report) {
    const a = report.aggregate;
    const lines = [
        `# SUNDAY Full Evaluation Report`,
        ``,
        `> Generated: ${report.timestamp}`,
        ``,
        `## Overall Grade: ${a.grade}`,
        ``,
        `| Metric | Value |`,
        `| --- | --- |`,
        `| Total Scenarios | ${a.totalScenarios} |`,
        `| Passed | ${a.passed} |`,
        `| Failed | ${a.failed} |`,
        `| Success Rate | ${a.successRate} |`,
        `| Avg Routing Latency | ${a.avgRoutingLatencyMs} ms |`,
        ``,
    ];

    // Intent Classification
    const ic = report.sections.intentClassification;
    lines.push(`## 1. Intent Classification (${ic.passed}/${ic.total})`);
    lines.push(`| Scenario | Input | Expected | Actual | Agent Expected | Agent Actual | Result | Latency |`);
    lines.push(`| --- | --- | --- | --- | --- | --- | --- | --- |`);
    ic.results.forEach(r => lines.push(`| ${r.id} | ${r.input.substring(0,35)} | ${r.expectedIntent} | ${r.actualIntent||'ERR'} | ${r.expectedAgent} | ${r.actualAgent||'ERR'} | ${r.passed?'✅':'❌'} | ${r.latencyMs||0}ms |`));
    lines.push('');

    // Brain Router
    const br = report.sections.brainRouter;
    lines.push(`## 2. Brain Router (${br.passed}/${br.total})`);
    lines.push(`| Scenario | Input | Expected | Actual | Result |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    br.results.forEach(r => lines.push(`| ${r.id} | ${r.input.substring(0,35)} | ${r.expectedType} | ${r.actualType||'ERR'} | ${r.passed?'✅':'❌'} |`));
    lines.push('');

    // Response Mode
    const rm = report.sections.responseMode;
    lines.push(`## 3. Response Mode (${rm.passed}/${rm.total})`);
    lines.push(`| Scenario | Input | Expected | Actual | Result |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    rm.results.forEach(r => lines.push(`| ${r.id} | ${r.input.substring(0,35)} | ${r.expectedMode} | ${r.actualMode||'ERR'} | ${r.passed?'✅':'❌'} |`));
    lines.push('');

    // Voice WER
    const vw = report.sections.voiceWER;
    lines.push(`## 4. Voice WER (avg: ${vw.avgWER})`);
    lines.push(`| Scenario | Expected | Actual | WER | Result |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    vw.results.forEach(r => lines.push(`| ${r.id} | ${r.expected} | ${r.actual} | ${r.computedWer} | ${r.passed?'✅':'❌'} |`));
    lines.push('');

    // Tool Registry
    const tr = report.sections.toolRegistry;
    lines.push(`## 5. Tool Registry (${tr.passed}/${tr.total})`);
    lines.push(`| Tool | Expected | Actual | Result |`);
    lines.push(`| --- | --- | --- | --- |`);
    tr.results.forEach(r => lines.push(`| ${r.tool} | ${r.expectedPermission||'null'} | ${r.actualPermission||'null'} | ${r.passed?'✅':'❌'} |`));
    lines.push('');

    // Memory
    const ms = report.sections.memorySystem;
    lines.push(`## 6. Memory System (${ms.passed}/${ms.total})`);
    ms.results.forEach(r => lines.push(`- ${r.id}: ${r.passed?'✅':'❌'} ${r.detail||r.error||''}`));
    lines.push('');

    // V1 Harness
    const v1 = report.sections.v1Harness;
    if (v1 && v1.summary) {
        lines.push(`## 7. V1 Harness (${v1.summary.passed}/${v1.summary.total})`);
        (v1.results || []).forEach(r => lines.push(`- ${r.id}: ${r.passed?'✅':'❌'} (${r.latency_ms}ms)`));
    } else {
        lines.push(`## 7. V1 Harness — ${v1?.error || 'skipped'}`);
    }

    return lines.join('\n');
}

// ─────────────────── Terminal Summary ───────────────────

function printSummary(report) {
    const a = report.aggregate;
    console.log('\n┌──────────────────────────────────────────────┐');
    console.log(`│  Grade: ${a.grade}   Pass: ${a.passed}/${a.totalScenarios} (${a.successRate})`.padEnd(47) + '│');
    console.log(`│  Avg Routing Latency: ${a.avgRoutingLatencyMs} ms`.padEnd(47) + '│');
    console.log('└──────────────────────────────────────────────┘');

    for (const [name, section] of Object.entries(report.sections)) {
        if (section.total !== undefined) {
            const icon = section.failed === 0 ? '✅' : '⚠️';
            console.log(`  ${icon} ${name}: ${section.passed||0}/${section.total} passed`);
        }
    }
}

// ─────────────────── Entry Point ───────────────────

if (require.main === module) {
    runAll().catch(err => { console.error('Eval runner failed:', err); process.exit(1); });
}

module.exports = { runAll };
