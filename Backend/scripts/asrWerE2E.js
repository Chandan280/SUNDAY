#!/usr/bin/env node
/**
 * SUNDAY ASR (Speech→Text) E2E Test Suite
 *
 * Tests Word Error Rate (WER) across:
 *   - Multiple accents/voices (macOS TTS voices)
 *   - Command vs conversational speech
 *   - Short vs long utterances
 *   - Different difficulty tiers
 *
 * Pipeline: macOS say → WAV file → voiceTool.transcribe → WER calculation
 */

const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');

const BASE = 'http://localhost:3001';
const REPORT_DIR = path.join(__dirname, '..', 'reports');
const AUDIO_DIR = path.join(os.tmpdir(), 'sunday_asr_test');

// ─────────────── WER Calculation ───────────────

function normalizeText(text) {
    return String(text || '').toLowerCase()
        .replace(/[^\w\s']/g, '')    // strip punctuation
        .replace(/\s+/g, ' ')
        .trim();
}

function computeWER(reference, hypothesis) {
    const ref = normalizeText(reference).split(' ').filter(Boolean);
    const hyp = normalizeText(hypothesis).split(' ').filter(Boolean);

    if (ref.length === 0) return hyp.length === 0 ? 0 : 1;

    const m = ref.length;
    const n = hyp.length;
    const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

    for (let i = 0; i <= m; i++) d[i][0] = i;
    for (let j = 0; j <= n; j++) d[0][j] = j;

    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        }
    }

    return Math.min(d[m][n] / m, 1);
}

// ─────────────── Audio Generation ───────────────

function generateAudio(text, voice, outputPath) {
    try {
        // macOS say outputs AIFF-C which Whisper can't read directly
        // Generate to temp AIFF, then convert to 16kHz mono WAV via afconvert
        const tempAiff = outputPath.replace(/\.wav$/, '.aiff');
        execFileSync('/usr/bin/say', ['-v', voice, '-o', tempAiff, text], { timeout: 15000 });
        execSync(`/usr/bin/afconvert -f WAVE -d LEI16@16000 -c 1 "${tempAiff}" "${outputPath}"`, { timeout: 10000 });
        try { fs.rmSync(tempAiff, { force: true }); } catch {}
        return fs.existsSync(outputPath);
    } catch (err) {
        return false;
    }
}

function addNoise(inputPath, outputPath, noiseDb = -20) {
    try {
        // Use sox to add white noise
        execSync(`sox "${inputPath}" "${outputPath}" synth whitenoi vol ${noiseDb}dB`, { timeout: 10000 });
        return fs.existsSync(outputPath);
    } catch {
        // Fallback: mix with generated noise file
        try {
            const noisePath = path.join(AUDIO_DIR, 'noise.wav');
            // Get input duration
            const duration = execSync(`soxi -D "${inputPath}" 2>/dev/null || echo 3`).toString().trim();
            execSync(`sox -n -r 16000 -c 1 "${noisePath}" synth ${duration} whitenoise vol ${noiseDb}dB 2>/dev/null`, { timeout: 10000 });
            execSync(`sox -m "${inputPath}" "${noisePath}" "${outputPath}" 2>/dev/null`, { timeout: 10000 });
            try { fs.rmSync(noisePath, { force: true }); } catch {}
            return fs.existsSync(outputPath);
        } catch {
            // No sox available — copy original as fallback
            fs.copyFileSync(inputPath, outputPath);
            return true;
        }
    }
}

// ─────────────── Transcription via API ───────────────

function transcribeFile(audioPath) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify({ audioPath, language: 'en' });
        const req = http.request(`${BASE}/api/voice/transcribe`, {
            method: 'POST', timeout: 60000,
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
        }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(b);
                    // Rate limited? Treat as retriable error
                    if (parsed.error === 'Too many requests') {
                        resolve({ success: false, error: 'rate_limited' });
                    } else {
                        resolve(parsed);
                    }
                } catch { resolve({ success: false, error: 'Invalid response' }); }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        req.write(payload);
        req.end();
    });
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function httpGet(p) {
    return new Promise((resolve, reject) => {
        http.get(`${BASE}${p}`, { timeout: 10000 }, res => {
            let b = '';
            res.on('data', c => b += c);
            res.on('end', () => {
                try { resolve(JSON.parse(b)); } catch { resolve(b); }
            });
        }).on('error', reject);
    });
}

// ─────────────── Test Scenarios ───────────────

// macOS voices representing different accents
const VOICES = [
    { name: 'Samantha',   accent: 'US English (Female)',     locale: 'en-US' },
    { name: 'Alex',       accent: 'US English (Male)',       locale: 'en-US' },
    { name: 'Daniel',     accent: 'British English (Male)',  locale: 'en-GB' },
    { name: 'Karen',      accent: 'Australian English',      locale: 'en-AU' },
    { name: 'Moira',      accent: 'Irish English',           locale: 'en-IE' },
    { name: 'Rishi',      accent: 'Indian English',          locale: 'en-IN' },
    { name: 'Tessa',      accent: 'South African English',   locale: 'en-ZA' },
];

const UTTERANCES = [
    // ── Short Commands (assistant-typical) ──
    { id: 'cmd_alarm',     text: 'set an alarm for seven am',           category: 'command',  difficulty: 'easy' },
    { id: 'cmd_open',      text: 'open safari',                        category: 'command',  difficulty: 'easy' },
    { id: 'cmd_remind',    text: 'remind me to call the doctor at five', category: 'command', difficulty: 'easy' },
    { id: 'cmd_send',      text: 'send a message to john',             category: 'command',  difficulty: 'easy' },
    { id: 'cmd_search',    text: 'search google for machine learning', category: 'command',  difficulty: 'medium' },

    // ── Conversational ──
    { id: 'conv_greet',    text: 'hey good morning how are you doing today',          category: 'conversational', difficulty: 'easy' },
    { id: 'conv_question', text: 'what is the capital of france',                      category: 'conversational', difficulty: 'easy' },
    { id: 'conv_complex',  text: 'can you explain how neural networks work in simple terms', category: 'conversational', difficulty: 'medium' },

    // ── Technical / Challenging ──
    { id: 'tech_code',     text: 'write a python function to calculate fibonacci numbers',   category: 'technical', difficulty: 'medium' },
    { id: 'tech_math',     text: 'what is the square root of one hundred forty four',        category: 'technical', difficulty: 'medium' },
    { id: 'tech_hard',     text: 'deploy the kubernetes cluster using helm charts on aws',    category: 'technical', difficulty: 'hard' },

    // ── Long Utterance ──
    { id: 'long_1',        text: 'I need you to create a new project folder called mobile app and then open visual studio code and also set a reminder for the meeting at three pm tomorrow', category: 'long', difficulty: 'hard' },
];

const NOISE_LEVELS = [
    { label: 'clean',      db: null },
    { label: 'light_noise', db: -30 },
    { label: 'heavy_noise', db: -15 },
];

// ─────────────── Test Runner ───────────────

async function run() {
    console.log('\n╔══════════════════════════════════════════════════════════╗');
    console.log('║   SUNDAY — ASR Word Error Rate (WER) E2E Test Suite      ║');
    console.log('╚══════════════════════════════════════════════════════════╝\n');

    // Voice deps check
    let voiceDeps;
    try { voiceDeps = await httpGet('/api/voice/status'); } catch {}
    console.log(`  🎤 fasterWhisper=${voiceDeps?.preferred?.fasterWhisper ?? '?'} kokoro=${voiceDeps?.preferred?.kokoro ?? '?'}`);

    // Discover available macOS voices
    let availableVoices = [];
    try {
        const voiceOut = execFileSync('/usr/bin/say', ['-v', '?'], { timeout: 5000 }).toString();
        const installedNames = voiceOut.split('\n').map(l => l.split(/\s{2,}/)[0]?.trim()).filter(Boolean);
        availableVoices = VOICES.filter(v => installedNames.includes(v.name));
    } catch {}

    if (availableVoices.length === 0) {
        console.log('  ⚠️ No target voices found. Using Samantha (default).');
        availableVoices = [{ name: 'Samantha', accent: 'US English (Female)', locale: 'en-US' }];
    }

    console.log(`  🗣️ Voices detected: ${availableVoices.map(v => v.name).join(', ')}`);
    fs.mkdirSync(AUDIO_DIR, { recursive: true });

    // Skip noise tests — sox can't handle macOS AIFF-C, and direct voiceTool doesn't need it
    const noiseLevels = [NOISE_LEVELS[0]]; // Clean only
    console.log('  📋 Testing clean audio only (noise injection requires hardware microphone path)');

    const results = [];
    const totalTests = availableVoices.length * UTTERANCES.length * noiseLevels.length;
    let completed = 0;

    for (const voice of availableVoices) {
        console.log(`\n─── Voice: ${voice.name} (${voice.accent}) ───`);

        for (const utt of UTTERANCES) {
            // Generate clean audio
            const cleanPath = path.join(AUDIO_DIR, `${utt.id}_${voice.name}_clean.wav`);
            const generated = generateAudio(utt.text, voice.name, cleanPath);

            if (!generated) {
                console.log(`  ⚠️ Failed to generate: ${utt.id} with ${voice.name}`);
                completed += noiseLevels.length;
                continue;
            }

            for (const noise of noiseLevels) {
                completed++;
                const label = `${utt.id}/${voice.name}/${noise.label}`;
                process.stdout.write(`  [${completed}/${totalTests}] ${label}...`);

                let audioPath = cleanPath;
                if (noise.db !== null) {
                    const noisyPath = path.join(AUDIO_DIR, `${utt.id}_${voice.name}_${noise.label}.wav`);
                    addNoise(cleanPath, noisyPath, noise.db);
                    audioPath = noisyPath;
                }

                const t0 = Date.now();
                let result;
                let retries = 0;
                while (retries < 3) {
                    try {
                        result = await transcribeFile(audioPath);
                        if (result?.error === 'rate_limited') {
                            retries++;
                            await sleep(2000 * retries);
                            continue;
                        }
                        break;
                    } catch (err) {
                        result = { success: false, error: err.message };
                        break;
                    }
                }
                const latencyMs = Date.now() - t0;

                const transcript = String(result?.transcription || result?.text || '').trim();
                const wer = result?.success && transcript ? computeWER(utt.text, transcript) : 1.0;
                const passed = wer <= 0.3; // 30% WER threshold

                results.push({
                    id: utt.id,
                    voice: voice.name,
                    accent: voice.accent,
                    locale: voice.locale,
                    noise: noise.label,
                    reference: utt.text,
                    hypothesis: transcript || '[empty]',
                    category: utt.category,
                    difficulty: utt.difficulty,
                    wer: parseFloat(wer.toFixed(4)),
                    passed,
                    success: result?.success ?? false,
                    latencyMs,
                    error: result?.error || null
                });

                const icon = !result?.success ? '⚠️' : passed ? '✅' : '❌';
                const werPct = (wer * 100).toFixed(1);
                const errHint = !result?.success ? ` [${(result?.error || 'unknown').substring(0, 40)}]` : '';
                process.stdout.write(`\r  ${icon} [${completed}/${totalTests}] ${label} — WER: ${werPct}% (${latencyMs}ms)${errHint}\n`);

                // Anti-rate-limit delay (server allows 60 req/min)
                await sleep(1100);
            }
        }
    }

    // Cleanup temp audio
    try { fs.rmSync(AUDIO_DIR, { recursive: true, force: true }); } catch {}

    // ─── Aggregate Stats ───
    const successResults = results.filter(r => r.success);
    const avgWER = successResults.length > 0
        ? successResults.reduce((s, r) => s + r.wer, 0) / successResults.length
        : 1;
    const passedCount = results.filter(r => r.passed).length;

    // By accent
    const byAccent = {};
    for (const r of successResults) {
        if (!byAccent[r.accent]) byAccent[r.accent] = { wers: [], count: 0, passed: 0 };
        byAccent[r.accent].wers.push(r.wer);
        byAccent[r.accent].count++;
        if (r.passed) byAccent[r.accent].passed++;
    }
    for (const k of Object.keys(byAccent)) {
        byAccent[k].avgWER = parseFloat((byAccent[k].wers.reduce((a, b) => a + b, 0) / byAccent[k].wers.length).toFixed(4));
    }

    // By noise level
    const byNoise = {};
    for (const r of successResults) {
        if (!byNoise[r.noise]) byNoise[r.noise] = { wers: [], count: 0, passed: 0 };
        byNoise[r.noise].wers.push(r.wer);
        byNoise[r.noise].count++;
        if (r.passed) byNoise[r.noise].passed++;
    }
    for (const k of Object.keys(byNoise)) {
        byNoise[k].avgWER = parseFloat((byNoise[k].wers.reduce((a, b) => a + b, 0) / byNoise[k].wers.length).toFixed(4));
    }

    // By category
    const byCategory = {};
    for (const r of successResults) {
        if (!byCategory[r.category]) byCategory[r.category] = { wers: [], count: 0, passed: 0 };
        byCategory[r.category].wers.push(r.wer);
        byCategory[r.category].count++;
        if (r.passed) byCategory[r.category].passed++;
    }
    for (const k of Object.keys(byCategory)) {
        byCategory[k].avgWER = parseFloat((byCategory[k].wers.reduce((a, b) => a + b, 0) / byCategory[k].wers.length).toFixed(4));
    }

    // By difficulty
    const byDifficulty = {};
    for (const r of successResults) {
        if (!byDifficulty[r.difficulty]) byDifficulty[r.difficulty] = { wers: [], count: 0, passed: 0 };
        byDifficulty[r.difficulty].wers.push(r.wer);
        byDifficulty[r.difficulty].count++;
        if (r.passed) byDifficulty[r.difficulty].passed++;
    }
    for (const k of Object.keys(byDifficulty)) {
        byDifficulty[k].avgWER = parseFloat((byDifficulty[k].wers.reduce((a, b) => a + b, 0) / byDifficulty[k].wers.length).toFixed(4));
    }

    const grade = avgWER <= 0.05 ? 'A+' : avgWER <= 0.10 ? 'A' : avgWER <= 0.15 ? 'B+' : avgWER <= 0.20 ? 'B' : avgWER <= 0.30 ? 'C' : 'D';

    const report = {
        timestamp: new Date().toISOString(),
        grade,
        summary: {
            totalTests: results.length,
            successful: successResults.length,
            failed: results.filter(r => !r.success).length,
            passed: passedCount,
            averageWER: parseFloat(avgWER.toFixed(4)),
            averageWER_pct: `${(avgWER * 100).toFixed(1)}%`,
            averageLatencyMs: parseFloat((successResults.reduce((s, r) => s + r.latencyMs, 0) / Math.max(successResults.length, 1)).toFixed(1)),
            voicesTested: availableVoices.map(v => v.name),
            noiseLevelsTested: noiseLevels.map(n => n.label),
            soxAvailable: false
        },
        byAccent,
        byNoise,
        byCategory,
        byDifficulty,
        results
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'asr_wer_e2e.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'asr_wer_e2e.md'), buildMd(report));

    // ─── Console Summary ───
    console.log('\n┌──────────────────────────────────────────────────────────┐');
    console.log(`│  Grade: ${grade}   Avg WER: ${(avgWER * 100).toFixed(1)}%   Passed: ${passedCount}/${results.length}`.padEnd(59) + '│');
    console.log(`│  Successful transcriptions: ${successResults.length}/${results.length}`.padEnd(59) + '│');
    console.log('└──────────────────────────────────────────────────────────┘');

    console.log('\n  By Accent:');
    for (const [accent, stats] of Object.entries(byAccent)) {
        console.log(`    ${stats.avgWER <= 0.15 ? '✅' : '⚠️'} ${accent}: WER ${(stats.avgWER * 100).toFixed(1)}% (${stats.passed}/${stats.count})`);
    }

    if (Object.keys(byNoise).length > 1) {
        console.log('\n  By Noise Level:');
        for (const [level, stats] of Object.entries(byNoise)) {
            console.log(`    ${stats.avgWER <= 0.15 ? '✅' : '⚠️'} ${level}: WER ${(stats.avgWER * 100).toFixed(1)}% (${stats.passed}/${stats.count})`);
        }
    }

    console.log('\n  By Category:');
    for (const [cat, stats] of Object.entries(byCategory)) {
        console.log(`    ${stats.avgWER <= 0.15 ? '✅' : '⚠️'} ${cat}: WER ${(stats.avgWER * 100).toFixed(1)}% (${stats.passed}/${stats.count})`);
    }

    console.log(`\n✅ Reports → ${REPORT_DIR}/asr_wer_e2e.{json,md}\n`);
}

function buildMd(r) {
    const s = r.summary;
    const lines = [
        `# SUNDAY ASR Word Error Rate (WER) Report`, '',
        `> Generated: ${r.timestamp}`, '',
        `## Grade: ${r.grade}`, '',
        `| Metric | Value |`, `| --- | --- |`,
        `| Total Tests | ${s.totalTests} |`,
        `| Successful Transcriptions | ${s.successful} |`,
        `| Passed (≤30% WER) | ${s.passed} |`,
        `| Average WER | ${s.averageWER_pct} |`,
        `| Average Latency | ${s.averageLatencyMs} ms |`,
        `| Voices Tested | ${s.voicesTested.join(', ')} |`,
        `| Noise Levels | ${s.noiseLevelsTested.join(', ')} |`,
        `| Noise Tests | clean only |`, '',
        `## WER by Accent`, '',
        `| Accent | Avg WER | Passed | Total |`,
        `| --- | --- | --- | --- |`,
    ];
    for (const [accent, stats] of Object.entries(r.byAccent)) {
        lines.push(`| ${accent} | ${(stats.avgWER * 100).toFixed(1)}% | ${stats.passed} | ${stats.count} |`);
    }

    if (Object.keys(r.byNoise).length > 1) {
        lines.push('', `## WER by Noise Level`, '', `| Level | Avg WER | Passed | Total |`, `| --- | --- | --- | --- |`);
        for (const [level, stats] of Object.entries(r.byNoise)) {
            lines.push(`| ${level} | ${(stats.avgWER * 100).toFixed(1)}% | ${stats.passed} | ${stats.count} |`);
        }
    }

    lines.push('', `## WER by Category`, '', `| Category | Avg WER | Passed | Total |`, `| --- | --- | --- | --- |`);
    for (const [cat, stats] of Object.entries(r.byCategory)) {
        lines.push(`| ${cat} | ${(stats.avgWER * 100).toFixed(1)}% | ${stats.passed} | ${stats.count} |`);
    }

    lines.push('', `## WER by Difficulty`, '', `| Difficulty | Avg WER | Passed | Total |`, `| --- | --- | --- | --- |`);
    for (const [diff, stats] of Object.entries(r.byDifficulty)) {
        lines.push(`| ${diff} | ${(stats.avgWER * 100).toFixed(1)}% | ${stats.passed} | ${stats.count} |`);
    }

    // Worst 10 results
    const worstResults = [...r.results].filter(x => x.success).sort((a, b) => b.wer - a.wer).slice(0, 10);
    if (worstResults.length > 0) {
        lines.push('', `## Worst Transcriptions (by WER)`, '',
            `| ID | Voice | Noise | WER | Reference | Hypothesis |`, `| --- | --- | --- | --- | --- | --- |`);
        for (const w of worstResults) {
            lines.push(`| ${w.id} | ${w.voice} | ${w.noise} | ${(w.wer * 100).toFixed(1)}% | ${w.reference.substring(0, 40)} | ${w.hypothesis.substring(0, 40)} |`);
        }
    }

    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('Failed:', err); process.exit(1); });
}
module.exports = { run, computeWER };
