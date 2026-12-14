#!/usr/bin/env node
/**
 * SUNDAY NLU (Natural Language Understanding) E2E Test Suite
 *
 * Tests the full NLU pipeline:
 *   1. Intent Classification — detectRequestType() accuracy
 *   2. Synonym & Paraphrase Handling — same intent, different wording
 *   3. Typo & Spelling Tolerance — common misspellings
 *   4. Multi-Intent / Compound Commands — "open X and search Y"
 *   5. Contextual Edge Cases — ambiguous inputs, short inputs, slang
 *   6. Negation & Cancellation — "don't", "cancel", "never mind"
 *   7. Language Detection — Hindi, Hinglish
 *   8. Response Mode Detection — fast, coding, workflow, deep
 *   9. False Positive Resistance — shouldn't misclassify unrelated inputs
 *  10. Agent Guard Validation — Rex ambiguity, Ivy negation
 */

const brainRouter = require('../core/brainRouter');
const fs = require('fs');
const path = require('path');

const REPORT_DIR = path.join(__dirname, '..', 'reports');

// ─────────────── Test Definitions ───────────────

const INTENT_TESTS = [
    // ── 1. Core Classification ──
    { id: 'core_chat_1', input: 'hello', expected: 'general', category: 'core' },
    { id: 'core_chat_2', input: 'how are you doing today', expected: 'general', category: 'core' },
    { id: 'core_chat_3', input: 'tell me a joke', expected: 'general', category: 'core' },
    { id: 'core_code_1', input: 'write a python function to sort a list', expected: 'coding', category: 'core' },
    { id: 'core_code_2', input: 'debug this javascript error', expected: 'coding', category: 'core' },
    { id: 'core_mac_1', input: 'open Safari', expected: 'macControl', category: 'core' },
    { id: 'core_mac_2', input: 'quit Chrome', expected: 'macControl', category: 'core' },
    { id: 'core_mac_3', input: 'launch Terminal', expected: 'macControl', category: 'core' },
    { id: 'core_math_1', input: 'calculate 25 + 37', expected: 'math', category: 'core' },
    { id: 'core_math_2', input: 'solve x^2 + 3x - 10 = 0', expected: 'math', category: 'core' },
    { id: 'core_msg_1', input: 'send a whatsapp message to John', expected: 'messaging', category: 'core' },
    { id: 'core_msg_2', input: 'set an alarm for 7am', expected: 'messaging', category: 'core' },
    { id: 'core_msg_3', input: 'remind me to call the doctor', expected: 'messaging', category: 'core' },
    { id: 'core_web_1', input: 'build a landing page for my coffee shop', expected: 'website', category: 'core' },
    { id: 'core_pres_1', input: 'create a presentation on machine learning', expected: 'presentation', category: 'core' },
    { id: 'core_search_1', input: 'search the web for AI news', expected: 'webSearch', category: 'core' },
    { id: 'core_screen_1', input: 'take a screenshot', expected: 'screen', category: 'core' },
    { id: 'core_file_1', input: 'create a new folder called Projects', expected: 'file', category: 'core' },
    { id: 'core_voice_1', input: 'transcribe this audio', expected: 'voice', category: 'core' },

    // ── 2. Synonyms & Paraphrases ──
    { id: 'syn_mac_1', input: 'fire up Finder', expected: 'macControl', category: 'synonym' },
    { id: 'syn_mac_2', input: 'bring up my downloads', expected: 'macControl', category: 'synonym' },
    { id: 'syn_mac_3', input: 'pull up Notes', expected: 'macControl', category: 'synonym' },
    { id: 'syn_mac_4', input: 'show me my downloads', expected: 'macControl', category: 'synonym' },
    { id: 'syn_code_1', input: 'help me fix this bug in my code', expected: 'coding', category: 'synonym' },
    { id: 'syn_code_2', input: 'can you write me a script', expected: 'coding', category: 'synonym' },
    { id: 'syn_msg_1', input: 'compose an email to my boss', expected: 'messaging', category: 'synonym' },
    { id: 'syn_msg_2', input: 'draft a text to Mom', expected: 'messaging', category: 'synonym' },
    { id: 'syn_msg_3', input: 'put a reminder for groceries', expected: 'messaging', category: 'synonym' },
    { id: 'syn_search_1', input: 'look up the weather in Mumbai', expected: 'webSearch', category: 'synonym' },
    { id: 'syn_search_2', input: 'who is the president of France', expected: 'webSearch', category: 'synonym' },
    { id: 'syn_search_3', input: 'what is the stock price of Apple', expected: 'webSearch', category: 'synonym' },
    { id: 'syn_math_1', input: 'what is the square root of 144', expected: 'math', category: 'synonym' },
    { id: 'syn_math_2', input: 'convert 5 miles to kilometers', expected: 'math', category: 'synonym' },
    { id: 'syn_pres_1', input: 'make a slide deck about climate change', expected: 'presentation', category: 'synonym' },
    { id: 'syn_pres_2', input: 'build a pitch deck for my startup', expected: 'presentation', category: 'synonym' },
    { id: 'syn_web_1', input: 'design a webpage for my startup', expected: 'website', category: 'synonym' },
    { id: 'syn_web_2', input: 'create a portfolio website for me', expected: 'website', category: 'synonym' },
    { id: 'syn_screen_1', input: 'look at my screen and tell me what you see', expected: 'screen', category: 'synonym' },
    { id: 'syn_screen_2', input: 'read my screen', expected: 'screen', category: 'synonym' },
    { id: 'syn_file_1', input: 'open file notes.txt', expected: 'file', category: 'synonym' },
    { id: 'syn_file_2', input: 'delete the document report.pdf', expected: 'file', category: 'synonym' },

    // ── 3. Typo & Spelling Tolerance ──
    { id: 'typo_mac_1', input: 'opne Safari', expected: 'macControl', category: 'typo' },
    { id: 'typo_mac_2', input: 'lauch Terminal', expected: 'macControl', category: 'typo' },
    { id: 'typo_code_1', input: 'wirte a python function', expected: 'coding', category: 'typo' },
    { id: 'typo_code_2', input: 'fix the bugg in my script', expected: 'coding', category: 'typo' },
    { id: 'typo_msg_1', input: 'sned a message to John', expected: 'messaging', category: 'typo' },
    { id: 'typo_msg_2', input: 'remindme to buy milk', expected: 'messaging', category: 'typo' },
    { id: 'typo_math_1', input: 'calulate 25 + 37', expected: 'math', category: 'typo' },
    { id: 'typo_search_1', input: 'gogle the weather', expected: 'webSearch', category: 'typo' },
    { id: 'typo_screen_1', input: 'screensht my screen', expected: 'screen', category: 'typo' },

    // ── 4. Compound / Multi-Intent ──
    { id: 'compound_1', input: 'open google.com and search for AI news', expected: 'macControl', category: 'compound' },
    { id: 'compound_2', input: 'search youtube for machine learning tutorials', expected: 'macControl', category: 'compound' },
    { id: 'compound_3', input: 'search for python tutorials on youtube', expected: 'macControl', category: 'compound' },
    { id: 'compound_4', input: 'open youtube and search for cooking recipes', expected: 'macControl', category: 'compound' },

    // ── 5. Contextual Edge Cases ──
    { id: 'edge_short_1', input: 'open', expected: 'macControl', category: 'edge' },
    { id: 'edge_short_2', input: 'code', expected: 'coding', category: 'edge' },
    { id: 'edge_short_3', input: 'search', expected: 'webSearch', category: 'edge' },
    { id: 'edge_url_1', input: 'open youtube.com', expected: 'macControl', category: 'edge' },
    { id: 'edge_url_2', input: 'visit github.com', expected: 'macControl', category: 'edge' },
    { id: 'edge_slang_1', input: 'yo open chrome', expected: 'macControl', category: 'edge' },
    { id: 'edge_polite_1', input: 'could you please open Safari for me', expected: 'macControl', category: 'edge' },
    { id: 'edge_polite_2', input: 'I need you to write some code', expected: 'coding', category: 'edge' },
    { id: 'edge_polite_3', input: 'would you mind calculating 5+3', expected: 'math', category: 'edge' },
    { id: 'edge_long_1', input: 'I want to send a message to my friend telling them that I will be late for dinner', expected: 'messaging', category: 'edge' },

    // ── 6. False Positive Resistance ──
    { id: 'fp_no_code_1', input: 'the code of conduct is important', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_math_1', input: 'I love solving puzzles', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_open_1', input: 'I am open to suggestions', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_send_1', input: 'that makes no send', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_search_1', input: 'I am searching for meaning in life', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_build_1', input: 'trust is hard to build', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_voice_1', input: 'she has a beautiful voice', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_screen_1', input: 'the movie screen was huge', expected: 'general', category: 'false_positive' },
    { id: 'fp_no_slide_1', input: 'the kids love the slide at the park', expected: 'general', category: 'false_positive' },
];

const LANGUAGE_TESTS = [
    { id: 'lang_en_1', input: 'hello there', expected: 'english' },
    { id: 'lang_hi_1', input: 'नमस्ते कैसे हो', expected: 'hindi' },
    { id: 'lang_hi_2', input: 'मुझे एक अलार्म सेट करो', expected: 'hindi' },
    { id: 'lang_hing_1', input: 'bhai mujhe ek alarm set karo', expected: 'hinglish' },
    { id: 'lang_hing_2', input: 'kya haal hai yaar', expected: 'hinglish' },
    { id: 'lang_hing_3', input: 'please bhai help karo', expected: 'hinglish' },
];

const RESPONSE_MODE_TESTS = [
    { id: 'mode_fast_1', input: 'hi', expected: 'fast' },
    { id: 'mode_fast_2', input: 'hello', expected: 'fast' },
    { id: 'mode_fast_3', input: 'thanks', expected: 'fast' },
    { id: 'mode_fast_4', input: 'what is the capital of France', expected: 'fast' },
    { id: 'mode_code_1', input: 'write a react component', expected: 'coding' },
    { id: 'mode_code_2', input: 'debug this function', expected: 'coding' },
    { id: 'mode_workflow_1', input: 'set up a new project step by step', expected: 'workflow' },
    { id: 'mode_workflow_2', input: 'create a development roadmap', expected: 'workflow' },
    { id: 'mode_deep_1', input: 'explain how transformers work in neural networks and compare with RNNs', expected: 'deep' },
    { id: 'mode_deep_2', input: 'analyze the tradeoffs between microservices and monolith architecture', expected: 'deep' },
    { id: 'mode_std_1', input: 'tell me about the weather', expected: 'standard' },
];

const GUARD_TESTS = [
    // Rex ambiguity guard
    { id: 'guard_rex_vague_1', input: 'open the thing', agent: 'rex', expectClarification: true },
    { id: 'guard_rex_vague_2', input: 'close that thing', agent: 'rex', expectClarification: true },
    { id: 'guard_rex_vague_3', input: 'delete it', agent: 'rex', expectClarification: true },
    { id: 'guard_rex_clear_1', input: 'open Safari', agent: 'rex', expectClarification: false },
    { id: 'guard_rex_clear_2', input: 'close Finder', agent: 'rex', expectClarification: false },
    // Ivy negation guard
    { id: 'guard_ivy_neg_1', input: 'set an alarm but actually no dont', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_neg_2', input: 'send a message wait no cancel that', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_neg_3', input: 'create a reminder nevermind', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_neg_4', input: 'remind me about something but forget it', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_clear_1', input: 'set an alarm for 7am tomorrow', agent: 'ivy', expectClarification: false },
    { id: 'guard_ivy_clear_2', input: 'remind me to call the doctor at 5pm', agent: 'ivy', expectClarification: false },
    // Ivy ambiguity guard
    { id: 'guard_ivy_amb_1', input: 'remind me about that thing later', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_amb_2', input: 'set a reminder for something', agent: 'ivy', expectClarification: true },
    { id: 'guard_ivy_amb_3', input: 'remind me to buy groceries at 3pm', agent: 'ivy', expectClarification: false },
];

// ─────────────── Test Runner ───────────────

function runTest(test) {
    const actual = brainRouter.detectRequestType(test.input);
    const passed = actual === test.expected;
    return { ...test, actual, passed };
}

function runLanguageTest(test) {
    const actual = brainRouter.detectLanguage(test.input);
    const passed = actual === test.expected;
    return { ...test, actual, passed };
}

function runResponseModeTest(test) {
    const actual = brainRouter.detectResponseMode(test.input);
    const passed = actual === test.expected;
    return { ...test, actual, passed };
}

function runGuardTest(test) {
    let result;
    if (test.agent === 'rex') {
        const RexAgent = require('../agents/rex');
        const rex = typeof RexAgent === 'function' ? new RexAgent() : RexAgent;
        result = rex.checkAmbiguity ? rex.checkAmbiguity(test.input) : null;
    } else {
        const IvyAgent = require('../agents/ivy');
        const ivy = typeof IvyAgent === 'function' ? new IvyAgent() : IvyAgent;
        // Try negation first, then ambiguity
        result = (ivy.checkNegation ? ivy.checkNegation(test.input) : null)
              || (ivy.checkAmbiguity ? ivy.checkAmbiguity(test.input) : null);
    }
    const gotClarification = !!(result && result.clarification);
    const passed = gotClarification === test.expectClarification;
    return { ...test, gotClarification, passed };
}

async function run() {
    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║   SUNDAY — NLU (Natural Language Understanding) E2E Test  ║');
    console.log('╚════════════════════════════════════════════════════════════╝\n');

    const failures = [];

    // ── 1. Intent Classification ──
    console.log('━━━ 1. Intent Classification ━━━');
    const intentResults = INTENT_TESTS.map(runTest);
    const intentByCategory = {};
    for (const r of intentResults) {
        if (!intentByCategory[r.category]) intentByCategory[r.category] = { total: 0, passed: 0, failures: [] };
        intentByCategory[r.category].total++;
        if (r.passed) {
            intentByCategory[r.category].passed++;
        } else {
            intentByCategory[r.category].failures.push(r);
            failures.push(r);
        }
    }
    for (const [cat, s] of Object.entries(intentByCategory)) {
        const icon = s.passed === s.total ? '✅' : '❌';
        console.log(`  ${icon} ${cat.padEnd(16)} ${s.passed}/${s.total}`);
        for (const f of s.failures) {
            console.log(`     ⚠️  "${f.input}" → got "${f.actual}" (expected "${f.expected}")`);
        }
    }
    const intentPassed = intentResults.filter(r => r.passed).length;
    const intentTotal = intentResults.length;

    // ── 2. Language Detection ──
    console.log('\n━━━ 2. Language Detection ━━━');
    const langResults = LANGUAGE_TESTS.map(runLanguageTest);
    const langPassed = langResults.filter(r => r.passed).length;
    for (const r of langResults) {
        const icon = r.passed ? '✅' : '❌';
        console.log(`  ${icon} ${r.id.padEnd(14)} "${r.input.substring(0, 30)}" → ${r.actual} (expected ${r.expected})`);
        if (!r.passed) failures.push(r);
    }

    // ── 3. Response Mode Detection ──
    console.log('\n━━━ 3. Response Mode Detection ━━━');
    const modeResults = RESPONSE_MODE_TESTS.map(runResponseModeTest);
    const modePassed = modeResults.filter(r => r.passed).length;
    for (const r of modeResults) {
        const icon = r.passed ? '✅' : '❌';
        console.log(`  ${icon} ${r.id.padEnd(18)} → ${r.actual} (expected ${r.expected})`);
        if (!r.passed) failures.push(r);
    }

    // ── 4. Agent Guards ──
    console.log('\n━━━ 4. Agent Guard Validation ━━━');
    const guardResults = GUARD_TESTS.map(runGuardTest);
    const guardPassed = guardResults.filter(r => r.passed).length;
    for (const r of guardResults) {
        const icon = r.passed ? '✅' : '❌';
        const label = r.expectClarification ? 'should clarify' : 'should execute';
        console.log(`  ${icon} ${r.id.padEnd(22)} ${label} → ${r.gotClarification ? 'clarified' : 'would execute'}`);
        if (!r.passed) failures.push(r);
    }

    // ── Summary ──
    const totalPassed = intentPassed + langPassed + modePassed + guardPassed;
    const totalTests = intentTotal + LANGUAGE_TESTS.length + RESPONSE_MODE_TESTS.length + GUARD_TESTS.length;
    const accuracy = totalPassed / totalTests;
    const grade = accuracy >= 0.98 ? 'A+' : accuracy >= 0.95 ? 'A' : accuracy >= 0.90 ? 'B+' : accuracy >= 0.85 ? 'B' : accuracy >= 0.75 ? 'C' : 'D';

    const report = {
        timestamp: new Date().toISOString(),
        grade,
        summary: {
            totalTests,
            totalPassed,
            totalFailed: totalTests - totalPassed,
            accuracy: parseFloat((accuracy * 100).toFixed(1)),
            intentAccuracy: parseFloat((intentPassed / intentTotal * 100).toFixed(1)),
            languageAccuracy: parseFloat((langPassed / LANGUAGE_TESTS.length * 100).toFixed(1)),
            responseModeAccuracy: parseFloat((modePassed / RESPONSE_MODE_TESTS.length * 100).toFixed(1)),
            guardAccuracy: parseFloat((guardPassed / GUARD_TESTS.length * 100).toFixed(1)),
        },
        intentByCategory,
        failures: failures.map(f => ({
            id: f.id, input: f.input, expected: f.expected, actual: f.actual, category: f.category || f.agent
        })),
        intentResults: intentResults.map(r => ({ id: r.id, input: r.input, expected: r.expected, actual: r.actual, passed: r.passed, category: r.category })),
        langResults: langResults.map(r => ({ id: r.id, input: r.input, expected: r.expected, actual: r.actual, passed: r.passed })),
        modeResults: modeResults.map(r => ({ id: r.id, input: r.input, expected: r.expected, actual: r.actual, passed: r.passed })),
        guardResults: guardResults.map(r => ({ id: r.id, input: r.input, agent: r.agent, expectClarification: r.expectClarification, gotClarification: r.gotClarification, passed: r.passed })),
    };

    fs.mkdirSync(REPORT_DIR, { recursive: true });
    fs.writeFileSync(path.join(REPORT_DIR, 'nlu_e2e.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, 'nlu_e2e.md'), buildMd(report));

    console.log('\n┌────────────────────────────────────────────────────────────┐');
    console.log(`│  Grade: ${grade}   Accuracy: ${report.summary.accuracy}%   Passed: ${totalPassed}/${totalTests}`.padEnd(61) + '│');
    console.log(`│  Intent: ${report.summary.intentAccuracy}%  Lang: ${report.summary.languageAccuracy}%  Mode: ${report.summary.responseModeAccuracy}%  Guard: ${report.summary.guardAccuracy}%`.padEnd(61) + '│');
    console.log('└────────────────────────────────────────────────────────────┘');

    if (failures.length > 0) {
        console.log(`\n  ❌ ${failures.length} FAILURES need fixing:`);
        for (const f of failures) {
            console.log(`     • ${f.id}: "${(f.input || '').substring(0, 50)}" → got "${f.actual}" (expected "${f.expected}")`);
        }
    }

    console.log(`\n✅ Reports → ${REPORT_DIR}/nlu_e2e.{json,md}\n`);

    return { report, failures };
}

function buildMd(r) {
    const s = r.summary;
    const lines = [
        '# SUNDAY NLU E2E Test Report', '',
        `> Generated: ${r.timestamp}`, '',
        `## Grade: ${r.grade}`, '',
        '| Metric | Value |', '| --- | --- |',
        `| Total Tests | ${s.totalTests} |`,
        `| Passed | ${s.totalPassed} |`,
        `| Failed | ${s.totalFailed} |`,
        `| Overall Accuracy | ${s.accuracy}% |`,
        `| Intent Classification | ${s.intentAccuracy}% |`,
        `| Language Detection | ${s.languageAccuracy}% |`,
        `| Response Mode | ${s.responseModeAccuracy}% |`,
        `| Agent Guards | ${s.guardAccuracy}% |`, '',
    ];

    if (r.failures.length > 0) {
        lines.push('## Failures', '', '| ID | Input | Expected | Got | Category |', '| --- | --- | --- | --- | --- |');
        for (const f of r.failures) {
            lines.push(`| ${f.id} | ${(f.input || '').substring(0, 40)} | ${f.expected} | ${f.actual} | ${f.category} |`);
        }
        lines.push('');
    }

    lines.push('## Intent by Category', '', '| Category | Passed | Total | Accuracy |', '| --- | --- | --- | --- |');
    for (const [cat, cs] of Object.entries(r.intentByCategory)) {
        lines.push(`| ${cat} | ${cs.passed} | ${cs.total} | ${(cs.passed / cs.total * 100).toFixed(0)}% |`);
    }

    return lines.join('\n');
}

if (require.main === module) {
    run().catch(err => { console.error('Failed:', err); process.exit(1); });
}
module.exports = { run };
