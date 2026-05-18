const assert = require('assert');

const latencyRegressionSuite = require('../core/latencyRegressionSuite');

async function run() {
    const report = await latencyRegressionSuite.run();

    assert.ok(report);
    assert.strictEqual(report.passed, true, 'Latency regression suite must pass');
    assert.ok(Array.isArray(report.results));
    assert.ok(report.results.length >= 6);
    assert.ok(report.results.every((item) => typeof item.latency_ms === 'number'));
    assert.ok(report.results.some((item) => item.id === 'route_social'));
    assert.ok(report.results.some((item) => item.id === 'ivy_preview'));
    assert.ok(report.results.some((item) => item.id === 'prism_build'));

    console.log('Latency regression suite tests passed.');
}

run().catch((error) => {
    console.error('Latency regression suite tests failed:', error);
    process.exit(1);
});
