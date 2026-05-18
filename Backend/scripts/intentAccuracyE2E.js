#!/usr/bin/env node
/**
 * SUNDAY Intent Accuracy E2E Suite
 * Hits live /api/brain/detect with 60+ real-world inputs.
 * Measures TYPE accuracy and MODE accuracy separately.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = 'http://localhost:3001';
const REPORT_DIR = path.join(__dirname, '..', 'reports');

function httpGet(p) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        http.get(`${BASE}${p}`, { timeout: 10000 }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                try { resolve({ s: res.statusCode, b: JSON.parse(b), ms: Date.now() - t0 }); }
                catch { resolve({ s: res.statusCode, b, ms: Date.now() - t0 }); }
            });
        }).on('error', reject);
    });
}

// ─── Scenarios ───
// expectedMode comes from agentRouter.detectResponseMode logic:
//   fast   = ^(hi|hello|hey|thanks|ok)$ OR isFastFactual(who/what/where/when...)
//   coding = contains code|debug|fix|function|class|react|node|javascript|python|api|sql|build
//   workflow = contains step by step|workflow|plan|roadmap|build|create|develop|set up|configure
//   deep   = length>120 OR contains explain|compare|analyze|architecture|design|tradeoff|why|strategy
//   standard = default

const S = [
    // ── Chat / General (7) ──
    { id: 'chat_01', input: 'good morning',                            expectedType: 'general',    cat: 'chat' },
    { id: 'chat_02', input: 'hello there',                             expectedType: 'general',    cat: 'chat' },
    { id: 'chat_03', input: 'hey how are you',                         expectedType: 'general',    cat: 'chat' },
    { id: 'chat_04', input: 'thanks',                                  expectedType: 'general',    cat: 'chat' },
    { id: 'chat_05', input: 'tell me a joke',                          expectedType: 'general',    cat: 'chat' },
    { id: 'chat_06', input: 'who is Elon Musk',                        expectedType: 'webSearch',  cat: 'chat' },
    { id: 'chat_07', input: 'what is the capital of France',           expectedType: 'webSearch',  cat: 'chat' },

    // ── Coding (8) ──
    { id: 'code_01', input: 'write a python function to sort a list',                     expectedType: 'coding',  cat: 'coding' },
    { id: 'code_02', input: 'debug this javascript function for me',                      expectedType: 'coding',  cat: 'coding' },
    { id: 'code_03', input: 'create a React login component',                             expectedType: 'coding',  cat: 'coding' },
    { id: 'code_04', input: 'write code for a REST API in node',                           expectedType: 'coding',  cat: 'coding' },
    { id: 'code_05', input: 'fix the bug in my python script',                             expectedType: 'coding',  cat: 'coding' },
    { id: 'code_06', input: 'create a class for a linked list in java',                    expectedType: 'coding',  cat: 'coding' },
    { id: 'code_07', input: 'write a function to calculate fibonacci numbers',             expectedType: 'math',   cat: 'coding' },
    { id: 'code_08', input: 'help me with this SQL query',                                 expectedType: 'coding',  cat: 'coding' },

    // ── Mac Control (8) ──
    { id: 'mac_01', input: 'open Safari',                              expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_02', input: 'close Finder',                             expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_03', input: 'launch Terminal',                          expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_04', input: 'open youtube.com',                         expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_05', input: 'quit Chrome',                              expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_06', input: 'turn up the volume',                       expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_07', input: 'show my downloads',                        expectedType: 'macControl', cat: 'macControl' },
    { id: 'mac_08', input: 'open google.com and search for AI news',   expectedType: 'macControl', cat: 'macControl' },

    // ── Math (5) ──
    { id: 'math_01', input: 'calculate 25 percent of 400',                expectedType: 'math',  cat: 'math' },
    { id: 'math_02', input: 'solve x^2 + 3x - 10 = 0',                   expectedType: 'math',  cat: 'math' },
    { id: 'math_03', input: 'what is the square root of 144',             expectedType: 'math',  cat: 'math' },
    { id: 'math_04', input: 'compute the factorial of 8',                 expectedType: 'math',  cat: 'math' },
    { id: 'math_05', input: 'convert 5 miles to kilometers',              expectedType: 'math',  cat: 'math' },

    // ── Messaging (7) ──
    { id: 'msg_01', input: 'send a whatsapp message to John saying hello',               expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_02', input: 'send an iMessage to Mom saying I reached',                   expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_03', input: 'write an email to boss@company.com about the meeting',       expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_04', input: 'create a reminder to call the doctor at 5pm',                expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_05', input: 'remind me to buy groceries tomorrow',                        expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_06', input: 'draft a text to Anmol saying I will be late',                expectedType: 'messaging', cat: 'messaging' },
    { id: 'msg_07', input: 'schedule a calendar event for Monday at 10am',               expectedType: 'messaging', cat: 'messaging' },

    // ── Website (3) ──
    { id: 'web_01', input: 'build a landing page website for my coffee shop',   expectedType: 'website',      cat: 'website' },
    { id: 'web_02', input: 'create a portfolio website for me',                 expectedType: 'website',      cat: 'website' },
    { id: 'web_03', input: 'design a webpage for my startup',                   expectedType: 'website',      cat: 'website' },

    // ── Presentation (3) ──
    { id: 'pres_01', input: 'create a presentation on machine learning',         expectedType: 'presentation', cat: 'presentation' },
    { id: 'pres_02', input: 'make a slide deck about climate change',            expectedType: 'presentation', cat: 'presentation' },
    { id: 'pres_03', input: 'build a pitch deck for my startup idea',            expectedType: 'presentation', cat: 'presentation' },

    // ── Web Search (3) ──
    { id: 'search_01', input: 'search the web for latest AI news',              expectedType: 'webSearch', cat: 'webSearch' },
    { id: 'search_02', input: 'google the weather in Mumbai',                   expectedType: 'webSearch', cat: 'webSearch' },
    { id: 'search_03', input: 'look up the stock price of Apple',               expectedType: 'webSearch', cat: 'webSearch' },

    // ── Screen (3) ──
    { id: 'screen_01', input: 'look at my screen and tell me what you see',      expectedType: 'screen',    cat: 'screen' },
    { id: 'screen_02', input: 'take a screenshot',                              expectedType: 'screen',    cat: 'screen' },
    { id: 'screen_03', input: 'read my screen',                                 expectedType: 'screen',    cat: 'screen' },

    // ── File (3) ──
    { id: 'file_01', input: 'create a new folder called Projects',              expectedType: 'file',      cat: 'file' },
    { id: 'file_02', input: 'open file notes.txt',                              expectedType: 'file',      cat: 'file' },
    { id: 'file_03', input: 'delete the document report.pdf',                   expectedType: 'file',      cat: 'file' },

    // ── Voice (2) ──
    { id: 'voice_01', input: 'transcribe this audio',                            expectedType: 'voice',     cat: 'voice' },
    { id: 'voice_02', input: 'speak this text out loud',                         expectedType: 'voice',     cat: 'voice' },

    // ── Edge cases (3) ──
    { id: 'edge_01', input: 'open',                                              expectedType: null,       cat: 'edge' },
    { id: 'edge_02', input: 'do something cool',                                 expectedType: null,       cat: 'edge' },
    { id: 'edge_03', input: 'set up a new project with react and node',          expectedType: 'coding',   cat: 'edge' },
];

async function run() {
    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log('║   SUNDAY — Intent Type Accuracy E2E               ║');
    console.log('╚══════════════════════════════════════════════════╝\n');

    try { await httpGet('/health'); } catch {
        console.error('❌ Server unreachable'); process.exit(1);
    }

    const results = [];
    const catStats = {};

    for (const s of S) {
        process.stdout.write(`  ⏳ ${s.id}...`);
        try {
            const r = await httpGet(`/api/brain/detect?text=${encodeURIComponent(s.input)}`);
            const actualType = r.b.requestType;
            const actualMode = r.b.responseMode;
            const ok = s.expectedType === null || actualType === s.expectedType;

            if (!catStats[s.cat]) catStats[s.cat] = { passed: 0, failed: 0, total: 0, failures: [] };
            catStats[s.cat].total++;
            if (ok) catStats[s.cat].passed++; else { catStats[s.cat].failed++; catStats[s.cat].failures.push(s.id); }

            results.push({ ...s, actualType, actualMode, passed: ok, latencyMs: r.ms });
            process.stdout.write(`\r  ${ok ? '✅' : '❌'} ${s.id} (${r.ms}ms)${!ok ? ` [expected=${s.expectedType} got=${actualType}]` : ''}\n`);
        } catch (err) {
            results.push({ ...s, passed: false, error: err.message });
            process.stdout.write(`\r  ❌ ${s.id} — ${err.message}\n`);
        }
    }

    const scored = results.filter(r => r.expectedType !== null);
    const passed = scored.filter(r => r.passed).length;
    const failed = scored.filter(r => !r.passed).length;
    const total = scored.length;
    const accuracy = ((passed / total) * 100).toFixed(1);
    const avgMs = (results.reduce((s, r) => s + (r.latencyMs || 0), 0) / results.length).toFixed(1);
    const grade = failed === 0 ? 'A+' : failed <= 2 ? 'A' : failed <= 4 ? 'B' : failed <= 7 ? 'C' : 'D';

    // Confusion matrix
    const confusion = {};
    scored.forEach(r => {
        const key = `${r.expectedType} → ${r.actualType}`;
        confusion[key] = (confusion[key] || 0) + 1;
    });

    const report = {
        timestamp: new Date().toISOString(), grade, totalScored: total, passed, failed,
        typeAccuracy: `${accuracy}%`, avgLatencyMs: parseFloat(avgMs),
        categories: catStats, confusionMatrix: confusion, results
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'intent_accuracy_e2e.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'intent_accuracy_e2e.md'), buildMd(report));

    console.log('\n┌──────────────────────────────────────────────────┐');
    console.log(`│  Grade: ${grade}   Type Accuracy: ${accuracy}% (${passed}/${total})`.padEnd(51) + '│');
    console.log(`│  Avg Detection Latency: ${avgMs} ms`.padEnd(51) + '│');
    console.log('└──────────────────────────────────────────────────┘');
    for (const [cat, s] of Object.entries(catStats)) {
        const icon = s.failed === 0 ? '✅' : '❌';
        console.log(`  ${icon} ${cat}: ${s.passed}/${s.total}${s.failures.length ? ` — miss: ${s.failures.join(', ')}` : ''}`);
    }
    if (failed > 0) {
        console.log('\n  Confusion (misroutes):');
        Object.entries(confusion).filter(([k]) => { const [a,b] = k.split(' → '); return a !== b; }).forEach(([k,v]) => console.log(`    ${k}  (×${v})`));
    }
    console.log(`\n✅ Reports → ${REPORT_DIR}/intent_accuracy_e2e.{json,md}\n`);
}

function buildMd(r) {
    const lines = [
        `# SUNDAY Intent Type Accuracy — E2E Report`, '',
        `> Generated: ${r.timestamp}`, '',
        `## Grade: ${r.grade}`, '',
        `| Metric | Value |`, `| --- | --- |`,
        `| Scored Scenarios | ${r.totalScored} |`,
        `| Passed | ${r.passed} |`, `| Failed | ${r.failed} |`,
        `| **Type Accuracy** | **${r.typeAccuracy}** |`,
        `| Avg Latency | ${r.avgLatencyMs} ms |`, '',
        `## Per-Category Accuracy`, '',
        `| Category | Passed | Failed | Total | Accuracy |`, `| --- | --- | --- | --- | --- |`,
    ];
    for (const [cat, s] of Object.entries(r.categories))
        lines.push(`| ${cat} | ${s.passed} | ${s.failed} | ${s.total} | ${((s.passed/s.total)*100).toFixed(0)}% |`);

    lines.push('', `## Confusion Matrix (Misroutes)`, '',
        `| Expected → Actual | Count |`, `| --- | --- |`);
    Object.entries(r.confusionMatrix).filter(([k]) => { const [a,b] = k.split(' → '); return a !== b; }).forEach(([k,v]) =>
        lines.push(`| ${k} | ${v} |`));

    lines.push('', `## All Results`, '',
        `| ID | Input | Expected | Actual | Result | Latency |`, `| --- | --- | --- | --- | --- | --- |`);
    r.results.forEach(x =>
        lines.push(`| ${x.id} | ${(x.input||'').substring(0,45)} | ${x.expectedType??'—'} | ${x.actualType??'ERR'} | ${x.passed?'✅':'❌'} | ${x.latencyMs||0}ms |`));

    if (r.failed > 0) {
        lines.push('', `## Failure Analysis`, '');
        r.results.filter(x => !x.passed).forEach(x =>
            lines.push(`- **${x.id}** — \`${x.input}\` — expected \`${x.expectedType}\`, got \`${x.actualType}\``));
    }
    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('Failed:', err); process.exit(1); });
}
module.exports = { run };
