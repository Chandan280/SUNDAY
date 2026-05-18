const assert = require('assert');

const miloAgent = require('../agents/milo');
const rexAgent = require('../agents/rex');
const ivyAgent = require('../agents/ivy');

async function testCompoundAutomationWorkflow() {
    const originalRexProcess = rexAgent.process;
    const originalIvyProcess = ivyAgent.process;

    const emittedEvents = [];

    try {
        rexAgent.process = async (input) => {
            if (/search wikipedia/i.test(input)) {
                return {
                    success: true,
                    agent: 'Rex',
                    action: { type: 'searchInBrowser' },
                    response: 'Opened Wikipedia and searched for dehradun.'
                };
            }

            return {
                success: true,
                agent: 'Rex',
                action: { type: 'openApp' },
                response: 'Opened Pages.'
            };
        };

        ivyAgent.process = async () => ({
            success: true,
            agent: 'Ivy',
            action: {
                type: 'draftEmail',
                recipient: 'chandangosai76@gmail.com'
            },
            response: 'Ivy drafted the email in Mail for chandangosai76@gmail.com. Read it, then say yes send it to send or no dont to cancel.'
        });

        const result = await miloAgent.process(
            'open Pages and write a mail to Chandangosai 76 at the rate gmail dot com saying hello from Sunday and search wikipedia.org for dehradun',
            {
                runtime: {
                    emitEvent: (event, content, details) => {
                        emittedEvents.push({ event, content, details });
                    }
                }
            }
        );

        assert.strictEqual(result.success, true, 'Compound automation should succeed when all delegated steps succeed');
        assert.strictEqual(result.workflow, 'compound_automation');
        assert.strictEqual(result.results.length, 3, 'Compound automation should split into three delegated steps');
        assert.ok(result.pendingEmailConfirmation, 'Compound automation should preserve pending email confirmation');
        assert.strictEqual(result.pendingEmailConfirmation.recipient, 'chandangosai76@gmail.com');
        assert.match(result.response, /The email draft for chandangosai76@gmail.com is ready/i);
        assert.ok(
            emittedEvents.some((entry) => entry.event === 'task_progress' && /handling step 1/i.test(entry.content)),
            'Compound automation should emit visible progress updates'
        );
    } finally {
        rexAgent.process = originalRexProcess;
        ivyAgent.process = originalIvyProcess;
    }
}

async function testCompoundAutomationTracksMultiplePendingConfirmations() {
    const originalRexProcess = rexAgent.process;
    const originalIvyProcess = ivyAgent.process;

    try {
        rexAgent.process = async (input) => {
            if (/delete calculator/i.test(input)) {
                return {
                    success: true,
                    agent: 'Rex',
                    action: { type: 'requestDeleteApp', appName: 'Calculator' },
                    result: { success: true, requiresConfirmation: true, appName: 'Calculator' },
                    response: 'Are you sure you want to delete Calculator? Reply yes to confirm or no to cancel.'
                };
            }

            return {
                success: true,
                agent: 'Rex',
                action: { type: 'openApp', appName: 'Notes' },
                response: 'Opened Notes.'
            };
        };

        ivyAgent.process = async (input) => {
            if (/whatsapp/i.test(input)) {
                return {
                    success: true,
                    agent: 'Ivy',
                    action: { type: 'sendWhatsApp', recipient: 'Anmol' },
                    result: {
                        success: true,
                        requiresConfirmation: true,
                        contact: { displayName: 'Anmol' }
                    },
                    response: 'Ivy is ready to send the WhatsApp message to Anmol. Say yes send it to confirm or no dont to cancel.'
                };
            }

            return {
                success: true,
                agent: 'Ivy',
                action: { type: 'draftEmail', recipient: 'chandangosai76@gmail.com' },
                response: 'Ivy drafted the email in Mail for chandangosai76@gmail.com. Read it, then say yes send it to send or no dont to cancel.'
            };
        };

        const result = await miloAgent.process(
            'delete Calculator app and write a mail to Chandangosai 76 at the rate gmail dot com saying hello from Sunday and send a WhatsApp message to Anmol saying I will be late'
        );

        assert.strictEqual(result.success, true, 'Compound automation should still succeed while collecting approvals');
        assert.strictEqual(result.requiresConfirmation, true, 'Compound automation should surface when follow-up approval is required');
        assert.strictEqual(result.pendingConfirmations.length, 3, 'Compound automation should preserve all pending confirmations');
        assert.strictEqual(result.pendingConfirmations[0].kind, 'delete_app');
        assert.strictEqual(result.pendingConfirmations[1].kind, 'email_send');
        assert.strictEqual(result.pendingConfirmations[2].kind, 'communication_send');
        assert.strictEqual(result.pendingEmailConfirmation.recipient, 'chandangosai76@gmail.com');
        assert.match(result.response, /Deleting Calculator is waiting for approval/i);
        assert.match(result.response, /email draft for chandangosai76@gmail.com is ready/i);
        assert.match(result.response, /WhatsApp message to Anmol is waiting for approval/i);
        assert.match(result.response, /one at a time/i);
    } finally {
        rexAgent.process = originalRexProcess;
        ivyAgent.process = originalIvyProcess;
    }
}

async function testCompoundAutomationResumesQueuedConfirmations() {
    const originalRexProcess = rexAgent.process;
    const originalIvyProcess = ivyAgent.process;

    try {
        rexAgent.process = async (input) => {
            if (/^yes$/i.test(input.trim())) {
                return {
                    success: true,
                    agent: 'Rex',
                    response: 'Deleted Calculator.'
                };
            }

            return {
                success: true,
                agent: 'Rex',
                action: { type: 'requestDeleteApp', appName: 'Calculator' },
                result: { success: true, requiresConfirmation: true, appName: 'Calculator' },
                response: 'Are you sure you want to delete Calculator? Reply yes to confirm or no to cancel.'
            };
        };

        ivyAgent.process = async (input) => {
            if (/^yes$/i.test(input.trim())) {
                return {
                    success: true,
                    agent: 'Ivy',
                    response: 'Ivy sent the email to chandangosai76@gmail.com.'
                };
            }

            return {
                success: true,
                agent: 'Ivy',
                action: { type: 'draftEmail', recipient: 'chandangosai76@gmail.com' },
                response: 'Ivy drafted the email in Mail for chandangosai76@gmail.com. Read it, then say yes send it to send or no dont to cancel.'
            };
        };

        const initial = await miloAgent.process(
            'delete Calculator app and write a mail to Chandangosai 76 at the rate gmail dot com saying hello from Sunday'
        );

        assert.strictEqual(initial.requiresConfirmation, true, 'Initial compound automation should queue confirmations');
        assert.strictEqual(initial.pendingConfirmations.length, 2, 'Initial queue should contain both confirmations');

        const resumed = await miloAgent.process('yes');
        assert.strictEqual(resumed.success, true, 'Milo should resume queued confirmations');
        assert.strictEqual(resumed.workflow, 'compound_automation_resume');
        assert.strictEqual(resumed.requiresConfirmation, true, 'A remaining confirmation should still be surfaced');
        assert.strictEqual(resumed.pendingConfirmations.length, 1, 'The handled confirmation should be removed from the queue');
        assert.match(resumed.response, /Deleted Calculator/i);
        assert.match(resumed.response, /email draft for chandangosai76@gmail.com is ready/i);
    } finally {
        rexAgent.process = originalRexProcess;
        ivyAgent.process = originalIvyProcess;
        miloAgent.pendingCompoundContinuation = null;
    }
}

async function run() {
    await testCompoundAutomationWorkflow();
    await testCompoundAutomationTracksMultiplePendingConfirmations();
    await testCompoundAutomationResumesQueuedConfirmations();
    console.log('Milo compound automation tests passed.');
}

run().catch((error) => {
    console.error('Milo compound automation tests failed:', error);
    process.exit(1);
});
