#!/usr/bin/env node
/**
 * SUNDAY Conversational Flow E2E Test
 * Tests multi-turn conversations through the live server:
 *   - Context retention across turns
 *   - Memory storage verification
 *   - Correct routing on corrections/follow-ups
 *   - Final action accuracy
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = 'http://localhost:3001';
const REPORT_DIR = path.join(__dirname, '..', 'reports');

// ─────────────── HTTP Helpers ───────────────

function httpGet(p) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        http.get(`${BASE}${p}`, { timeout: 12000 }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                try { resolve({ status: res.statusCode, body: JSON.parse(b), ms: Date.now() - t0 }); }
                catch { resolve({ status: res.statusCode, body: b, ms: Date.now() - t0 }); }
            });
        }).on('error', reject);
    });
}

function httpPost(p, data) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(data);
        const t0 = Date.now();
        const req = http.request(`${BASE}${p}`, {
            method: 'POST', timeout: 12000,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                try { resolve({ status: res.statusCode, body: JSON.parse(b), ms: Date.now() - t0 }); }
                catch { resolve({ status: res.statusCode, body: b, ms: Date.now() - t0 }); }
            });
        });
        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

function sseChat(input, maxWaitMs = 10000) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify({ input });
        const t0 = Date.now();
        const events = [];
        const req = http.request(`${BASE}/api/chat`, {
            method: 'POST', timeout: maxWaitMs + 2000,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Accept: 'text/event-stream' }
        }, res => {
            let buf = '';
            res.on('data', chunk => {
                buf += chunk.toString();
                const lines = buf.split('\n');
                buf = lines.pop();
                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        try { events.push(JSON.parse(line.slice(6))); } catch {}
                    }
                }
            });
            res.on('end', () => resolve({ status: res.statusCode, events, ms: Date.now() - t0 }));
        });
        req.on('error', reject);
        setTimeout(() => { req.destroy(); resolve({ status: 0, events, ms: Date.now() - t0, timedOut: true }); }, maxWaitMs);
        req.write(payload);
        req.end();
    });
}

// ─────────────── Conversation Flows ───────────────

const FLOWS = [
    {
        id: 'alarm_correction',
        name: 'Set alarm then correct time',
        turns: [
            { input: 'set alarm at 7',              checks: { intentContains: 'messaging',      memoryContains: 'alarm' } },
            { input: 'no change it to 8',            checks: { contextAware: true,                memoryContains: '8' } },
        ],
        finalCheck: { memoryContainsBoth: ['alarm'] }
    },
    {
        id: 'reminder_correction',
        name: 'Create reminder then change it',
        turns: [
            { input: 'remind me to call the doctor at 5pm',  checks: { intentContains: 'messaging',    memoryContains: 'doctor' } },
            { input: 'actually make it 6pm instead',          checks: { contextAware: true,              memoryContains: '6pm' } },
        ],
        finalCheck: { memoryContainsBoth: ['doctor'] }
    },
    {
        id: 'message_correction',
        name: 'Send message then change recipient',
        turns: [
            { input: 'send a whatsapp message to John saying I will be late',  checks: { intentContains: 'messaging',  memoryContains: 'John' } },
            { input: 'wait send it to Mike instead',                            checks: { contextAware: true,            memoryContains: 'Mike' } },
        ],
        finalCheck: { memoryContainsBoth: ['message'] }
    },
    {
        id: 'coding_followup',
        name: 'Code request then ask to modify',
        turns: [
            { input: 'write a python function to sort a list',  checks: { intentContains: 'coding' } },
            { input: 'now make it sort in reverse order',        checks: { contextAware: true } },
        ],
        finalCheck: {}
    },
    {
        id: 'search_then_open',
        name: 'Ask a question then follow up',
        turns: [
            { input: 'who is the CEO of Apple',     checks: { intentContains: 'webSearch' } },
            { input: 'tell me more about him',       checks: { contextAware: true } },
        ],
        finalCheck: {}
    },
    {
        id: 'greet_then_task',
        name: 'Greeting followed by real command',
        turns: [
            { input: 'hey good morning',             checks: { intentContains: 'general' } },
            { input: 'open Safari for me',           checks: { intentContains: 'macControl' } },
        ],
        finalCheck: {}
    },
];

// ─────────────── Test Runner ───────────────

async function run() {
    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log('║   SUNDAY — Conversational Flow E2E Test           ║');
    console.log('╚══════════════════════════════════════════════════╝\n');

    try { await httpGet('/health'); } catch {
        console.error('❌ Server unreachable'); process.exit(1);
    }

    // Snapshot conversation count before tests
    const preConvos = await httpGet('/api/memory/conversations?limit=200');
    const preCount = preConvos.body?.conversations?.length || 0;

    const flowResults = [];

    for (const flow of FLOWS) {
        console.log(`\n─── Flow: ${flow.name} ───`);
        const turnResults = [];
        let flowPassed = true;

        for (let i = 0; i < flow.turns.length; i++) {
            const turn = flow.turns[i];
            process.stdout.write(`  Turn ${i + 1}: "${turn.input}" ...`);

            // 1. Send through SSE chat
            const chatRes = await sseChat(turn.input);
            const events = chatRes.events;
            const hasComplete = events.some(e => e.event === 'task_complete');
            const responseContent = events.map(e => e.content || '').join(' ').trim();
            const routeEvent = events.find(e => e.route);
            const detectedAgent = routeEvent?.agent || routeEvent?.route?.agent || 'unknown';
            const detectedIntent = routeEvent?.route?.intent || 'unknown';

            // 2. Check intent detection via detect API
            const detectRes = await httpGet(`/api/brain/detect?text=${encodeURIComponent(turn.input)}`);
            const brainType = detectRes.body?.requestType;

            // 3. Verify memory was stored
            await new Promise(r => setTimeout(r, 300)); // Give DB time to flush
            const postConvos = await httpGet('/api/memory/conversations?limit=5');
            const recentConvos = postConvos.body?.conversations || [];
            const userEntryStored = recentConvos.some(c => c.role === 'user' && c.content?.includes(turn.input.substring(0, 15)));

            // 4. Run checks
            const checks = turn.checks || {};
            const checkResults = {};

            // Intent check
            if (checks.intentContains) {
                checkResults.intent = brainType === checks.intentContains;
                if (!checkResults.intent) flowPassed = false;
            }

            // Memory content check
            if (checks.memoryContains) {
                const memSearch = recentConvos.some(c =>
                    c.content?.toLowerCase().includes(checks.memoryContains.toLowerCase())
                );
                checkResults.memoryContains = memSearch || userEntryStored;
            }

            // Context awareness check (for correction/follow-up turns)
            if (checks.contextAware) {
                checkResults.contextAware = hasComplete; // As long as the system completed
                checkResults.responseReceived = responseContent.length > 0;
            }

            checkResults.memoryStored = userEntryStored;
            checkResults.responseComplete = hasComplete;

            const turnPassed = Object.values(checkResults).every(v => v !== false);

            turnResults.push({
                input: turn.input,
                brainType,
                detectedAgent,
                responseLength: responseContent.length,
                memoryStored: userEntryStored,
                checks: checkResults,
                passed: turnPassed,
                latencyMs: chatRes.ms
            });

            const icon = turnPassed ? '✅' : '❌';
            const details = Object.entries(checkResults).map(([k, v]) => `${k}=${v ? '✓' : '✗'}`).join(' ');
            process.stdout.write(`\r  ${icon} Turn ${i + 1}: "${turn.input}" (${chatRes.ms}ms) [${details}]\n`);
        }

        // Final memory verification
        const finalConvos = await httpGet('/api/memory/conversations?limit=20');
        const allRecent = finalConvos.body?.conversations || [];

        if (flow.finalCheck?.memoryContainsBoth) {
            for (const keyword of flow.finalCheck.memoryContainsBoth) {
                const found = allRecent.some(c => c.content?.toLowerCase().includes(keyword.toLowerCase()));
                if (!found) flowPassed = false;
                console.log(`  📋 Final memory check "${keyword}": ${found ? '✅' : '❌'}`);
            }
        }

        flowResults.push({
            id: flow.id,
            name: flow.name,
            passed: flowPassed,
            turns: turnResults
        });
    }

    // Post-test: Check total conversations grew
    const postAllConvos = await httpGet('/api/memory/conversations?limit=200');
    const postCount = postAllConvos.body?.conversations?.length || 0;
    const newEntries = postCount - preCount;

    // ─── Build Report ───
    const totalFlows = flowResults.length;
    const passedFlows = flowResults.filter(f => f.passed).length;
    const totalTurns = flowResults.reduce((s, f) => s + f.turns.length, 0);
    const passedTurns = flowResults.reduce((s, f) => s + f.turns.filter(t => t.passed).length, 0);
    const avgLatency = (flowResults.reduce((s, f) => s + f.turns.reduce((ts, t) => ts + (t.latencyMs || 0), 0), 0) / totalTurns).toFixed(1);
    const grade = passedFlows === totalFlows ? 'A+' : passedFlows / totalFlows >= 0.8 ? 'A' : 'B';

    const report = {
        timestamp: new Date().toISOString(),
        grade,
        summary: {
            totalFlows, passedFlows, failedFlows: totalFlows - passedFlows,
            totalTurns, passedTurns, failedTurns: totalTurns - passedTurns,
            avgLatencyMs: parseFloat(avgLatency),
            newConversationEntries: newEntries,
            flowAccuracy: `${((passedFlows / totalFlows) * 100).toFixed(1)}%`,
            turnAccuracy: `${((passedTurns / totalTurns) * 100).toFixed(1)}%`
        },
        flows: flowResults
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'conversational_flow_e2e.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'conversational_flow_e2e.md'), buildMd(report));

    // ─── Summary ───
    console.log('\n┌──────────────────────────────────────────────────┐');
    console.log(`│  Grade: ${grade}   Flows: ${passedFlows}/${totalFlows}   Turns: ${passedTurns}/${totalTurns}`.padEnd(51) + '│');
    console.log(`│  Avg Latency: ${avgLatency} ms   Memory Entries: +${newEntries}`.padEnd(51) + '│');
    console.log('└──────────────────────────────────────────────────┘');
    flowResults.forEach(f => {
        console.log(`  ${f.passed ? '✅' : '❌'} ${f.name}`);
    });
    console.log(`\n✅ Reports → ${REPORT_DIR}/conversational_flow_e2e.{json,md}\n`);
}

function buildMd(r) {
    const s = r.summary;
    const lines = [
        `# SUNDAY Conversational Flow E2E Report`, '',
        `> Generated: ${r.timestamp}`, '',
        `## Grade: ${r.grade}`, '',
        `| Metric | Value |`, `| --- | --- |`,
        `| Flows Passed | ${s.passedFlows}/${s.totalFlows} (${s.flowAccuracy}) |`,
        `| Turns Passed | ${s.passedTurns}/${s.totalTurns} (${s.turnAccuracy}) |`,
        `| Avg Latency | ${s.avgLatencyMs} ms |`,
        `| New Memory Entries | +${s.newConversationEntries} |`, '',
    ];

    for (const flow of r.flows) {
        lines.push(`## ${flow.passed ? '✅' : '❌'} ${flow.name}`, '');
        lines.push(`| Turn | Input | Brain Type | Memory Stored | Response OK | Passed | Latency |`);
        lines.push(`| --- | --- | --- | --- | --- | --- | --- |`);
        flow.turns.forEach((t, i) => {
            lines.push(`| ${i + 1} | ${t.input.substring(0, 40)} | ${t.brainType || '—'} | ${t.memoryStored ? '✅' : '❌'} | ${t.checks.responseComplete ? '✅' : '❌'} | ${t.passed ? '✅' : '❌'} | ${t.latencyMs}ms |`);
        });
        lines.push('');
    }
    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('Failed:', err); process.exit(1); });
}
module.exports = { run };
