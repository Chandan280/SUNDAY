const fs = require('fs');
const os = require('os');
const path = require('path');
const router = require('./router');
const prismWorkflow = require('../workflows/prism');
const atlasWorkflow = require('../workflows/atlas');
const ivyAgent = require('../agents/ivy');

class V1EvaluationHarness {
    async run() {
        const report = await this.runScenarios();
        this.saveReport(report);
        return {
            passed: report.summary.failed === 0,
            ...report
        };
    }

    async runScenarios() {
        const scenarios = [
            {
                id: 'social_chat_fast_path',
                input: 'good morning',
                expectedIntent: 'chat'
            },
            {
                id: 'whatsapp_route',
                input: 'send a WhatsApp message to Anmol saying hello',
                expectedIntent: 'communication'
            },
            {
                id: 'imessage_route',
                input: 'send an iMessage to Mom saying I reached',
                expectedIntent: 'communication'
            },
            {
                id: 'atlas_detection',
                input: 'Build a landing page website for Atlas Coffee',
                predicate: () => atlasWorkflow.isWebsiteRequest('Build a landing page website for Atlas Coffee')
            },
            {
                id: 'prism_detection',
                input: 'Create a presentation on machine learning',
                predicate: () => prismWorkflow.isPresentationRequest('Create a presentation on machine learning')
            },
            {
                id: 'email_confirmation',
                input: 'write a mail to hello@example.com saying hello',
                predicate: () => ivyAgent.parseAction('write a mail to hello@example.com saying hello').type === 'draftEmail'
            }
        ];

        const results = [];
        for (const scenario of scenarios) {
            const startedAt = Date.now();
            let passed = false;
            let details = {};
            try {
                if (scenario.expectedIntent) {
                    const intent = router.detectIntent(scenario.input);
                    passed = intent === scenario.expectedIntent;
                    details.intent = intent;
                } else if (scenario.predicate) {
                    passed = Boolean(await scenario.predicate());
                }
            } catch (error) {
                details.error = error.message;
            }

            results.push({
                id: scenario.id,
                input: scenario.input,
                passed,
                latency_ms: Date.now() - startedAt,
                ...details
            });
        }

        const summary = {
            total: results.length,
            passed: results.filter((entry) => entry.passed).length,
            failed: results.filter((entry) => !entry.passed).length,
            timestamp: new Date().toISOString()
        };

        return { summary, results };
    }

    saveReport(report) {
        const reportDir = process.env.SUNDAY_EVAL_REPORT_DIR || path.join(__dirname, '..', 'reports');
        fs.mkdirSync(reportDir, { recursive: true });
        const jsonPath = path.join(reportDir, 'v1-evaluation-report.json');
        const mdPath = path.join(reportDir, 'v1-evaluation-report.md');

        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(mdPath, [
            '# SUNDAY V1 Evaluation Report',
            '',
            `Generated: ${report.summary.timestamp}`,
            `Passed: ${report.summary.passed}/${report.summary.total}`,
            '',
            ...report.results.map((result) => `- ${result.id}: ${result.passed ? 'PASS' : 'FAIL'} (${result.latency_ms} ms)`)
        ].join('\n'));

        return { jsonPath, mdPath };
    }
}

module.exports = new V1EvaluationHarness();
