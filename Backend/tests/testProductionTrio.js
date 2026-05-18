const assert = require('assert');
const novaAgent = require('../agents/nova');
const dexAgent = require('../agents/dex');
const rexAgent = require('../agents/rex');
const agentHandoff = require('../core/agentHandoff');
const unifiedAI = require('../core/unifiedAI');

async function testNovaHandsOffCodingRequests() {
    console.log('Testing Nova handoff to Dex...');

    const originalShouldHandoff = agentHandoff.shouldHandoff;
    const originalInitiateHandoff = agentHandoff.initiateHandoff;
    const originalExecuteHandoff = agentHandoff.executeHandoff;

    try {
        agentHandoff.shouldHandoff = async () => ({
            shouldHandoff: true,
            toAgent: 'dex',
            reason: 'Coding request'
        });
        agentHandoff.initiateHandoff = async (fromAgent, toAgent, context, reason) => ({
            id: 'handoff_test_1',
            fromAgent,
            toAgent,
            context,
            reason
        });
        agentHandoff.executeHandoff = async (handoffId) => ({
            success: true,
            handoffId,
            toAgent: 'dex'
        });

        const result = await novaAgent.process('Write a React component');
        assert.strictEqual(result.success, true);
        assert.strictEqual(result.handoff.toAgent, 'dex');
        assert.ok(result.message.includes('dex'));
        console.log('PASS Nova handoff');
    } finally {
        agentHandoff.shouldHandoff = originalShouldHandoff;
        agentHandoff.initiateHandoff = originalInitiateHandoff;
        agentHandoff.executeHandoff = originalExecuteHandoff;
    }
}

function testLowercaseHandoffContextPreparation() {
    console.log('Testing lowercase handoff context preparation...');
    const rexContext = agentHandoff.prepareContextForAgent('rex', { currentAgent: 'nova' });
    const dexContext = agentHandoff.prepareContextForAgent('dex', { currentAgent: 'nova' });

    assert.strictEqual(rexContext.focusArea, 'mac_control');
    assert.strictEqual(rexContext.includeSystemCommands, true);
    assert.strictEqual(dexContext.focusArea, 'coding');
    assert.strictEqual(dexContext.includeFileOperations, true);
    console.log('PASS lowercase handoff context');
}

async function testNoSelfHandoffForLowercaseRoute() {
    console.log('Testing case-insensitive self-handoff prevention...');
    const originalRouteRequest = require('../core/router').routeRequest;
    const router = require('../core/router');

    try {
        router.routeRequest = async () => ({
            agent: 'nova',
            reason: 'Intent "chat" routed to nova agent'
        });

        const decision = await agentHandoff.shouldHandoff('Nova', 'hello');
        assert.strictEqual(decision.shouldHandoff, false);
        assert.strictEqual(decision.toAgent, 'Nova');
        console.log('PASS self-handoff prevention');
    } finally {
        router.routeRequest = originalRouteRequest;
    }
}

async function testDexHelperMethodsUseUnifiedAI() {
    console.log('Testing Dex helper methods...');
    const originalGenerateResponse = unifiedAI.generateResponse;

    try {
        unifiedAI.generateResponse = async (model, prompt, options) => ({
            success: true,
            model,
            prompt,
            options
        });

        const generated = await dexAgent.generateCode('Write a sum helper', 'javascript');
        const debugged = await dexAgent.debugCode('const x = ;', 'Unexpected token ;');

        assert.strictEqual(generated.success, true);
        assert.strictEqual(generated.model, dexAgent.model);
        assert.strictEqual(generated.options.purpose, 'core_coding');
        assert.strictEqual(debugged.success, true);
        assert.strictEqual(debugged.model, dexAgent.model);
        assert.strictEqual(debugged.options.localOnly, true);
        console.log('PASS Dex helpers');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
    }
}

function testRexParsesFoldersBeforeFiles() {
    console.log('Testing Rex folder parsing...');
    const folderAction = rexAgent.parseAction('open folder Projects');
    const fileAction = rexAgent.parseAction('open notes.txt');
    const appAction = rexAgent.parseAction('open Calculator');
    const categoryAction = rexAgent.parseAction('open a text editor');
    const listAction = rexAgent.parseAction('list all installed apps');

    assert.strictEqual(folderAction.type, 'openFolder');
    assert.strictEqual(folderAction.path, 'Projects');
    assert.strictEqual(fileAction.type, 'openFile');
    assert.ok(fileAction.path, 'File-open parsing should preserve a target path');
    assert.strictEqual(appAction.type, 'openApp');
    assert.strictEqual(appAction.appName, 'Calculator');
    assert.strictEqual(categoryAction.type, 'openApp');
    assert.strictEqual(listAction.type, 'listInstalledApps');
    console.log('PASS Rex parsing');
}

function testRouterTreatsPlainAppCommandsAsMacControl() {
    console.log('Testing router app command intent detection...');
    const router = require('../core/router');

    assert.strictEqual(router.detectIntent('open Calculator'), 'macControl');
    assert.strictEqual(router.detectIntent('open Pages'), 'macControl');
    assert.strictEqual(router.detectIntent('delete VS Code'), 'macControl');
    assert.strictEqual(router.detectIntent('close YouTube'), 'macControl');
    assert.strictEqual(router.detectIntent('list all installed apps'), 'macControl');
    assert.strictEqual(router.detectIntent('what apps do i have'), 'macControl');
    assert.strictEqual(router.detectIntent('set a reminder for 7 pm and write a mail to test@example.com saying hello'), 'multiStep');
    assert.strictEqual(router.detectIntent('Create a presentation on machine learning'), 'multiStep');
    assert.strictEqual(router.detectIntent('send a WhatsApp message to Anmol saying hello'), 'communication');
    assert.strictEqual(router.detectIntent('send an iMessage to Mom saying I reached'), 'communication');
    assert.strictEqual(router.detectIntent('Create a calculator in javascript'), 'coding');
    assert.strictEqual(router.detectIntent('Create exception handling code in java'), 'coding');
    assert.strictEqual(router.detectIntent('Create a library management system in java'), 'coding');
    assert.strictEqual(router.detectIntent('Create a linked list in python'), 'coding');
    assert.strictEqual(router.detectIntent('Create stack and queue implementation in java'), 'coding');
    assert.strictEqual(router.detectIntent('Create a REST API in javascript'), 'coding');
    assert.strictEqual(router.detectIntent('Create a login system in python'), 'coding');
    assert.strictEqual(router.detectIntent('Create a CRUD app in java'), 'coding');
    assert.strictEqual(router.detectResponseMode('Create a calculator in javascript'), 'coding');
    console.log('PASS router app command intent');
}

async function runAllTests() {
    console.log('\n=== Running Production Trio Tests ===\n');
    await testNovaHandsOffCodingRequests();
    testLowercaseHandoffContextPreparation();
    await testNoSelfHandoffForLowercaseRoute();
    await testDexHelperMethodsUseUnifiedAI();
    testRexParsesFoldersBeforeFiles();
    testRouterTreatsPlainAppCommandsAsMacControl();
    console.log('\nPassed: 6/6');
}

if (require.main === module) {
    runAllTests()
        .then(() => process.exit(0))
        .catch(error => {
            console.error(`❌ ${error.message}`);
            process.exit(1);
        });
}

module.exports = {
    testNovaHandsOffCodingRequests,
    testLowercaseHandoffContextPreparation,
    testNoSelfHandoffForLowercaseRoute,
    testDexHelperMethodsUseUnifiedAI,
    testRexParsesFoldersBeforeFiles,
    testRouterTreatsPlainAppCommandsAsMacControl,
    runAllTests
};
