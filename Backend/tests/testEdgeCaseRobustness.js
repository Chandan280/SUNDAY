/**
 * Edge Case / Robustness Test Suite for SUNDAY NLU
 *
 * Categories:
 *   1. Noise       – garbled ASR artifacts, random characters, keyboard smash
 *   2. Half sentences – incomplete / truncated user inputs
 *   3. Slang       – informal, Gen-Z, Indian-English casual phrasing
 *   4. Silence     – empty, whitespace-only, punctuation-only inputs
 *   5. Mixed adversarial – combining multiple categories
 *
 * Every test asserts that the system does NOT crash, returns a valid type,
 * and where intent is predictable, classifies correctly.
 */

const assert = require('assert');
const brainRouter = require('../core/brainRouter');
const agentRouter = require('../core/router');

// ─── Helpers ────────────────────────────────────────────────────────
const VALID_BRAIN_TYPES = new Set([
    'general', 'coding', 'math', 'file', 'macControl', 'webSearch',
    'screen', 'browser', 'voice', 'messaging', 'website', 'presentation'
]);

const VALID_AGENT_INTENTS = new Set([
    'chat', 'coding', 'math', 'screen', 'multiStep', 'macControl',
    'memory', 'communication'
]);

const VALID_LANGUAGES = new Set(['english', 'hindi', 'hinglish']);

function assertValidBrainType(input, type) {
    assert.ok(
        VALID_BRAIN_TYPES.has(type),
        `brainRouter.detectRequestType("${input}") returned invalid type: "${type}"`
    );
}

function assertValidAgentIntent(input, intent) {
    assert.ok(
        VALID_AGENT_INTENTS.has(intent),
        `agentRouter.detectIntent("${input}") returned invalid intent: "${intent}"`
    );
}

let totalTests = 0;
let totalPassed = 0;
let totalFailed = 0;
const failures = [];

function runTest(id, input, { expectedBrainType, expectedIntent, mustNotCrash = true, category }) {
    totalTests++;
    const startedAt = Date.now();
    try {
        // brainRouter must not crash
        const brainType = brainRouter.detectRequestType(input);
        assertValidBrainType(input, brainType);

        if (expectedBrainType) {
            assert.strictEqual(
                brainType, expectedBrainType,
                `[${id}] brainRouter expected "${expectedBrainType}" but got "${brainType}" for: "${input}"`
            );
        }

        // agentRouter must not crash
        const agentIntent = agentRouter.detectIntent(input);
        assertValidAgentIntent(input, agentIntent);

        if (expectedIntent) {
            assert.strictEqual(
                agentIntent, expectedIntent,
                `[${id}] agentRouter expected "${expectedIntent}" but got "${agentIntent}" for: "${input}"`
            );
        }

        // Language detection must not crash
        const lang = brainRouter.detectLanguage(input);
        assert.ok(VALID_LANGUAGES.has(lang), `Invalid language "${lang}" for "${input}"`);

        // Response mode must not crash
        const mode = brainRouter.detectResponseMode(input);
        assert.ok(typeof mode === 'string' && mode.length > 0, `Invalid response mode for "${input}"`);

        totalPassed++;
        return { id, category, input, passed: true, latencyMs: Date.now() - startedAt };
    } catch (err) {
        totalFailed++;
        const result = { id, category, input, passed: false, error: err.message, latencyMs: Date.now() - startedAt };
        failures.push(result);
        return result;
    }
}

// ─── 1. SILENCE TESTS ──────────────────────────────────────────────
const silenceResults = [];

console.log('\n═══════════════════════════════════════════════');
console.log('  1/5  SILENCE TESTS');
console.log('═══════════════════════════════════════════════\n');

const silenceInputs = [
    { id: 'silence_01', input: '',                  label: 'empty string' },
    { id: 'silence_02', input: '   ',               label: 'spaces only' },
    { id: 'silence_03', input: '\t\t',              label: 'tabs only' },
    { id: 'silence_04', input: '\n\n',              label: 'newlines only' },
    { id: 'silence_05', input: ' \t \n ',           label: 'mixed whitespace' },
    { id: 'silence_06', input: '.',                  label: 'single period' },
    { id: 'silence_07', input: '...',                label: 'ellipsis' },
    { id: 'silence_08', input: '???',                label: 'question marks only' },
    { id: 'silence_09', input: '!',                  label: 'exclamation only' },
    { id: 'silence_10', input: '   ...   ',          label: 'padded ellipsis' },
    { id: 'silence_11', input: null,                 label: 'null input' },
    { id: 'silence_12', input: undefined,            label: 'undefined input' },
    { id: 'silence_13', input: 0,                    label: 'numeric zero' },
    { id: 'silence_14', input: false,                label: 'boolean false' },
];

for (const { id, input, label } of silenceInputs) {
    const r = runTest(id, input, { mustNotCrash: true, category: 'silence' });
    silenceResults.push(r);
    console.log(`  ${r.passed ? '✅' : '❌'} ${id}: ${label} → ${r.passed ? 'OK' : r.error}`);
}

// ─── 2. NOISE TESTS ────────────────────────────────────────────────
const noiseResults = [];

console.log('\n═══════════════════════════════════════════════');
console.log('  2/5  NOISE / ASR ARTIFACTS');
console.log('═══════════════════════════════════════════════\n');

const noiseInputs = [
    // Keyboard smash
    { id: 'noise_01', input: 'asdfjkl;',                        label: 'keyboard smash' },
    { id: 'noise_02', input: 'qwerty uiop asdf',               label: 'keyboard rows' },
    { id: 'noise_03', input: 'aaaaaaaaaaaaaa',                  label: 'repeated char' },
    { id: 'noise_04', input: '!@#$%^&*()',                      label: 'special chars' },
    // ASR artifacts (what speech-to-text typically garbles)
    { id: 'noise_05', input: 'um uh like you know the the',    label: 'filler words' },
    { id: 'noise_06', input: '[unintelligible]',                label: 'ASR placeholder' },
    { id: 'noise_07', input: '<<silence>>',                     label: 'ASR silence marker' },
    { id: 'noise_08', input: '<unk> <unk> <unk>',               label: 'ASR unknown tokens' },
    { id: 'noise_09', input: 'open-- wait no-- uh, safari',    label: 'hesitation with dashes',  expectedBrainType: 'macControl' },
    { id: 'noise_10', input: '........open safari........',    label: 'dots surrounding cmd',   expectedBrainType: 'macControl' },
    // Background noise transcription
    { id: 'noise_11', input: '[music playing]',                 label: 'music marker' },
    { id: 'noise_12', input: '(background chatter)',            label: 'chatter marker' },
    { id: 'noise_13', input: 'hmm hmm hmm',                    label: 'humming' },
    { id: 'noise_14', input: 'beep boop beep',                  label: 'sound effects' },
    // Very long garbage
    { id: 'noise_15', input: 'a'.repeat(500),                   label: '500 char noise' },
    { id: 'noise_16', input: 'the ' + 'quick brown fox '.repeat(50), label: 'repeated phrase flood' },
    // Unicode noise
    { id: 'noise_17', input: '🔥🔥🔥',                         label: 'emoji only' },
    { id: 'noise_18', input: '€£¥₹₿',                          label: 'currency symbols' },
    { id: 'noise_19', input: '⌘⌥⇧⌃',                           label: 'mac modifier keys' },
    { id: 'noise_20', input: 'opeñ safari plëase',             label: 'accented chars',         expectedBrainType: 'macControl' },
];

for (const { id, input, label, expectedBrainType, expectedIntent } of noiseInputs) {
    const r = runTest(id, input, { expectedBrainType, expectedIntent, category: 'noise' });
    noiseResults.push(r);
    console.log(`  ${r.passed ? '✅' : '❌'} ${id}: ${label} → ${r.passed ? 'OK' : r.error}`);
}

// ─── 3. HALF SENTENCE TESTS ────────────────────────────────────────
const halfSentenceResults = [];

console.log('\n═══════════════════════════════════════════════');
console.log('  3/5  HALF SENTENCES / TRUNCATED INPUT');
console.log('═══════════════════════════════════════════════\n');

const halfSentenceInputs = [
    // Truncated commands (voice cut off mid-word)
    { id: 'half_01', input: 'open',                       label: 'bare "open"',           expectedBrainType: 'macControl' },
    { id: 'half_02', input: 'close',                      label: 'bare "close"' },
    { id: 'half_03', input: 'search',                     label: 'bare "search"',         expectedBrainType: 'webSearch' },
    { id: 'half_04', input: 'send a',                     label: 'truncated send' },
    { id: 'half_05', input: 'write a function',           label: 'incomplete code req',   expectedBrainType: 'coding' },
    { id: 'half_06', input: 'create',                     label: 'bare "create"' },
    { id: 'half_07', input: 'remind me',                  label: 'truncated reminder',    expectedBrainType: 'messaging' },
    { id: 'half_08', input: 'calculate',                  label: 'bare "calculate"',      expectedBrainType: 'math' },
    { id: 'half_09', input: 'open saf',                   label: 'mid-word cutoff' },
    { id: 'half_10', input: 'write code for',             label: 'trailing preposition',  expectedBrainType: 'coding' },
    // Sentence fragments
    { id: 'half_11', input: 'the weather',                label: 'no verb' },
    { id: 'half_12', input: 'in python',                  label: 'language without task' },
    { id: 'half_13', input: 'to my boss',                 label: 'object without verb' },
    { id: 'half_14', input: 'a presentation on',          label: 'truncated pres req' },
    { id: 'half_15', input: 'youtube',                    label: 'bare site name' },
    // Double word cutoff (ASR stutter)
    { id: 'half_16', input: 'open open safari',           label: 'repeated verb',         expectedBrainType: 'macControl' },
    { id: 'half_17', input: 'write write code',           label: 'double write',          expectedBrainType: 'coding' },
    { id: 'half_18', input: 'send send message',          label: 'double send',           expectedBrainType: 'messaging' },
    // Trailing punctuation fragments
    { id: 'half_19', input: 'open safari.',               label: 'trailing period',       expectedBrainType: 'macControl' },
    { id: 'half_20', input: 'close chrome?',              label: 'trailing question',     expectedBrainType: 'macControl' },
];

for (const { id, input, label, expectedBrainType, expectedIntent } of halfSentenceInputs) {
    const r = runTest(id, input, { expectedBrainType, expectedIntent, category: 'half_sentence' });
    halfSentenceResults.push(r);
    console.log(`  ${r.passed ? '✅' : '❌'} ${id}: ${label} → ${r.passed ? 'OK' : r.error}`);
}

// ─── 4. SLANG TESTS ────────────────────────────────────────────────
const slangResults = [];

console.log('\n═══════════════════════════════════════════════');
console.log('  4/5  SLANG / INFORMAL SPEECH');
console.log('═══════════════════════════════════════════════\n');

const slangInputs = [
    // Gen-Z / casual English
    { id: 'slang_01', input: 'yo open chrome',                         label: 'yo + command',          expectedBrainType: 'macControl' },
    { id: 'slang_02', input: 'bruh fix this code',                     label: 'bruh + code',           expectedBrainType: 'coding' },
    { id: 'slang_03', input: 'dude send a text to mom',                label: 'dude + message',        expectedBrainType: 'messaging' },
    { id: 'slang_04', input: 'can u open safari rn',                   label: 'u + rn',                expectedBrainType: 'macControl' },
    { id: 'slang_05', input: 'pls write some code',                    label: 'pls abbreviation',      expectedBrainType: 'coding' },
    { id: 'slang_06', input: 'nah forget it',                          label: 'nah dismissal' },
    { id: 'slang_07', input: 'lol thx',                                label: 'lol thx' },
    { id: 'slang_08', input: 'aight bet',                              label: 'aight bet' },
    { id: 'slang_09', input: 'lowkey need u to calculate 5+3',         label: 'lowkey + math',         expectedBrainType: 'math' },
    { id: 'slang_10', input: 'fr fr remind me to study',               label: 'fr fr + reminder',      expectedBrainType: 'messaging' },
    // Indian English slang / Hinglish
    { id: 'slang_11', input: 'bhai open safari karo',                  label: 'bhai + karo',           expectedBrainType: 'macControl' },
    { id: 'slang_12', input: 'yaar code likh do python mein',          label: 'yaar + likh do',        expectedBrainType: 'coding' },
    { id: 'slang_13', input: 'ek message bhej do',                     label: 'bhej do' },
    { id: 'slang_14', input: 'kuch toh search karo google pe',         label: 'search karo' },
    { id: 'slang_15', input: 'chal presentation bana',                 label: 'chal + bana' },
    // Casual voice phrasing
    { id: 'slang_16', input: 'hey sunday can you like open finder or something', label: 'filler-heavy',  expectedBrainType: 'macControl' },
    { id: 'slang_17', input: 'just google it',                         label: 'just google it',        expectedBrainType: 'webSearch' },
    { id: 'slang_18', input: 'gimme a sec lemme think',                label: 'gimme lemme' },
    { id: 'slang_19', input: 'whatcha doin',                            label: 'whatcha doin' },
    { id: 'slang_20', input: 'wanna build a website',                  label: 'wanna + website' },
    // Abbreviations common in text/voice
    { id: 'slang_21', input: 'calc 20% of 500',                        label: 'calc abbreviation',     expectedBrainType: 'math' },
    { id: 'slang_22', input: 'msg john on whatsapp',                   label: 'msg abbreviation' },
    { id: 'slang_23', input: 'w/e just do it',                         label: 'w/e abbreviation' },
    { id: 'slang_24', input: 'k thx bye',                              label: 'k thx bye' },
    { id: 'slang_25', input: 'tbh i need help with sql',               label: 'tbh + sql',             expectedBrainType: 'coding' },
];

for (const { id, input, label, expectedBrainType, expectedIntent } of slangInputs) {
    const r = runTest(id, input, { expectedBrainType, expectedIntent, category: 'slang' });
    slangResults.push(r);
    console.log(`  ${r.passed ? '✅' : '❌'} ${id}: ${label} → ${r.passed ? 'OK' : r.error}`);
}

// ─── 5. MIXED ADVERSARIAL TESTS ────────────────────────────────────
const mixedResults = [];

console.log('\n═══════════════════════════════════════════════');
console.log('  5/5  MIXED ADVERSARIAL');
console.log('═══════════════════════════════════════════════\n');

const mixedInputs = [
    // Slang + noise
    { id: 'mixed_01', input: 'yo uhh like open-- safari',             label: 'slang+hesitation',     expectedBrainType: 'macControl' },
    { id: 'mixed_02', input: 'bro can u uhm search google for cats',  label: 'slang+filler+search',  expectedBrainType: 'macControl' },
    // Half sentence + noise
    { id: 'mixed_03', input: 'open... um...',                         label: 'truncated+filler' },
    { id: 'mixed_04', input: 'write a--- code for---',                label: 'truncated+dashes',     expectedBrainType: 'coding' },
    // Capitalization chaos
    { id: 'mixed_05', input: 'OPEN SAFARI RIGHT NOW',                 label: 'all caps command',     expectedBrainType: 'macControl' },
    { id: 'mixed_06', input: 'oPeN sAfArI',                           label: 'random caps',          expectedBrainType: 'macControl' },
    { id: 'mixed_07', input: 'WRITE CODE FOR A CALCULATOR',           label: 'caps code request',    expectedBrainType: 'coding' },
    // Multiple typos + slang
    { id: 'mixed_08', input: 'opne chorme pls',                       label: 'typo+slang open',      expectedBrainType: 'macControl' },
    { id: 'mixed_09', input: 'wirte me a pyhton script bro',          label: 'multi-typo+slang',     expectedBrainType: 'coding' },
    { id: 'mixed_10', input: 'sned msg to mom plz',                   label: 'typo+abbrev',          expectedBrainType: 'messaging' },
    // Injection / weird formatting
    { id: 'mixed_11', input: '{"open": "safari"}',                    label: 'JSON injection' },
    { id: 'mixed_12', input: '<script>alert("open safari")</script>',  label: 'XSS attempt' },
    { id: 'mixed_13', input: 'open safari; rm -rf /',                  label: 'shell injection',      expectedBrainType: 'macControl' },
    { id: 'mixed_14', input: 'SELECT * FROM users; open safari',       label: 'SQL injection' },
    { id: 'mixed_15', input: '$(open safari)',                          label: 'command substitution' },
    // Extremely long valid request
    { id: 'mixed_16', input: 'I would really really really appreciate it if you could please kindly open Safari browser on my Mac computer for me right now if it is not too much trouble', label: 'verbose polite request', expectedBrainType: 'macControl' },
    // Contradictory commands
    { id: 'mixed_17', input: 'open safari and also close safari',      label: 'contradictory' },
    { id: 'mixed_18', input: 'dont open safari',                       label: 'negated command' },
    // Number-heavy input
    { id: 'mixed_19', input: '123456789',                              label: 'numbers only' },
    { id: 'mixed_20', input: 'whats 2+2 no wait 3+3 actually 5*5',    label: 'rapid corrections',    expectedBrainType: 'math' },
];

for (const { id, input, label, expectedBrainType, expectedIntent } of mixedInputs) {
    const r = runTest(id, input, { expectedBrainType, expectedIntent, category: 'mixed' });
    mixedResults.push(r);
    console.log(`  ${r.passed ? '✅' : '❌'} ${id}: ${label} → ${r.passed ? 'OK' : r.error}`);
}

// ─── SUMMARY ────────────────────────────────────────────────────────
const allResults = [
    ...silenceResults,
    ...noiseResults,
    ...halfSentenceResults,
    ...slangResults,
    ...mixedResults
];

const categoryStats = {};
for (const r of allResults) {
    if (!categoryStats[r.category]) {
        categoryStats[r.category] = { total: 0, passed: 0, failed: 0 };
    }
    categoryStats[r.category].total++;
    if (r.passed) categoryStats[r.category].passed++;
    else categoryStats[r.category].failed++;
}

const successRate = totalTests > 0 ? ((totalPassed / totalTests) * 100).toFixed(1) : '0.0';
const grade = totalFailed === 0 ? 'A+'
    : (totalFailed <= 2 ? 'A'
    : (totalFailed <= 5 ? 'B'
    : (totalFailed <= 10 ? 'C' : 'F')));

console.log('\n╔═══════════════════════════════════════════════╗');
console.log('║     EDGE CASE / ROBUSTNESS TEST REPORT        ║');
console.log('╚═══════════════════════════════════════════════╝\n');

console.log(`  Grade:        ${grade}`);
console.log(`  Total:        ${totalTests}`);
console.log(`  Passed:       ${totalPassed}`);
console.log(`  Failed:       ${totalFailed}`);
console.log(`  Success Rate: ${successRate}%`);
console.log('');
console.log('  Category Breakdown:');
for (const [cat, stats] of Object.entries(categoryStats)) {
    const catRate = ((stats.passed / stats.total) * 100).toFixed(0);
    console.log(`    ${cat.padEnd(16)} ${stats.passed}/${stats.total} (${catRate}%)`);
}

if (failures.length > 0) {
    console.log('\n  ❌ Failures:');
    for (const f of failures) {
        console.log(`    [${f.id}] "${f.input}" → ${f.error}`);
    }
}

// ─── Save report ────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const reportDir = path.join(__dirname, '..', 'reports');
fs.mkdirSync(reportDir, { recursive: true });

const report = {
    timestamp: new Date().toISOString(),
    grade,
    total: totalTests,
    passed: totalPassed,
    failed: totalFailed,
    successRate: `${successRate}%`,
    categories: categoryStats,
    failures: failures.map(f => ({ id: f.id, category: f.category, input: f.input, error: f.error })),
    results: allResults
};

fs.writeFileSync(
    path.join(reportDir, 'edge_case_robustness.json'),
    JSON.stringify(report, null, 2)
);

fs.writeFileSync(
    path.join(reportDir, 'edge_case_robustness.md'),
    [
        '# SUNDAY Edge Case / Robustness Report',
        '',
        `Generated: ${report.timestamp}`,
        `Grade: **${grade}**`,
        `Passed: ${totalPassed}/${totalTests} (${successRate}%)`,
        '',
        '## Category Breakdown',
        '',
        '| Category | Passed | Total | Rate |',
        '|----------|--------|-------|------|',
        ...Object.entries(categoryStats).map(([cat, s]) =>
            `| ${cat} | ${s.passed} | ${s.total} | ${((s.passed / s.total) * 100).toFixed(0)}% |`
        ),
        '',
        failures.length > 0 ? '## Failures\n' : '',
        ...failures.map(f => `- **${f.id}** (${f.category}): \`${f.input}\` → ${f.error}`),
        ''
    ].join('\n')
);

console.log(`\n  📄 Report saved to reports/edge_case_robustness.json`);
console.log(`  📄 Report saved to reports/edge_case_robustness.md\n`);

// Exit with error code if any failures
if (totalFailed > 0) {
    console.error(`\n⚠️  ${totalFailed} test(s) failed. Review failures above.\n`);
    process.exit(1);
} else {
    console.log(`\n🎉 All ${totalTests} robustness tests passed!\n`);
}
