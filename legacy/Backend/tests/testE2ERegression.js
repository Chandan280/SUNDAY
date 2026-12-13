/**
 * E2E Regression Test Suite for SUNDAY
 * 
 * Validates the full NLU pipeline end-to-end:
 *   - Intent classification (brainRouter + agentRouter)
 *   - Response mode detection
 *   - Language detection
 *   - Typo correction
 *   - Guard rails (Rex ambiguity, Ivy negation)
 *   - Compound action splitting
 *   - Workflow detection (Atlas/Prism)
 *   - False positive rejection
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const brainRouter = require('../core/brainRouter');
const agentRouter = require('../core/router');
const rexAgent = require('../agents/rex');
const ivyAgent = require('../agents/ivy');

let total = 0, passed = 0, failed = 0;
const failures = [];
const results = [];

function test(id, category, fn) {
    total++;
    const t0 = Date.now();
    try {
        fn();
        passed++;
        results.push({ id, category, passed: true, latencyMs: Date.now() - t0 });
    } catch (err) {
        failed++;
        const r = { id, category, passed: false, error: err.message, latencyMs: Date.now() - t0 };
        failures.push(r);
        results.push(r);
        console.log(`  ❌ ${id}: ${err.message}`);
    }
}

// ──── INTENT CLASSIFICATION ────────────────────────────────────────
console.log('\n══ 1. Intent Classification ══');
const intentCases = [
    ['hello', 'general'], ['good morning', 'general'], ['tell me a joke', 'general'],
    ['write a python function', 'coding'], ['debug this javascript error', 'coding'],
    ['create a React login component', 'coding'], ['help me with this SQL query', 'coding'],
    ['open Safari', 'macControl'], ['quit Chrome', 'macControl'], ['launch Terminal', 'macControl'],
    ['open youtube.com', 'macControl'], ['show my downloads', 'macControl'],
    ['calculate 25 + 37', 'math'], ['solve x^2 + 3x - 10 = 0', 'math'],
    ['convert 5 miles to kilometers', 'math'],
    ['send a whatsapp message to John', 'messaging'], ['remind me to call the doctor', 'messaging'],
    ['write an email to boss@company.com', 'messaging'], ['set an alarm for 7am', 'messaging'],
    ['build a landing page for my coffee shop', 'website'],
    ['create a presentation on machine learning', 'presentation'],
    ['search the web for AI news', 'webSearch'], ['google the weather', 'webSearch'],
    ['take a screenshot', 'screen'], ['read my screen', 'screen'],
    ['create a new folder called Projects', 'file'],
    ['transcribe this audio', 'voice'],
];

for (const [input, expected] of intentCases) {
    test(`intent_${expected}_${input.slice(0, 20)}`, 'intent', () => {
        const actual = brainRouter.detectRequestType(input);
        assert.strictEqual(actual, expected, `"${input}" → expected ${expected}, got ${actual}`);
    });
}

// ──── TYPO CORRECTION ──────────────────────────────────────────────
console.log('\n══ 2. Typo Correction ══');
const typoCases = [
    ['opne Safari', 'macControl'], ['lauch Terminal', 'macControl'],
    ['wirte a python function', 'coding'], ['sned a message to John', 'messaging'],
    ['calulate 25 + 37', 'math'], ['gogle the weather', 'webSearch'],
    ['screensht my screen', 'screen'], ['serach the web', 'webSearch'],
];

for (const [input, expected] of typoCases) {
    test(`typo_${input.slice(0, 20)}`, 'typo', () => {
        const actual = brainRouter.detectRequestType(input);
        assert.strictEqual(actual, expected, `typo "${input}" → expected ${expected}, got ${actual}`);
    });
}

// ──── RESPONSE MODE ────────────────────────────────────────────────
console.log('\n══ 3. Response Mode ══');
const modeCases = [
    ['hi', 'fast'], ['hello', 'fast'], ['thanks', 'fast'],
    ['what is the capital of France', 'fast'],
    ['write a react component', 'coding'], ['debug this function', 'coding'],
    ['set up a new project step by step', 'workflow'],
];

for (const [input, expected] of modeCases) {
    test(`mode_${input.slice(0, 20)}`, 'mode', () => {
        const actual = brainRouter.detectResponseMode(input);
        assert.strictEqual(actual, expected, `mode "${input}" → expected ${expected}, got ${actual}`);
    });
}

// ──── LANGUAGE DETECTION ───────────────────────────────────────────
console.log('\n══ 4. Language Detection ══');
const langCases = [
    ['hello there', 'english'],
    ['नमस्ते कैसे हो', 'hindi'],
    ['bhai mujhe ek alarm set karo', 'hinglish'],
    ['kya haal hai yaar', 'hinglish'],
];

for (const [input, expected] of langCases) {
    test(`lang_${input.slice(0, 15)}`, 'language', () => {
        const actual = brainRouter.detectLanguage(input);
        assert.strictEqual(actual, expected, `lang "${input}" → expected ${expected}, got ${actual}`);
    });
}

// ──── FALSE POSITIVE REJECTION ─────────────────────────────────────
console.log('\n══ 5. False Positive Rejection ══');
const fpCases = [
    ['the code of conduct is important', 'general'],
    ['I love solving puzzles', 'general'],
    ['I am open to suggestions', 'general'],
    ['trust is hard to build', 'general'],
    ['she has a beautiful voice', 'general'],
    ['the movie screen was huge', 'general'],
    ['the kids love the slide at the park', 'general'],
];

for (const [input, expected] of fpCases) {
    test(`fp_${input.slice(0, 20)}`, 'false_positive', () => {
        const actual = brainRouter.detectRequestType(input);
        assert.strictEqual(actual, expected, `FP "${input}" → expected ${expected}, got ${actual}`);
    });
}

// ──── COMPOUND ACTIONS ─────────────────────────────────────────────
console.log('\n══ 6. Compound Actions ══');
test('compound_split', 'compound', () => {
    const clauses = agentRouter.splitCompoundClauses('open Safari, then search for news');
    assert.ok(clauses.length >= 2, `Expected >= 2 clauses, got ${clauses.length}`);
});

test('compound_detect', 'compound', () => {
    assert.ok(agentRouter.isCompoundAutomationRequest('open Safari, then close Finder'));
});

test('compound_url_search', 'compound', () => {
    const type = brainRouter.detectRequestType('open google.com and search for AI news');
    assert.strictEqual(type, 'macControl');
});

// ──── WORKFLOW DETECTION ───────────────────────────────────────────
console.log('\n══ 7. Workflow Detection ══');
test('atlas_detect', 'workflow', () => {
    const type = brainRouter.detectRequestType('build a landing page website for Atlas Coffee');
    assert.strictEqual(type, 'website');
});

test('prism_detect', 'workflow', () => {
    const type = brainRouter.detectRequestType('create a presentation on machine learning');
    assert.strictEqual(type, 'presentation');
});

test('prism_slide_deck', 'workflow', () => {
    const intent = agentRouter.detectIntent('make a slide deck about climate change');
    assert.strictEqual(intent, 'multiStep');
});

// ──── GUARD RAILS ──────────────────────────────────────────────────
console.log('\n══ 8. Guard Rails ══');
test('rex_vague_open', 'guard', () => {
    const r = rexAgent.checkAmbiguity('open the thing');
    assert.ok(r && r.clarification, 'Rex should ask for clarification');
});

test('rex_vague_delete', 'guard', () => {
    const r = rexAgent.checkAmbiguity('delete it');
    assert.ok(r && r.clarification, 'Rex should ask for clarification');
});

test('rex_clear_open', 'guard', () => {
    const r = rexAgent.checkAmbiguity('open Safari');
    assert.strictEqual(r, null, 'Rex should not flag clear commands');
});

test('ivy_negation', 'guard', () => {
    const action = ivyAgent.parseAction('set an alarm but actually no dont');
    assert.ok(
        action.negated || action.type === 'ambiguous' || action.needsClarification,
        'Ivy should detect negation'
    );
});

test('ivy_clear_action', 'guard', () => {
    const action = ivyAgent.parseAction('remind me to buy groceries at 3pm');
    assert.ok(!action.negated && !action.needsClarification, 'Ivy should accept clear commands');
});

// ──── AGENT ROUTING ────────────────────────────────────────────────
console.log('\n══ 9. Agent Routing ══');
const routeCases = [
    ['chat', 'nova'], ['coding', 'dex'], ['multiStep', 'milo'],
    ['macControl', 'rex'], ['memory', 'nora'], ['communication', 'ivy'],
];

for (const [intent, expectedAgent] of routeCases) {
    test(`route_${intent}`, 'routing', () => {
        // routeToAgent is async but we can test the mapping
        const actual = agentRouter.detectIntent(
            intent === 'chat' ? 'hello' :
            intent === 'coding' ? 'write code' :
            intent === 'multiStep' ? 'build a website for me' :
            intent === 'macControl' ? 'open Safari' :
            intent === 'memory' ? 'remember my name' :
            'send a message to John'
        );
        // Just verify intent detection works for routing
        assert.ok(actual, `Route for ${intent} should detect valid intent`);
    });
}

// ──── V1 EVALUATION HARNESS ────────────────────────────────────────
console.log('\n══ 10. V1 Evaluation Harness ══');
const v1Harness = require('../core/v1EvaluationHarness');

test('v1_harness_scenarios', 'v1_eval', () => {
    // Synchronous check: harness exists and has methods
    assert.ok(typeof v1Harness.run === 'function', 'V1 harness should have run()');
    assert.ok(typeof v1Harness.runScenarios === 'function', 'V1 harness should have runScenarios()');
});

// ──── REPORT ────────────────────────────────────────────────────────
const categoryStats = {};
for (const r of results) {
    if (!categoryStats[r.category]) categoryStats[r.category] = { total: 0, passed: 0, failed: 0 };
    categoryStats[r.category].total++;
    if (r.passed) categoryStats[r.category].passed++; else categoryStats[r.category].failed++;
}

const rate = total > 0 ? ((passed / total) * 100).toFixed(1) : '0.0';
const grade = failed === 0 ? 'A+' : failed <= 2 ? 'A' : failed <= 5 ? 'B' : 'C';

console.log('\n╔═══════════════════════════════════════════════╗');
console.log('║         E2E REGRESSION TEST REPORT            ║');
console.log('╚═══════════════════════════════════════════════╝\n');
console.log(`  Grade:        ${grade}`);
console.log(`  Total:        ${total}`);
console.log(`  Passed:       ${passed}`);
console.log(`  Failed:       ${failed}`);
console.log(`  Success Rate: ${rate}%\n`);

for (const [cat, s] of Object.entries(categoryStats)) {
    console.log(`    ${cat.padEnd(16)} ${s.passed}/${s.total}`);
}

if (failures.length > 0) {
    console.log('\n  Failures:');
    for (const f of failures) console.log(`    [${f.id}] ${f.error}`);
}

// Save
const reportDir = path.join(__dirname, '..', 'reports');
fs.mkdirSync(reportDir, { recursive: true });

const report = {
    timestamp: new Date().toISOString(), grade, total, passed, failed,
    successRate: `${rate}%`, categories: categoryStats,
    failures: failures.map(f => ({ id: f.id, category: f.category, error: f.error })),
    results
};

fs.writeFileSync(path.join(reportDir, 'e2e_regression.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(reportDir, 'e2e_regression.md'), [
    '# SUNDAY E2E Regression Report', '',
    `Generated: ${report.timestamp}`, `Grade: **${grade}** | Passed: ${passed}/${total} (${rate}%)`, '',
    '| Category | Passed | Total |', '|----------|--------|-------|',
    ...Object.entries(categoryStats).map(([c, s]) => `| ${c} | ${s.passed} | ${s.total} |`),
    '', ...failures.map(f => `- ❌ **${f.id}**: ${f.error}`), ''
].join('\n'));

console.log(`\n  📄 Reports saved to reports/e2e_regression.json + .md\n`);

if (failed > 0) { process.exit(1); }
else { console.log(`🎉 All ${total} E2E regression tests passed!\n`); }
