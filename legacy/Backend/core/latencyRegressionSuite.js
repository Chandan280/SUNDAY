const fs = require('fs');
const path = require('path');

const router = require('./router');
const setupValidator = require('./setupValidator');
const evaluationHarness = require('./v1EvaluationHarness');
const ivyAgent = require('../agents/ivy');
const miloAgent = require('../agents/milo');

const THRESHOLDS_MS = {
    route_social: 25,
    route_communication: 25,
    route_presentation: 25,
    ivy_preview: 400,
    prism_build: 1500,
    setup_validator: 6000,
    evaluation_harness: 2500
};

function ensureSuiteWorkspace() {
    const workspaceDir = process.env.SUNDAY_WORKSPACE_DIR
        || path.join(__dirname, '..', 'Sunday Workspace');
    fs.mkdirSync(workspaceDir, { recursive: true });
    process.env.SUNDAY_WORKSPACE_DIR = workspaceDir;
    return workspaceDir;
}

function now() {
    return Date.now();
}

async function measure(id, fn, threshold) {
    const startedAt = now();
    try {
        const result = await fn();
        const duration = now() - startedAt;
        const resultSucceeded = !(result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'success') && result.success === false);
        return {
            id,
            passed: duration <= threshold && resultSucceeded,
            threshold_ms: threshold,
            latency_ms: duration,
            result
        };
    } catch (error) {
        return {
            id,
            passed: false,
            threshold_ms: threshold,
            latency_ms: now() - startedAt,
            error: error.message
        };
    }
}

class LatencyRegressionSuite {
    constructor() {
        this.reportDir = path.join(__dirname, '..', 'reports');
    }

    async run() {
        ensureSuiteWorkspace();
        const results = [];

        results.push(await measure('route_social', async () => router.detectIntent('good morning'), THRESHOLDS_MS.route_social));
        results.push(await measure('route_communication', async () => router.detectIntent('send a WhatsApp message to Anmol saying hello'), THRESHOLDS_MS.route_communication));
        results.push(await measure('route_presentation', async () => router.detectIntent('create a presentation on ai ethics'), THRESHOLDS_MS.route_presentation));

        results.push(await measure('ivy_preview', async () => ivyAgent.process('send a WhatsApp message to Anmol saying I will be late', {
            inputMode: 'voice'
        }), THRESHOLDS_MS.ivy_preview));

        results.push(await measure('prism_build', async () => miloAgent.process('create a presentation on machine learning for students with 5 slides'), THRESHOLDS_MS.prism_build));
        results.push(await measure('setup_validator', async () => setupValidator.run(), THRESHOLDS_MS.setup_validator));
        results.push(await measure('evaluation_harness', async () => evaluationHarness.run(), THRESHOLDS_MS.evaluation_harness));

        const passed = results.every((item) => item.passed);
        const report = {
            generatedAt: new Date().toISOString(),
            passed,
            thresholds: THRESHOLDS_MS,
            results
        };

        fs.mkdirSync(this.reportDir, { recursive: true });
        fs.writeFileSync(path.join(this.reportDir, 'latency-regression-report.json'), JSON.stringify(report, null, 2), 'utf8');
        fs.writeFileSync(
            path.join(this.reportDir, 'latency-regression-report.md'),
            [
                '# SUNDAY Latency Regression Report',
                '',
                `- Generated: ${report.generatedAt}`,
                `- Passed: ${passed ? 'YES' : 'NO'}`,
                '',
                ...results.map((item) => `- ${item.id}: ${item.passed ? 'PASS' : 'FAIL'} (${item.latency_ms} ms / target ${item.threshold_ms} ms)`)
            ].join('\n'),
            'utf8'
        );

        return report;
    }
}

module.exports = new LatencyRegressionSuite();
