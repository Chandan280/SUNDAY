const assert = require('assert');
const pluginManager = require('../core/pluginManager');
const browserFlow = require('../core/browserFlow');
const modelProfileManager = require('../core/modelProfileManager');
const routineExecutor = require('../core/routineExecutor');
const macTool = require('../tools/macTool');

(async () => {
    const plugins = pluginManager.getDiagnostics();
    assert.ok(plugins.length >= 3, 'Expected built-in V2 plugins to be registered');
    assert.ok(plugins.every(plugin => Array.isArray(plugin.permissions)), 'Every plugin should expose permissions');
    assert.ok(plugins.every(plugin => Array.isArray(plugin.issues)), 'Every plugin should expose diagnostic issues');
    assert.strictEqual(pluginManager.authorizeRoute('/api/browser/flow', 'ask-first').allowed, true, 'Browser flow route should enforce plugin permissions');
    assert.strictEqual(pluginManager.authorizeRoute('/api/screen/read', 'safe').allowed, true, 'Screen route should enforce plugin permissions');

    const browserDryRun = await browserFlow.run({
        steps: [
            { action: 'navigate', url: 'https://example.com' },
            { action: 'summary' },
            { action: 'click_text', text: 'More information' }
        ],
        dryRun: true
    });
    assert.strictEqual(browserDryRun.success, true, 'Browser dry-run should validate supported actions');
    assert.strictEqual(browserDryRun.checkedSteps, 3, 'Browser dry-run should count checked steps');

    const unsupportedBrowserFlow = await browserFlow.run({
        steps: [{ action: 'teleport' }],
        dryRun: true
    });
    assert.strictEqual(unsupportedBrowserFlow.success, false, 'Unsupported browser actions should fail dry-run');
    assert.ok(unsupportedBrowserFlow.message.includes('Unsupported'), 'Unsupported browser dry-run should return a useful message');

    const m2Profile = modelProfileManager.buildHeuristicProfile([], {
        brand: 'Apple M2 target',
        tier: 'm2'
    });
    assert.strictEqual(m2Profile.machine.tier, 'm2', 'M2 profile should be buildable');
    assert.ok(m2Profile.selections.fast_chat_model, 'M2 profile should select a fast chat model');

    const suggestions = await routineExecutor.suggestRoutines({
        minRepeats: 2,
        limit: 5,
        tasks: [
            { description: 'open my coding setup' },
            { description: 'open my coding setup' }
        ]
    });
    assert.ok(suggestions.some(suggestion => suggestion.signature === 'setup:coding'), 'Repeated tasks should produce routine suggestions');
    assert.ok(suggestions[0].confidence > 0.7, 'Routine suggestions should include confidence');
    assert.ok(Array.isArray(suggestions[0].suggestedSteps) && suggestions[0].suggestedSteps.length > 0, 'Routine suggestions should include executable steps');

    const sanitizedKeystrokeError = macTool.sanitizeAutomationError('Command failed: osascript is not allowed to send keystrokes. (1002)');
    assert.ok(/Input Monitoring|Accessibility/i.test(sanitizedKeystrokeError), 'Automation errors should become permission guidance');
    assert.ok(!sanitizedKeystrokeError.includes('Command failed'), 'Sanitized automation errors should not expose raw command wrappers');

    const automationReadiness = await macTool.checkDesktopAutomationReadiness();
    assert.strictEqual(automationReadiness.success, true, 'Desktop automation readiness should return a structured result');
    assert.ok(['ready', 'partial', 'blocked', 'unsupported', 'error'].includes(automationReadiness.level), 'Readiness should expose a known level');
    assert.ok(automationReadiness.capabilities && typeof automationReadiness.capabilities === 'object', 'Readiness should expose capability flags');
    assert.ok(typeof automationReadiness.guidance === 'string' && automationReadiness.guidance.length > 0, 'Readiness should include guidance');

    console.log('V2 production hardening tests passed.');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
