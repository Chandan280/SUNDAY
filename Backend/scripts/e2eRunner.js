#!/usr/bin/env node
/**
 * SUNDAY E2E Test Suite
 * Hits the live server at http://localhost:3001 with real HTTP requests.
 * Usage: node Backend/scripts/e2eRunner.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE = process.env.SUNDAY_E2E_BASE_URL || 'http://localhost:3001';
const REPORT_DIR = path.join(__dirname, '..', 'reports');
const TIMEOUT_MS = 15000;

// ─────────────── HTTP helpers ───────────────

function httpGet(urlPath) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        const req = http.get(`${BASE}${urlPath}`, { timeout: TIMEOUT_MS }, (res) => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, body: JSON.parse(body), latencyMs: Date.now() - t0 });
                } catch {
                    resolve({ status: res.statusCode, body, latencyMs: Date.now() - t0 });
                }
            });
        });
        req.on('error', e => reject(e));
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    });
}

function httpPost(urlPath, data) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(data);
        const t0 = Date.now();
        const req = http.request(`${BASE}${urlPath}`, {
            method: 'POST', timeout: TIMEOUT_MS,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        }, (res) => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, body: JSON.parse(body), latencyMs: Date.now() - t0 });
                } catch {
                    resolve({ status: res.statusCode, body, latencyMs: Date.now() - t0 });
                }
            });
        });
        req.on('error', e => reject(e));
        req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
        req.write(payload);
        req.end();
    });
}

function ssePost(urlPath, data, maxWaitMs = 12000) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(data);
        const t0 = Date.now();
        const events = [];
        const req = http.request(`${BASE}${urlPath}`, {
            method: 'POST', timeout: maxWaitMs + 2000,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'Accept': 'text/event-stream' }
        }, (res) => {
            let buffer = '';
            res.on('data', chunk => {
                buffer += chunk.toString();
                const lines = buffer.split('\n');
                buffer = lines.pop();
                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        try { events.push(JSON.parse(line.slice(6))); } catch {}
                    }
                }
            });
            res.on('end', () => {
                resolve({ status: res.statusCode, events, latencyMs: Date.now() - t0 });
            });
        });
        req.on('error', e => reject(e));
        setTimeout(() => { req.destroy(); resolve({ status: 0, events, latencyMs: Date.now() - t0, timedOut: true }); }, maxWaitMs);
        req.write(payload);
        req.end();
    });
}

// ─────────────── Test definitions ───────────────

const tests = [];
function test(id, category, fn) { tests.push({ id, category, fn }); }

// ── Health & System ──
test('health_basic', 'system', async () => {
    const r = await httpGet('/api/health');
    return { passed: r.status === 200 && r.body.status === 'healthy', latencyMs: r.latencyMs, detail: `uptime=${Math.round(r.body.uptime||0)}s` };
});

test('health_root', 'system', async () => {
    const r = await httpGet('/health');
    return { passed: r.status === 200 && r.body.ok === true, latencyMs: r.latencyMs };
});

test('diagnostics', 'system', async () => {
    const r = await httpGet('/api/diagnostics');
    return { passed: r.status === 200 && r.body.system && r.body.backend, latencyMs: r.latencyMs, detail: `node=${r.body.backend?.nodeVersion}` };
});

test('diagnostics_v2', 'system', async () => {
    const r = await httpGet('/api/diagnostics/v2');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('settings_get', 'system', async () => {
    const r = await httpGet('/api/settings');
    return { passed: r.status === 200 && r.body.success && r.body.settings, latencyMs: r.latencyMs };
});

test('tools_list', 'system', async () => {
    const r = await httpGet('/api/tools');
    const count = typeof r.body === 'object' ? Object.keys(r.body).length : 0;
    return { passed: r.status === 200 && count > 10, latencyMs: r.latencyMs, detail: `tools=${count}` };
});

test('plugins_list', 'system', async () => {
    const r = await httpGet('/api/plugins');
    return { passed: r.status === 200 && r.body.success, latencyMs: r.latencyMs };
});

test('reliability_state', 'system', async () => {
    const r = await httpGet('/api/reliability/state');
    return { passed: r.status === 200 && r.body.success, latencyMs: r.latencyMs };
});

test('logs_get', 'system', async () => {
    const r = await httpGet('/api/logs?limit=5');
    return { passed: r.status === 200 && Array.isArray(r.body), latencyMs: r.latencyMs, detail: `entries=${r.body.length}` };
});

test('performance_stats', 'system', async () => {
    const r = await httpGet('/api/performance/stats');
    return { passed: r.status === 200 && typeof r.body === 'object', latencyMs: r.latencyMs };
});

// ── Brain Router API ──
test('brain_route_coding', 'router', async () => {
    const r = await httpPost('/api/brain/route', { request: 'write a python function to sort a list' });
    return { passed: r.status === 200 && r.body.route?.requestType === 'coding', latencyMs: r.latencyMs, detail: `type=${r.body.route?.requestType}` };
});

test('brain_route_messaging', 'router', async () => {
    const r = await httpPost('/api/brain/route', { request: 'send a whatsapp message to John' });
    return { passed: r.status === 200 && r.body.route?.requestType === 'messaging', latencyMs: r.latencyMs, detail: `type=${r.body.route?.requestType}` };
});

test('brain_detect', 'router', async () => {
    const r = await httpGet('/api/brain/detect?text=open+Safari');
    return { passed: r.status === 200 && r.body.requestType === 'macControl', latencyMs: r.latencyMs, detail: `type=${r.body.requestType}` };
});

test('brain_status', 'router', async () => {
    const r = await httpGet('/api/brain/status');
    return { passed: r.status === 200 && r.body.routerActive === true, latencyMs: r.latencyMs };
});

// ── Agent Status ──
test('agent_status_all', 'agents', async () => {
    const r = await httpGet('/api/agent/all');
    return { passed: r.status === 200 && typeof r.body === 'object', latencyMs: r.latencyMs };
});

test('agent_status_nova', 'agents', async () => {
    const r = await httpGet('/api/agent/nova');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('agent_status_dex', 'agents', async () => {
    const r = await httpGet('/api/agent/dex');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('agent_status_rex', 'agents', async () => {
    const r = await httpGet('/api/agent/rex');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('agent_status_ivy', 'agents', async () => {
    const r = await httpGet('/api/agent/ivy');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

// ── Chat Contract ──
test('chat_contract', 'chat', async () => {
    const r = await httpGet('/api/chat/contract');
    return { passed: r.status === 200 && r.body.contract_version && r.body.events, latencyMs: r.latencyMs, detail: `v=${r.body.contract_version}` };
});

// ── SSE Chat Stream (fast-path greetings) ──
test('chat_stream_greeting', 'chat', async () => {
    const r = await ssePost('/api/chat', { input: 'hello' }, 8000);
    const hasComplete = r.events.some(e => e.event === 'task_complete');
    const hasContent = r.events.some(e => e.content && e.content.length > 2);
    return { passed: hasComplete && hasContent, latencyMs: r.latencyMs, detail: `events=${r.events.length}` };
});

test('chat_stream_thanks', 'chat', async () => {
    const r = await ssePost('/api/chat', { input: 'thanks' }, 8000);
    const hasComplete = r.events.some(e => e.event === 'task_complete');
    return { passed: hasComplete, latencyMs: r.latencyMs, detail: `events=${r.events.length}` };
});

test('chat_stream_memory', 'chat', async () => {
    const r = await ssePost('/api/chat', { input: 'what do you know about me' }, 8000);
    const hasComplete = r.events.some(e => e.event === 'task_complete');
    return { passed: hasComplete, latencyMs: r.latencyMs, detail: `events=${r.events.length}` };
});

// ── Agent POST (non-stream) ──
test('agent_post_greeting', 'agent_post', async () => {
    const r = await httpPost('/api/agent', { input: 'good morning' });
    return { passed: r.status === 200 && r.body.success === true, latencyMs: r.latencyMs, detail: `agent=${r.body.route?.agent}` };
});

// ── Ollama / Models ──
test('ollama_status', 'models', async () => {
    const r = await httpGet('/api/ollama/status');
    return { passed: r.status === 200, latencyMs: r.latencyMs, detail: `ollama=${r.body.ollamaAvailable ?? r.body.running}` };
});

test('ollama_profile', 'models', async () => {
    const r = await httpGet('/api/ollama/profile');
    return { passed: r.status === 200 && r.body.success, latencyMs: r.latencyMs };
});

test('models_status', 'models', async () => {
    const r = await httpGet('/api/models/status');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('models_profiles', 'models', async () => {
    const r = await httpGet('/api/models/profiles');
    return { passed: r.status === 200 && r.body.success, latencyMs: r.latencyMs };
});

// ── Memory ──
test('memory_get', 'memory', async () => {
    const r = await httpGet('/api/memory');
    if (r.status === 404) return { passed: true, latencyMs: r.latencyMs, detail: 'no dedicated endpoint' };
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

// ── Backups ──
test('backups_list', 'backups', async () => {
    const r = await httpGet('/api/backups');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

test('backups_stats', 'backups', async () => {
    const r = await httpGet('/api/backups/stats');
    return { passed: r.status === 200, latencyMs: r.latencyMs };
});

// ── Error handling ──
test('error_no_input', 'errors', async () => {
    const r = await httpPost('/api/agent', {});
    return { passed: r.status === 400 || r.status === 422, latencyMs: r.latencyMs, detail: `status=${r.status}` };
});

test('error_bad_brain_route', 'errors', async () => {
    const r = await httpPost('/api/brain/route', {});
    return { passed: r.status >= 400, latencyMs: r.latencyMs, detail: `status=${r.status}` };
});

// ─────────────── Runner ───────────────

async function run() {
    console.log('\n╔══════════════════════════════════════════════╗');
    console.log('║   SUNDAY — E2E Test Suite (Live Server)       ║');
    console.log('╚══════════════════════════════════════════════╝\n');

    // Check server reachable
    try {
        await httpGet('/health');
    } catch {
        console.error('❌ Server not reachable at localhost:3001. Is it running?');
        process.exit(1);
    }

    const results = [];
    for (const t of tests) {
        process.stdout.write(`  ⏳ ${t.id}...`);
        const start = Date.now();
        try {
            const result = await t.fn();
            result.id = t.id;
            result.category = t.category;
            results.push(result);
            const icon = result.passed ? '✅' : '❌';
            process.stdout.write(`\r  ${icon} ${t.id} (${result.latencyMs}ms) ${result.detail || ''}\n`);
        } catch (err) {
            results.push({ id: t.id, category: t.category, passed: false, error: err.message, latencyMs: Date.now() - start });
            process.stdout.write(`\r  ❌ ${t.id} — ${err.message}\n`);
        }
    }

    // Summary
    const passed = results.filter(r => r.passed).length;
    const failed = results.filter(r => !r.passed).length;
    const total = results.length;
    const avgLatency = (results.reduce((s, r) => s + (r.latencyMs || 0), 0) / total).toFixed(1);
    const grade = failed === 0 ? 'A+' : failed <= 2 ? 'A' : failed <= 4 ? 'B' : 'C';

    const categories = {};
    results.forEach(r => {
        if (!categories[r.category]) categories[r.category] = { passed: 0, failed: 0, total: 0 };
        categories[r.category].total++;
        if (r.passed) categories[r.category].passed++; else categories[r.category].failed++;
    });

    const report = {
        timestamp: new Date().toISOString(), grade, total, passed, failed,
        successRate: `${((passed / total) * 100).toFixed(1)}%`,
        avgLatencyMs: parseFloat(avgLatency),
        categories, results
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'e2e_report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'e2e_report.md'), buildMarkdown(report));

    console.log('\n┌──────────────────────────────────────────────┐');
    console.log(`│  E2E Grade: ${grade}   Pass: ${passed}/${total} (${report.successRate})`.padEnd(47) + '│');
    console.log(`│  Avg Latency: ${avgLatency} ms`.padEnd(47) + '│');
    console.log('└──────────────────────────────────────────────┘');
    for (const [cat, s] of Object.entries(categories)) {
        console.log(`  ${s.failed === 0 ? '✅' : '⚠️'} ${cat}: ${s.passed}/${s.total}`);
    }
    console.log(`\n✅ Reports → ${REPORT_DIR}/e2e_report.{json,md}\n`);
}

function buildMarkdown(report) {
    const lines = [
        `# SUNDAY E2E Test Report`, '',
        `> Generated: ${report.timestamp}`, '',
        `## Grade: ${report.grade}`, '',
        `| Metric | Value |`, `| --- | --- |`,
        `| Total | ${report.total} |`, `| Passed | ${report.passed} |`,
        `| Failed | ${report.failed} |`, `| Success Rate | ${report.successRate} |`,
        `| Avg Latency | ${report.avgLatencyMs} ms |`, '',
        `## Category Breakdown`, '',
        `| Category | Passed | Failed | Total |`, `| --- | --- | --- | --- |`,
    ];
    for (const [cat, s] of Object.entries(report.categories)) {
        lines.push(`| ${cat} | ${s.passed} | ${s.failed} | ${s.total} |`);
    }
    lines.push('', `## All Results`, '',
        `| Test | Category | Result | Latency | Detail |`, `| --- | --- | --- | --- | --- |`);
    report.results.forEach(r => {
        lines.push(`| ${r.id} | ${r.category} | ${r.passed ? '✅' : '❌'} | ${r.latencyMs}ms | ${r.detail || r.error || ''} |`);
    });
    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('E2E runner failed:', err); process.exit(1); });
}
module.exports = { run };
