const assert = require('assert');
const fs = require('fs');
const v1EvaluationHarness = require('../core/v1EvaluationHarness');

async function run() {
    const report = await v1EvaluationHarness.runScenarios();
    assert.ok(report.summary.total >= 6, 'Evaluation harness should include the core V1 scenarios');
    assert.strictEqual(report.summary.failed, 0, 'Evaluation harness scenarios should pass');

    const saved = v1EvaluationHarness.saveReport(report);
    assert.ok(fs.existsSync(saved.jsonPath), 'Evaluation harness should save a JSON report');
    assert.ok(fs.existsSync(saved.mdPath), 'Evaluation harness should save a Markdown report');

    console.log('V1 evaluation harness tests passed.');
}

run().catch((error) => {
    console.error('V1 evaluation harness tests failed:', error);
    process.exit(1);
});
