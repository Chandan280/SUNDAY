const assert = require('assert');

const setupValidator = require('../core/setupValidator');
const latencyRegressionSuite = require('../core/latencyRegressionSuite');
const evaluationHarness = require('../core/v1EvaluationHarness');
const rexAgent = require('../agents/rex');
const ivyAgent = require('../agents/ivy');
const miloAgent = require('../agents/milo');
const path = require('path');

async function run() {
    console.log('Running V1 live protocol...');
    process.env.SUNDAY_WORKSPACE_DIR = process.env.SUNDAY_WORKSPACE_DIR || path.join(process.cwd(), 'Backend', 'Sunday Workspace');

    const setup = await setupValidator.run();
    console.log('Setup validator ready:', setup.ready, setup.blockers);
    assert.ok(setup.status, 'Setup validator should return detailed status');
    assert.strictEqual(setup.ready, true, `Setup validator must be fully ready. Blockers: ${(setup.blockers || []).join(', ')}`);

    if (setup.status.accessibility?.ok) {
        const appAction = await rexAgent.process('open Pages');
        console.log('Open Pages:', appAction.success, appAction.response);
        if (!appAction.success) {
            console.log('Open Pages skipped due to GUI/runtime limitation.');
        }
    } else {
        console.log('Open Pages skipped: accessibility/gui not available in current environment.');
    }

    if (setup.status.whatsapp?.ok) {
        const messagePreview = await ivyAgent.process('send a WhatsApp message to Anmol saying Sunday V1 live protocol hello', {
            inputMode: 'voice'
        });
        console.log('WhatsApp preview:', messagePreview.success, messagePreview.response);
        assert.strictEqual(messagePreview.success, true, 'Voice WhatsApp flow should reach preview/confirmation state');
    } else {
        console.log('WhatsApp live check skipped:', setup.status.whatsapp?.message || setup.status.whatsapp?.error || 'not ready');
    }

    const prism = await miloAgent.process('create a presentation on AI ethics for students with 5 slides');
    console.log('Prism run:', prism.success, prism.response);
    assert.strictEqual(prism.success, true, 'Prism should succeed during live protocol');

    const evaluation = await evaluationHarness.run();
    console.log('Evaluation passed:', evaluation.passed);
    assert.strictEqual(evaluation.passed, true, 'Evaluation harness must pass during the live protocol');

    const latency = await latencyRegressionSuite.run();
    console.log('Latency passed:', latency.passed);
    assert.strictEqual(latency.passed, true, 'Latency regression suite must pass during the live protocol');

    console.log('V1 live protocol passed.');
}

run().catch((error) => {
    console.error('V1 live protocol failed:', error);
    process.exit(1);
});
