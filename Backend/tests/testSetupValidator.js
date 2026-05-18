const assert = require('assert');

const setupValidator = require('../core/setupValidator');

async function run() {
    const report = await setupValidator.run();

    assert.ok(report);
    assert.strictEqual(typeof report.ready, 'boolean');
    assert.ok(Array.isArray(report.blockers));
    assert.ok(report.status);
    assert.ok(report.status.accessibility);
    assert.ok(report.status.browser);
    assert.ok(report.status.messages);
    assert.ok(report.status.voice);
    assert.ok(report.status.whatsapp);

    console.log('Setup validator tests passed.');
}

run().catch((error) => {
    console.error('Setup validator tests failed:', error);
    process.exit(1);
});
