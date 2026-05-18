/**
 * Multi-turn Conversation Test Suite for SUNDAY
 *
 * Tests complex multi-turn interactions requiring context memory:
 *   1. Ivy: "set alarm for 7am" → "no change it to 8" (follow-up modification)
 *   2. Nova: Pronoun resolution across turns
 *   3. Nova: Topic continuity with context memory
 *   4. Mixed negation + follow-up intent
 */

const assert = require('assert');
const ivyAgent = require('../agents/ivy');
const novaAgent = require('../agents/nova');
const unifiedAI = require('../core/unifiedAI');
const memoryDb = require('../memory/db');
const toolManager = require('../tools/toolManager');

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

async function testAsync(id, category, fn) {
    total++;
    const t0 = Date.now();
    try {
        await fn();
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

// ─── 1. IVY MULTI-TURN: ALARM FOLLOW-UP MODIFICATION ───────────────
console.log('\n═══════════════════════════════════════════════');
console.log('  1/4  IVY MULTI-TURN: ALARM FOLLOW-UP');
console.log('═══════════════════════════════════════════════\n');

async function testIvyAlarmFollowUpModification() {
    const originalToolExecute = toolManager.execute;
    try {
        let toolCalls = [];
        toolManager.execute = async (spec) => {
            toolCalls.push(spec);
            return { success: true, message: 'Mock tool executed' };
        };

        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
        ivyAgent.pendingConfirmation = null;

        // Turn 1: Set alarm for 7am
        const turn1 = await ivyAgent.process('set an alarm for 7am', {});
        assert.strictEqual(turn1.success, true, 'Turn 1 should succeed');
        assert.strictEqual(turn1.action.type, 'createAlarm', 'Turn 1 should create alarm');
        assert.ok(turn1.action.due, 'Turn 1 should have a due date');
        assert.ok(ivyAgent.lastAction, 'lastAction should be set after turn 1');
        assert.strictEqual(ivyAgent.lastAction.type, 'createAlarm', 'lastAction should be createAlarm');

        // Verify the alarm time is around 7am
        const hour7 = turn1.action.due.getHours();
        assert.ok(hour7 === 7 || hour7 === 19, `Alarm should be at 7am/7pm, got ${hour7}`);

        // Turn 2: "no change it to 8" — should update the alarm to 8am using context memory
        const turn2 = await ivyAgent.process('no change it to 8', {});
        assert.strictEqual(turn2.success, true, 'Turn 2 should succeed');
        assert.strictEqual(turn2.action.type, 'createAlarm', 'Turn 2 should still be createAlarm (update)');
        assert.ok(turn2.action.isFollowUp, 'Turn 2 should be marked as follow-up');
        assert.strictEqual(turn2.action.followUpType, 'update', 'Turn 2 should be update type');
        assert.ok(turn2.action.due, 'Turn 2 should have a new due date');
        assert.ok(turn2.action.previousDue, 'Turn 2 should reference previous due');

        // Verify the new alarm time is around 8am
        const hour8 = turn2.action.due.getHours();
        assert.ok(hour8 === 8 || hour8 === 20, `Updated alarm should be at 8am/8pm, got ${hour8}`);

        // Verify tool was called twice (create alarm, then update/create new)
        assert.strictEqual(toolCalls.length, 2, 'Tool should be called twice');

        console.log('  ✅ ivy_alarm_followup: set alarm 7am → no change it to 8');
    } finally {
        toolManager.execute = originalToolExecute;
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
    }
}

// ─── 2. IVY MULTI-TURN: REMINDER FOLLOW-UP MODIFICATION ──────────────
async function testIvyReminderFollowUpModification() {
    const originalToolExecute = toolManager.execute;
    try {
        let toolCalls = [];
        toolManager.execute = async (spec) => {
            toolCalls.push(spec);
            return { success: true, message: 'Mock tool executed' };
        };

        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
        ivyAgent.pendingConfirmation = null;

        // Turn 1: Set reminder to call mom at 5pm
        const turn1 = await ivyAgent.process('remind me to call mom at 5pm', {});
        assert.strictEqual(turn1.success, true, 'Turn 1 should succeed');
        assert.strictEqual(turn1.action.type, 'createReminder', 'Turn 1 should create reminder');
        assert.ok(turn1.action.due, 'Turn 1 should have a due date');

        // Turn 2: "change it to 6pm" — update using context
        const turn2 = await ivyAgent.process('change it to 6pm', {});
        assert.strictEqual(turn2.success, true, 'Turn 2 should succeed');
        assert.strictEqual(turn2.action.type, 'createReminder', 'Turn 2 should update reminder');
        assert.ok(turn2.action.isFollowUp, 'Turn 2 should be follow-up');
        assert.strictEqual(turn2.action.followUpType, 'update', 'Turn 2 should be update');

        // Title should carry over from turn 1
        assert.ok(turn2.action.title, 'Turn 2 should carry over title');

        console.log('  ✅ ivy_reminder_followup: remind call mom 5pm → change it to 6pm');
    } finally {
        toolManager.execute = originalToolExecute;
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
    }
}

// ─── 3. IVY MULTI-TURN: NEGATION THEN FOLLOW-UP ─────────────────────
async function testIvyNegationThenFollowUp() {
    const originalToolExecute = toolManager.execute;
    try {
        toolManager.execute = async () => ({ success: true, message: 'Mock' });
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
        ivyAgent.pendingConfirmation = null;

        // Turn 1: set alarm for 7am
        const turn1 = await ivyAgent.process('set an alarm for 7am', {});
        assert.strictEqual(turn1.success, true);

        // Turn 2: "set alarm but actually no dont" — pure negation
        const turn2 = await ivyAgent.process('set alarm but actually no dont', {});
        assert.strictEqual(turn2.success, true, 'Negation should succeed with clarification');
        assert.ok(turn2.clarification, 'Negation should return clarification');

        // After negation, lastAction should NOT be overwritten (still from turn 1)
        assert.ok(ivyAgent.lastAction, 'lastAction should still exist after negation');
        assert.strictEqual(ivyAgent.lastAction.type, 'createAlarm', 'lastAction should still be alarm');

        // Turn 3: "change it to 9" — should still work using turn 1's context
        const turn3 = await ivyAgent.process('change it to 9', {});
        assert.strictEqual(turn3.success, true, 'Turn 3 should succeed using turn 1 context');
        assert.strictEqual(turn3.action.type, 'createAlarm', 'Turn 3 should update alarm');
        assert.ok(turn3.action.isFollowUp, 'Turn 3 should be follow-up');

        console.log('  ✅ ivy_negation_then_followup: 7am → negation → change it to 9');
    } finally {
        toolManager.execute = originalToolExecute;
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
    }
}

// ─── 4. NOVA MULTI-TURN: PRONOUN RESOLUTION WITH MEMORY ─────────────
console.log('\n═══════════════════════════════════════════════');
console.log('  2/4  NOVA MULTI-TURN: PRONOUN RESOLUTION');
console.log('═══════════════════════════════════════════════\n');

async function testNovaPronounResolutionWithHistory() {
    const originalChatCompletion = unifiedAI.chatCompletion;
    try {
        unifiedAI.chatCompletion = async (model, messages) => {
            const userMessages = messages.filter(m => m.role === 'user').map(m => m.content);
            const lastUser = userMessages[userMessages.length - 1];

            // Verify the conversation history includes previous turns
            assert.ok(userMessages.some(m => /donald trump/i.test(m)), 'History should include first turn');
            assert.ok(/tell me more about him/i.test(lastUser), 'Current turn should include pronoun follow-up');

            return {
                success: true,
                response: 'Donald Trump served as the 45th President of the United States from 2017 to 2021.'
            };
        };

        novaAgent.conversationHistory = [];

        // Turn 1: Ask about Donald Trump
        const turn1 = await novaAgent.process('Who is Donald Trump', {
            responseMode: 'fast',
            chatHistory: [
                { role: 'user', content: 'Who is Donald Trump' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn1.success, true);

        // Turn 2: Pronoun follow-up "Tell me more about him"
        const turn2 = await novaAgent.process('Tell me more about him', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'user', content: 'Who is Donald Trump' },
                { role: 'assistant', content: turn1.response },
                { role: 'user', content: 'Tell me more about him' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn2.success, true);
        assert.ok(/45th President/i.test(turn2.response), 'Nova should resolve pronoun with history');

        console.log('  ✅ nova_pronoun_resolution: Who is Trump → Tell me more about him');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

// ─── 5. NOVA MULTI-TURN: TOPIC CONTINUITY ───────────────────────────
async function testNovaTopicContinuity() {
    const originalChatCompletion = unifiedAI.chatCompletion;
    try {
        let capturedMessages = [];
        unifiedAI.chatCompletion = async (model, messages) => {
            capturedMessages = messages;
            return {
                success: true,
                response: 'Astronomy is the scientific study of celestial objects, space, and the universe.'
            };
        };

        novaAgent.conversationHistory = [];

        // Turn 1
        const turn1 = await novaAgent.process('What is astronomy', {
            responseMode: 'fast',
            chatHistory: [
                { role: 'user', content: 'What is astronomy' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn1.success, true);

        // Reset captured messages before turn 2 so we only inspect turn 2's prompt
        capturedMessages = [];

        // Turn 2: "What about geology?" — implicit comparison, needs context
        const turn2 = await novaAgent.process('What about geology?', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'user', content: 'What is astronomy' },
                { role: 'assistant', content: turn1.response },
                { role: 'user', content: 'What about geology?' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn2.success, true);

        // Verify both astronomy and geology appear in the sent messages
        const allContent = capturedMessages.map(m => m.content).join(' ');
        assert.ok(/astronomy/i.test(allContent), 'Messages should include astronomy context');
        assert.ok(/geology/i.test(allContent), 'Messages should include geology follow-up');

        console.log('  ✅ nova_topic_continuity: What is astronomy → What about geology?');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

// ─── 6. NOVA MULTI-TURN: NEGATION WITH CONTEXT ────────────────────────
async function testNovaNegationWithContext() {
    const originalChatCompletion = unifiedAI.chatCompletion;
    try {
        unifiedAI.chatCompletion = async (model, messages) => {
            const userMessages = messages.filter(m => m.role === 'user').map(m => m.content);
            // Should see previous "python" topic in history
            assert.ok(userMessages.some(m => /python/i.test(m)), 'History should include Python topic');
            assert.ok(userMessages.some(m => /not about that/i.test(m)), 'History should include negation');
            return { success: true, response: 'I see. What would you like to talk about instead?' };
        };

        novaAgent.conversationHistory = [];

        const turn1 = await novaAgent.process('Tell me about Python', {
            responseMode: 'fast',
            chatHistory: [
                { role: 'user', content: 'Tell me about Python' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn1.success, true);

        const turn2 = await novaAgent.process('No not about that, tell me about Java instead', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'user', content: 'Tell me about Python' },
                { role: 'assistant', content: turn1.response },
                { role: 'user', content: 'No not about that, tell me about Java instead' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });
        assert.strictEqual(turn2.success, true);

        console.log('  ✅ nova_negation_context: Python → No, tell me about Java');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

// ─── 7. CONTEXT MEMORY: RECALL ACROSS SEPARATE SESSIONS ───────────────
console.log('\n═══════════════════════════════════════════════');
console.log('  3/4  CONTEXT MEMORY: CROSS-SESSION RECALL');
console.log('═══════════════════════════════════════════════\n');

async function testMemoryRecallAcrossSessions() {
    memoryDb.initDB();

    // Simulate a previous session storing a fact
    await memoryDb.addMemoryEntry('User favorite color is teal', 'preference', 85, ['user-info']);
    await memoryDb.setUserPreference('favorite_color', 'teal', 'test');

    const originalChatCompletion = unifiedAI.chatCompletion;
    try {
        let memoryInjected = false;
        unifiedAI.chatCompletion = async (model, messages) => {
            const allContent = messages.map(m => m.content).join(' ');
            if (/teal/i.test(allContent)) {
                memoryInjected = true;
            }
            return { success: true, response: 'I recall your favorite color is teal.' };
        };

        novaAgent.conversationHistory = [];

        const result = await novaAgent.process('What is my favorite color?', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'user', content: 'What is my favorite color?' }
            ],
            aiPolicy: { purpose: 'core_chat', allowCloudFallback: false, localOnly: true }
        });

        assert.strictEqual(result.success, true);
        assert.ok(memoryInjected, 'Memory context (teal) should be injected into LLM prompt');

        console.log('  ✅ memory_cross_session_recall: favorite color recalled from DB');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

// ─── 8. EDGE CASE: FOLLOW-UP WITHOUT PRIOR ACTION ─────────────────────
console.log('\n═══════════════════════════════════════════════');
console.log('  4/4  EDGE CASES');
console.log('═══════════════════════════════════════════════\n');

async function testIvyFollowUpWithoutPriorAction() {
    const originalToolExecute = toolManager.execute;
    try {
        toolManager.execute = async () => ({ success: true, message: 'Mock' });
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;

        // "change it to 8" with no prior action — should NOT crash and should fall through to normal parsing
        const result = await ivyAgent.process('change it to 8', {});
        assert.strictEqual(result.success, true, 'Should not crash without prior action');
        // It might parse as a regular alarm or reminder if extractDateTime finds 8
        assert.ok(result.action, 'Should still produce an action');

        console.log('  ✅ ivy_followup_no_prior: change it to 8 without prior action');
    } finally {
        toolManager.execute = originalToolExecute;
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
    }
}

async function testIvyFollowUpWithDifferentEntityType() {
    const originalToolExecute = toolManager.execute;
    try {
        toolManager.execute = async () => ({ success: true, message: 'Mock' });
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;

        // Set a reminder, then try to "change it" with a draft email phrase — should still resolve to reminder
        const turn1 = await ivyAgent.process('remind me to buy milk at 9am', {});
        assert.strictEqual(turn1.action.type, 'createReminder');

        const turn2 = await ivyAgent.process('change it to 10am', {});
        assert.strictEqual(turn2.action.type, 'createReminder', 'Should resolve to same entity type');
        assert.strictEqual(turn2.action.followUpType, 'update');

        console.log('  ✅ ivy_followup_type_consistency: reminder → change it preserves type');
    } finally {
        toolManager.execute = originalToolExecute;
        ivyAgent.lastAction = null;
        ivyAgent.lastResult = null;
    }
}

// ─── RUN ALL TESTS ───────────────────────────────────────────────────
async function runAllTests() {
    await testAsync('ivy_alarm_followup', 'ivy_multi_turn', testIvyAlarmFollowUpModification);
    await testAsync('ivy_reminder_followup', 'ivy_multi_turn', testIvyReminderFollowUpModification);
    await testAsync('ivy_negation_then_followup', 'ivy_multi_turn', testIvyNegationThenFollowUp);
    await testAsync('nova_pronoun_resolution', 'nova_multi_turn', testNovaPronounResolutionWithHistory);
    await testAsync('nova_topic_continuity', 'nova_multi_turn', testNovaTopicContinuity);
    await testAsync('nova_negation_context', 'nova_multi_turn', testNovaNegationWithContext);
    await testAsync('memory_cross_session_recall', 'memory_context', testMemoryRecallAcrossSessions);
    await testAsync('ivy_followup_no_prior', 'edge_case', testIvyFollowUpWithoutPriorAction);
    await testAsync('ivy_followup_type_consistency', 'edge_case', testIvyFollowUpWithDifferentEntityType);
}

runAllTests().then(() => {
    const rate = total > 0 ? ((passed / total) * 100).toFixed(1) : '0.0';
    const grade = failed === 0 ? 'A+' : failed <= 2 ? 'A' : failed <= 4 ? 'B' : 'C';

    console.log('\n╔═══════════════════════════════════════════════╗');
    console.log('║    MULTI-TURN CONVERSATION TEST REPORT         ║');
    console.log('╚═══════════════════════════════════════════════╝\n');
    console.log(`  Grade:        ${grade}`);
    console.log(`  Total:        ${total}`);
    console.log(`  Passed:       ${passed}`);
    console.log(`  Failed:       ${failed}`);
    console.log(`  Success Rate: ${rate}%\n`);

    if (failures.length > 0) {
        console.log('  ❌ Failures:');
        for (const f of failures) {
            console.log(`    [${f.id}] ${f.error}`);
        }
    }

    const fs = require('fs');
    const path = require('path');
    const reportDir = path.join(__dirname, '..', 'reports');
    fs.mkdirSync(reportDir, { recursive: true });

    const report = {
        timestamp: new Date().toISOString(),
        grade,
        total,
        passed,
        failed,
        successRate: `${rate}%`,
        failures: failures.map(f => ({ id: f.id, category: f.category, error: f.error })),
        results
    };

    fs.writeFileSync(path.join(reportDir, 'multi_turn_conversation.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(path.join(reportDir, 'multi_turn_conversation.md'), [
        '# SUNDAY Multi-turn Conversation Test Report',
        '',
        `Generated: ${report.timestamp}`,
        `Grade: **${grade}** | Passed: ${passed}/${total} (${rate}%)`,
        '',
        ...failures.map(f => `- ❌ **${f.id}**: ${f.error}`),
        ''
    ].join('\n'));

    console.log(`\n  📄 Reports saved to reports/multi_turn_conversation.json + .md\n`);

    if (failed > 0) {
        process.exit(1);
    } else {
        console.log(`🎉 All ${total} multi-turn conversation tests passed!\n`);
    }
}).catch(err => {
    console.error('Test runner crashed:', err);
    process.exit(1);
});
