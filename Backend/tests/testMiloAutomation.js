const assert = require('assert');

const miloAgent = require('../agents/milo');
const toolManager = require('../tools/toolManager');
const router = require('../core/router');
const novaAgent = require('../agents/nova');

async function testPlannerMacStepUsesAppLaunch() {
    const originalExecute = toolManager.execute;
    const calls = [];

    try {
        toolManager.execute = async (request) => {
            calls.push(request);
            return {
                success: true,
                appName: request.args?.appName || null
            };
        };

        const result = await miloAgent.executeMacStep({
            action: 'Open TextEdit and create a new blank document'
        });

        assert.strictEqual(result.success, true, 'Planner-style Mac steps should execute successfully');
        assert.strictEqual(calls.length, 1, 'Exactly one tool call should be made');
        assert.strictEqual(calls[0].tool, 'mac', 'Planner-style open steps should use the mac tool');
        assert.strictEqual(calls[0].action, 'openApp', 'Planner-style open steps should launch an app');
        assert.strictEqual(calls[0].args.appName, 'TextEdit', 'Only the app name should be launched');
    } finally {
        toolManager.execute = originalExecute;
    }
}

async function testMacStepKeepsRealPaths() {
    const originalExecute = toolManager.execute;
    const calls = [];

    try {
        toolManager.execute = async (request) => {
            calls.push(request);
            return { success: true };
        };

        const result = await miloAgent.executeMacStep({
            action: 'Open /tmp/example.txt'
        });

        assert.strictEqual(result.success, true, 'Real file paths should still execute successfully');
        assert.strictEqual(calls.length, 1, 'Exactly one tool call should be made');
        assert.strictEqual(calls[0].tool, 'terminal', 'Path opens should continue to use the open command');
        assert.strictEqual(calls[0].args.command, 'open "/tmp/example.txt"');
    } finally {
        toolManager.execute = originalExecute;
    }
}

async function testAIStepDelegatesToRoutedAgent() {
    const originalRouteRequest = router.routeRequest;
    const originalNovaProcess = novaAgent.process;

    try {
        router.routeRequest = async () => ({
            agent: 'nova',
            intent: 'chat',
            preferredModel: 'gemma3:4b',
            modelRole: 'fast_chat',
            responseMode: 'concise'
        });

        novaAgent.process = async (input, context = {}) => ({
            success: true,
            input,
            delegatedPurpose: context.aiPolicy?.purpose
        });

        const result = await miloAgent.executeAIStep({
            action: 'Say hello to the user'
        });

        assert.strictEqual(result.success, true, 'AI steps should succeed when the delegated agent succeeds');
        assert.strictEqual(result.agent, 'nova', 'AI steps should delegate to the routed agent');
        assert.strictEqual(result.delegated, true, 'AI steps should be marked as delegated');
        assert.strictEqual(result.result.delegatedPurpose, 'core_chat');
    } finally {
        router.routeRequest = originalRouteRequest;
        novaAgent.process = originalNovaProcess;
    }
}

async function testAIStepAvoidsSelfDelegation() {
    const originalRouteRequest = router.routeRequest;
    const originalNovaProcess = novaAgent.process;

    try {
        router.routeRequest = async () => ({
            agent: 'milo',
            intent: 'chat',
            preferredModel: 'gemma3:4b',
            modelRole: 'fast_chat',
            responseMode: 'concise'
        });

        novaAgent.process = async () => ({
            success: true,
            response: 'Handled by Nova fallback'
        });

        const result = await miloAgent.executeAIStep({
            action: 'Help me think through this'
        });

        assert.strictEqual(result.success, true, 'Self-routed AI steps should still succeed');
        assert.strictEqual(result.agent, 'nova', 'Self-routing should fall back to Nova');
        assert.strictEqual(result.delegated, true, 'Fallback execution should still be marked as delegated');
    } finally {
        router.routeRequest = originalRouteRequest;
        novaAgent.process = originalNovaProcess;
    }
}

async function run() {
    await testPlannerMacStepUsesAppLaunch();
    await testMacStepKeepsRealPaths();
    await testAIStepDelegatesToRoutedAgent();
    await testAIStepAvoidsSelfDelegation();
    console.log('Milo automation tests passed.');
}

run().catch((error) => {
    console.error('Milo automation tests failed:', error);
    process.exit(1);
});
