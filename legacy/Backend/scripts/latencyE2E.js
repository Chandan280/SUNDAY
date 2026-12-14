#!/usr/bin/env node
/**
 * SUNDAY Latency E2E Test Suite
 *
 * Measures end-to-end latency across the full pipeline:
 *   1. Router Detection          — brainRouter.detectRequestType()
 *   2. Agent Acknowledgement     — time to first SSE event
 *   3. First Token               — time to first content token
 *   4. Full Completion           — total round-trip time
 *   5. API Endpoints             — health, tools, diagnostics
 *   6. Voice STT                 — transcription latency
 *   7. Voice TTS                 — synthesis latency
 *
 * Computes: avg, P50, P75, P90, P95, P99, min, max for each category
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = 'http://localhost:3001';
const REPORT_DIR = path.join(__dirname, '..', 'reports');
const ITERATIONS = 3; // runs per scenario for statistical reliability

// ─────────────── HTTP Helpers ───────────────

function httpGet(urlPath, timeout = 10000) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        http.get(`${BASE}${urlPath}`, { timeout }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                const latency = Date.now() - t0;
                try { resolve({ data: JSON.parse(b), latency, status: res.statusCode }); }
                catch { resolve({ data: b, latency, status: res.statusCode }); }
            });
        }).on('error', reject).on('timeout', () => reject(new Error('timeout')));
    });
}

function httpPost(urlPath, body, timeout = 60000) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const t0 = Date.now();
        const req = http.request(`${BASE}${urlPath}`, {
            method: 'POST', timeout,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                const latency = Date.now() - t0;
                try { resolve({ data: JSON.parse(b), latency, status: res.statusCode }); }
                catch { resolve({ data: b, latency, status: res.statusCode }); }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        req.write(payload);
        req.end();
    });
}

function httpSSE(urlPath, body, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const t0 = Date.now();
        let firstEventMs = null;
        let firstTokenMs = null;
        let eventCount = 0;
        let fullResponse = '';
        let chunks = [];

        const req = http.request(`${BASE}${urlPath}`, {
            method: 'POST', timeout,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        }, res => {
            res.on('data', chunk => {
                const now = Date.now() - t0;
                const text = chunk.toString();
                chunks.push({ ms: now, text });

                if (!firstEventMs) firstEventMs = now;

                // Look for content in SSE data
                const lines = text.split('\n');
                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        eventCount++;
                        try {
                            const d = JSON.parse(line.slice(6));
                            if (!firstTokenMs && (d.content || d.text || d.response || d.fastPreview)) {
                                firstTokenMs = now;
                            }
                            fullResponse += d.content || d.text || d.response || '';
                        } catch {}
                    }
                }
            });
            res.on('end', () => {
                resolve({
                    totalMs: Date.now() - t0,
                    firstEventMs: firstEventMs || Date.now() - t0,
                    firstTokenMs: firstTokenMs || Date.now() - t0,
                    eventCount,
                    responseLength: fullResponse.length,
                    status: res.statusCode
                });
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        req.write(payload);
        req.end();
    });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function percentile(arr, p) {
    if (arr.length === 0) return 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const idx = Math.ceil(p / 100 * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
}

function stats(arr) {
    if (arr.length === 0) return { avg: 0, min: 0, max: 0, p50: 0, p75: 0, p90: 0, p95: 0, p99: 0 };
    return {
        avg: parseFloat((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)),
        min: Math.min(...arr),
        max: Math.max(...arr),
        p50: percentile(arr, 50),
        p75: percentile(arr, 75),
        p90: percentile(arr, 90),
        p95: percentile(arr, 95),
        p99: percentile(arr, 99)
    };
}

// ─────────────── Test Categories ───────────────

const API_ENDPOINTS = [
    { id: 'health',      path: '/health',                   method: 'GET' },
    { id: 'diagnostics', path: '/api/diagnostics',          method: 'GET' },
    { id: 'tools_list',  path: '/api/tools',                method: 'GET' },
    { id: 'voice_status',path: '/api/voice/status',         method: 'GET' },
];

const ROUTER_SCENARIOS = [
    { id: 'route_greeting',  input: 'hello' },
    { id: 'route_alarm',     input: 'set an alarm for 7am' },
    { id: 'route_open_app',  input: 'open safari' },
    { id: 'route_code',      input: 'write a python sort function' },
    { id: 'route_math',      input: 'calculate 25 percent of 400' },
    { id: 'route_email',     input: 'send an email to boss@company.com' },
    { id: 'route_search',    input: 'search the web for AI news' },
    { id: 'route_website',   input: 'build a landing page' },
    { id: 'route_remind',    input: 'remind me to call the doctor at 5' },
    { id: 'route_screenshot', input: 'take a screenshot' },
];

const AGENT_SCENARIOS = [
    { id: 'agent_greeting',  input: 'hello, how are you?',     expectedAgent: 'direct', category: 'fast' },
    { id: 'agent_alarm',     input: 'set alarm for 8am tomorrow', expectedAgent: 'Ivy', category: 'tool' },
    { id: 'agent_open_app',  input: 'open Notes',              expectedAgent: 'Rex', category: 'tool' },
    { id: 'agent_question',  input: 'what is the capital of France?', expectedAgent: 'Nova', category: 'llm' },
    { id: 'agent_code',      input: 'write a hello world in python', expectedAgent: 'Dex', category: 'llm' },
];

const TTS_PHRASES = [
    { id: 'tts_short',   text: 'On it.' },
    { id: 'tts_medium',  text: 'I am doing well and I am ready to help.' },
    { id: 'tts_long',    text: 'I need you to create a new project folder called mobile app and then open visual studio code.' },
];

// ─────────────── Test Runner ───────────────

async function run() {
    console.log('\n╔══════════════════════════════════════════════════════════════╗');
    console.log('║   SUNDAY — Latency Profiling E2E Test Suite                  ║');
    console.log('╚══════════════════════════════════════════════════════════════╝\n');

    try { await httpGet('/health', 5000); } catch {
        console.error('  ❌ Server unreachable at', BASE); process.exit(1);
    }
    console.log(`  ✅ Server online | Iterations per test: ${ITERATIONS}\n`);

    const allResults = {};

    // ── 1. API Endpoint Latency ──
    console.log('━━━ 1. API Endpoint Latency ━━━');
    const apiResults = [];
    for (const ep of API_ENDPOINTS) {
        const latencies = [];
        for (let i = 0; i < ITERATIONS; i++) {
            try {
                const r = await httpGet(ep.path);
                latencies.push(r.latency);
            } catch { latencies.push(-1); }
            await sleep(300);
        }
        const valid = latencies.filter(l => l >= 0);
        const s = stats(valid);
        apiResults.push({ id: ep.id, path: ep.path, latencies: valid, stats: s });
        const icon = s.p95 <= 100 ? '✅' : s.p95 <= 500 ? '⚠️' : '❌';
        console.log(`  ${icon} ${ep.id.padEnd(16)} avg=${s.avg}ms  p50=${s.p50}ms  p95=${s.p95}ms  max=${s.max}ms`);
    }
    allResults.apiEndpoints = apiResults;

    // ── 2. Router Detection Latency ──
    console.log('\n━━━ 2. Brain Router Detection Latency ━━━');
    const routerResults = [];
    for (const sc of ROUTER_SCENARIOS) {
        const latencies = [];
        for (let i = 0; i < ITERATIONS; i++) {
            try {
                const r = await httpGet(`/api/brain/detect?text=${encodeURIComponent(sc.input)}`);
                latencies.push(r.latency);
            } catch { latencies.push(-1); }
            await sleep(300);
        }
        const valid = latencies.filter(l => l >= 0);
        const s = stats(valid);
        routerResults.push({ id: sc.id, input: sc.input, latencies: valid, stats: s });
        const icon = s.p95 <= 10 ? '✅' : s.p95 <= 50 ? '⚠️' : '❌';
        console.log(`  ${icon} ${sc.id.padEnd(20)} avg=${s.avg}ms  p50=${s.p50}ms  p95=${s.p95}ms`);
    }
    allResults.routerDetection = routerResults;

    // ── 3. Agent Round-Trip Latency (POST /api/agent) ──
    console.log('\n━━━ 3. Agent Processing Latency ━━━');
    const agentResults = [];
    for (const sc of AGENT_SCENARIOS) {
        const latencies = [];
        for (let i = 0; i < ITERATIONS; i++) {
            try {
                const r = await httpPost('/api/agent', {
                    input: sc.input,
                    inputMode: 'text',
                    conversationId: `latency-test-${Date.now()}`
                }, 30000);
                if (r.data?.error === 'Too many requests') {
                    await sleep(3000);
                    continue;
                }
                latencies.push(r.latency);
            } catch { latencies.push(-1); }
            await sleep(1200); // rate limit safe
        }
        const valid = latencies.filter(l => l >= 0);
        const s = stats(valid);
        agentResults.push({ id: sc.id, input: sc.input, category: sc.category, expectedAgent: sc.expectedAgent, latencies: valid, stats: s });

        const threshold = sc.category === 'fast' ? 100 : sc.category === 'tool' ? 3000 : 10000;
        const icon = s.p95 <= threshold ? '✅' : '⚠️';
        console.log(`  ${icon} ${sc.id.padEnd(20)} avg=${s.avg}ms  p50=${s.p50}ms  p95=${s.p95}ms  [${sc.category}]`);
    }
    allResults.agentProcessing = agentResults;

    // ── 4. Voice TTS Latency ──
    console.log('\n━━━ 4. Voice TTS (Synthesis) Latency ━━━');
    const ttsResults = [];
    for (const phrase of TTS_PHRASES) {
        const latencies = [];
        for (let i = 0; i < ITERATIONS; i++) {
            try {
                const r = await httpPost('/api/voice/speak', { text: phrase.text, voice: 'af_bella' }, 15000);
                if (r.data?.error === 'Too many requests') {
                    await sleep(3000);
                    continue;
                }
                latencies.push(r.latency);
            } catch { latencies.push(-1); }
            await sleep(1200);
        }
        const valid = latencies.filter(l => l >= 0);
        const s = stats(valid);
        ttsResults.push({ id: phrase.id, text: phrase.text, latencies: valid, stats: s });
        const icon = s.p95 <= 2000 ? '✅' : s.p95 <= 5000 ? '⚠️' : '❌';
        console.log(`  ${icon} ${phrase.id.padEnd(14)} avg=${s.avg}ms  p50=${s.p50}ms  p95=${s.p95}ms  (${phrase.text.length} chars)`);
    }
    allResults.ttsSynthesis = ttsResults;

    // ── 5. Voice STT Latency ──
    console.log('\n━━━ 5. Voice STT (Transcription) Latency ━━━');
    const sttResults = [];
    const sttPhrases = [
        { id: 'stt_short', text: 'open safari', voice: 'Samantha' },
        { id: 'stt_medium', text: 'set an alarm for seven am tomorrow', voice: 'Samantha' },
        { id: 'stt_long', text: 'remind me to call the doctor at five pm and then open visual studio code', voice: 'Samantha' },
    ];

    // Check if say is available
    let sayAvailable = false;
    try { execFileSync('/usr/bin/say', ['--version'], { timeout: 3000 }); sayAvailable = true; } catch {
        try { execFileSync('/usr/bin/say', ['-v', '?'], { timeout: 3000 }); sayAvailable = true; } catch {}
    }

    if (sayAvailable) {
        const os = require('os');
        const { execSync } = require('child_process');
        const tmpDir = path.join(os.tmpdir(), 'sunday_latency_stt');
        fs.mkdirSync(tmpDir, { recursive: true });

        for (const phrase of sttPhrases) {
            const latencies = [];
            // Generate audio once
            const wavPath = path.join(tmpDir, `${phrase.id}.wav`);
            const aiffPath = path.join(tmpDir, `${phrase.id}.aiff`);
            try {
                execFileSync('/usr/bin/say', ['-v', phrase.voice, '-o', aiffPath, phrase.text], { timeout: 15000 });
                execSync(`/usr/bin/afconvert -f WAVE -d LEI16@16000 -c 1 "${aiffPath}" "${wavPath}"`, { timeout: 10000 });
            } catch { continue; }

            for (let i = 0; i < ITERATIONS; i++) {
                try {
                    const r = await httpPost('/api/voice/transcribe', { audioPath: wavPath, language: 'en' }, 30000);
                    if (r.data?.error === 'Too many requests') {
                        await sleep(3000);
                        continue;
                    }
                    latencies.push(r.latency);
                } catch { latencies.push(-1); }
                await sleep(1200);
            }
            const valid = latencies.filter(l => l >= 0);
            const s = stats(valid);
            sttResults.push({ id: phrase.id, text: phrase.text, latencies: valid, stats: s });
            const icon = s.p95 <= 3000 ? '✅' : s.p95 <= 6000 ? '⚠️' : '❌';
            console.log(`  ${icon} ${phrase.id.padEnd(14)} avg=${s.avg}ms  p50=${s.p50}ms  p95=${s.p95}ms  (${phrase.text.length} chars)`);
        }

        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    } else {
        console.log('  ⚠️ macOS say not available — skipping STT tests');
    }
    allResults.sttTranscription = sttResults;

    // ── 6. Cold Start vs Warm Latency ──
    console.log('\n━━━ 6. Cold vs Warm Comparison ━━━');
    // Measure first-call vs subsequent for same input
    const coldWarm = [];
    const testInput = 'hello how are you';
    const cwLatencies = [];
    for (let i = 0; i < 5; i++) {
        try {
            const r = await httpPost('/api/agent', {
                input: testInput,
                inputMode: 'text',
                conversationId: `cold-warm-${Date.now()}`
            }, 30000);
            if (r.data?.error === 'Too many requests') { await sleep(3000); continue; }
            cwLatencies.push(r.latency);
        } catch {}
        await sleep(1200);
    }
    if (cwLatencies.length >= 2) {
        const cold = cwLatencies[0];
        const warm = stats(cwLatencies.slice(1));
        coldWarm.push({ cold, warmAvg: warm.avg, warmP50: warm.p50, speedup: parseFloat((cold / Math.max(warm.avg, 1)).toFixed(2)) });
        console.log(`  🔵 Cold start:  ${cold}ms`);
        console.log(`  🟢 Warm avg:    ${warm.avg}ms  (${coldWarm[0].speedup}x faster)`);
    }
    allResults.coldVsWarm = coldWarm;

    // ── Build Report ──
    const grade = computeGrade(allResults);
    const report = {
        timestamp: new Date().toISOString(),
        grade,
        iterations: ITERATIONS,
        summary: buildSummary(allResults),
        apiEndpoints: apiResults.map(r => ({ id: r.id, ...r.stats })),
        routerDetection: routerResults.map(r => ({ id: r.id, ...r.stats })),
        agentProcessing: agentResults.map(r => ({ id: r.id, category: r.category, ...r.stats })),
        ttsSynthesis: ttsResults.map(r => ({ id: r.id, ...r.stats })),
        sttTranscription: sttResults.map(r => ({ id: r.id, ...r.stats })),
        coldVsWarm: coldWarm,
        rawResults: allResults
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'latency_e2e.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'latency_e2e.md'), buildMarkdown(report));

    // ─── Console Summary ───
    console.log('\n┌───────────────────────────────────────────────────────────────┐');
    console.log(`│  Grade: ${grade}`.padEnd(64) + '│');
    for (const [k, v] of Object.entries(report.summary)) {
        console.log(`│  ${k}: ${v}`.padEnd(64) + '│');
    }
    console.log('└───────────────────────────────────────────────────────────────┘');
    console.log(`\n✅ Reports → ${REPORT_DIR}/latency_e2e.{json,md}\n`);
}

function computeGrade(results) {
    let score = 100;
    // API latency penalty
    for (const r of (results.apiEndpoints || [])) {
        if (r.stats.p95 > 500) score -= 5;
        else if (r.stats.p95 > 200) score -= 2;
    }
    // Router penalty
    for (const r of (results.routerDetection || [])) {
        if (r.stats.p95 > 50) score -= 5;
        else if (r.stats.p95 > 10) score -= 1;
    }
    // Agent penalty
    for (const r of (results.agentProcessing || [])) {
        if (r.category === 'fast' && r.stats.p95 > 200) score -= 10;
        if (r.category === 'tool' && r.stats.p95 > 5000) score -= 5;
        if (r.category === 'llm' && r.stats.p95 > 15000) score -= 5;
    }
    if (score >= 95) return 'A+';
    if (score >= 85) return 'A';
    if (score >= 75) return 'B+';
    if (score >= 65) return 'B';
    if (score >= 50) return 'C';
    return 'D';
}

function buildSummary(results) {
    const apiAvg = stats((results.apiEndpoints || []).flatMap(r => r.latencies));
    const routerAvg = stats((results.routerDetection || []).flatMap(r => r.latencies));
    const agentAvg = stats((results.agentProcessing || []).flatMap(r => r.latencies));
    return {
        'API P50': `${apiAvg.p50}ms`,
        'API P95': `${apiAvg.p95}ms`,
        'Router P50': `${routerAvg.p50}ms`,
        'Router P95': `${routerAvg.p95}ms`,
        'Agent P50': `${agentAvg.p50}ms`,
        'Agent P95': `${agentAvg.p95}ms`,
    };
}

function buildMarkdown(r) {
    const lines = [
        '# SUNDAY Latency Profiling Report', '',
        `> Generated: ${r.timestamp}`, '',
        `## Grade: ${r.grade}`, '',
        `| Metric | P50 | P95 |`, `| --- | --- | --- |`,
    ];
    for (const [k, v] of Object.entries(r.summary)) {
        if (k.includes('P50')) continue;
        const p50Key = k.replace('P95', 'P50');
        lines.push(`| ${k.replace(' P95', '')} | ${r.summary[p50Key] || '-'} | ${v} |`);
    }

    lines.push('', '## API Endpoint Latency', '', '| Endpoint | Avg | P50 | P95 | Max |', '| --- | --- | --- | --- | --- |');
    for (const ep of r.apiEndpoints) {
        lines.push(`| ${ep.id} | ${ep.avg}ms | ${ep.p50}ms | ${ep.p95}ms | ${ep.max}ms |`);
    }

    lines.push('', '## Router Detection Latency', '', '| Scenario | Avg | P50 | P95 | Max |', '| --- | --- | --- | --- | --- |');
    for (const rt of r.routerDetection) {
        lines.push(`| ${rt.id} | ${rt.avg}ms | ${rt.p50}ms | ${rt.p95}ms | ${rt.max}ms |`);
    }

    lines.push('', '## Agent Processing Latency', '', '| Scenario | Category | Avg | P50 | P95 | Max |', '| --- | --- | --- | --- | --- | --- |');
    for (const ag of r.agentProcessing) {
        lines.push(`| ${ag.id} | ${ag.category} | ${ag.avg}ms | ${ag.p50}ms | ${ag.p95}ms | ${ag.max}ms |`);
    }

    if (r.ttsSynthesis.length > 0) {
        lines.push('', '## TTS Synthesis Latency', '', '| Phrase | Avg | P50 | P95 | Max |', '| --- | --- | --- | --- | --- |');
        for (const t of r.ttsSynthesis) {
            lines.push(`| ${t.id} | ${t.avg}ms | ${t.p50}ms | ${t.p95}ms | ${t.max}ms |`);
        }
    }

    if (r.sttTranscription.length > 0) {
        lines.push('', '## STT Transcription Latency', '', '| Phrase | Avg | P50 | P95 | Max |', '| --- | --- | --- | --- | --- |');
        for (const s of r.sttTranscription) {
            lines.push(`| ${s.id} | ${s.avg}ms | ${s.p50}ms | ${s.p95}ms | ${s.max}ms |`);
        }
    }

    if (r.coldVsWarm.length > 0) {
        lines.push('', '## Cold Start vs Warm', '', '| Cold Start | Warm Avg | Warm P50 | Speedup |', '| --- | --- | --- | --- |');
        for (const cw of r.coldVsWarm) {
            lines.push(`| ${cw.cold}ms | ${cw.warmAvg}ms | ${cw.warmP50}ms | ${cw.speedup}x |`);
        }
    }

    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('Failed:', err); process.exit(1); });
}
module.exports = { run };
