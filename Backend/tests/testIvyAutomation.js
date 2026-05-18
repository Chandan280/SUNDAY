const assert = require('assert');

const ivyAgent = require('../agents/ivy');
const toolManager = require('../tools/toolManager');
const unifiedAI = require('../core/unifiedAI');
const router = require('../core/router');
const communicationOrchestrator = require('../core/communicationOrchestrator');

function testIntentRouting() {
    assert.strictEqual(
        router.detectIntent('set an alarm for 7 pm'),
        'communication',
        'Alarm commands should route to Ivy'
    );

    assert.strictEqual(
        router.detectIntent('put a reminder at 7 pm'),
        'communication',
        'Reminder commands should route to Ivy'
    );

    assert.strictEqual(
        router.detectIntent('write a mail to chandangosai76@gmail.com saying hello'),
        'communication',
        'Email draft commands should route to Ivy'
    );

    assert.strictEqual(
        router.detectIntent('send a WhatsApp message to Anmol saying hello'),
        'communication',
        'WhatsApp send commands should route to Ivy'
    );

    assert.strictEqual(
        router.detectIntent('send an iMessage to Mom saying I reached'),
        'communication',
        'iMessage send commands should route to Ivy'
    );
}

function testParsing() {
    const emailAction = ivyAgent.parseAction('write a mail to chandangosai76@gmail.com about project update saying please share the files');
    assert.strictEqual(emailAction.type, 'draftEmail');
    assert.strictEqual(emailAction.recipient, 'chandangosai76@gmail.com');
    assert.strictEqual(emailAction.subject, 'project update');
    assert.strictEqual(emailAction.body, 'please share the files');

    const spokenEmailAction = ivyAgent.parseAction('write a mail to Chandangosai 76 at the rate gmail dot com saying hello from Sunday');
    assert.strictEqual(spokenEmailAction.type, 'draftEmail');
    assert.strictEqual(spokenEmailAction.recipient, 'Chandangosai76@gmail.com');
    assert.strictEqual(spokenEmailAction.body, 'hello from Sunday');

    const hybridSpokenEmailAction = ivyAgent.parseAction('Send an email to Arora Lavanya 3568 at the@gmail.com');
    assert.strictEqual(hybridSpokenEmailAction.type, 'draftEmail');
    assert.strictEqual(hybridSpokenEmailAction.recipient, 'AroraLavanya3568@gmail.com');

    const whatsappAction = ivyAgent.parseAction('send a WhatsApp message to Anmol saying I will be late');
    assert.strictEqual(whatsappAction.type, 'sendWhatsApp');
    assert.strictEqual(whatsappAction.recipient, 'Anmol');
    assert.strictEqual(whatsappAction.content, 'I will be late');

    const imessageAction = ivyAgent.parseAction('send an iMessage to Mom saying I reached');
    assert.strictEqual(imessageAction.type, 'sendIMessage');
    assert.strictEqual(imessageAction.recipient, 'Mom');
    assert.strictEqual(imessageAction.content, 'I reached');

    const reminderAction = ivyAgent.parseAction('remind me to call mom at 7 pm');
    assert.strictEqual(reminderAction.type, 'createReminder');
    assert.strictEqual(reminderAction.title, 'call mom');
    assert.ok(reminderAction.due instanceof Date, 'Reminder should include a parsed due date');

    const alarmAction = ivyAgent.parseAction('set an alarm for 7 pm');
    assert.strictEqual(alarmAction.type, 'createAlarm');
    assert.strictEqual(alarmAction.title, 'Alarm');
    assert.ok(alarmAction.due instanceof Date, 'Alarm should include a parsed due date');

    const eventAction = ivyAgent.parseAction('create calendar event team sync tomorrow at 7 pm');
    assert.strictEqual(eventAction.type, 'createEvent');
    assert.strictEqual(eventAction.title, 'team sync');
    assert.ok(eventAction.time instanceof Date, 'Calendar event should include a parsed time');

    ivyAgent.pendingConfirmation = {
        type: 'sendEmail',
        draftId: 'draft_123',
        recipient: 'chandangosai76@gmail.com',
        subject: 'Sunday Greetings',
        expiresAt: Date.now() + 10000
    };

    const confirmAction = ivyAgent.parseAction('yes send it');
    assert.strictEqual(confirmAction.type, 'confirmPendingEmail');

    ivyAgent.pendingConfirmation = {
        type: 'sendEmail',
        draftId: 'draft_123',
        recipient: 'chandangosai76@gmail.com',
        subject: 'Sunday Greetings',
        expiresAt: Date.now() + 10000
    };

    const cancelAction = ivyAgent.parseAction('no dont');
    assert.strictEqual(cancelAction.type, 'cancelPendingEmail');
    ivyAgent.pendingConfirmation = {
        type: 'sendCommunication',
        channel: 'whatsapp',
        recipient: 'Anmol',
        message: 'I will be late',
        expiresAt: Date.now() + 10000
    };

    const confirmCommunicationAction = ivyAgent.parseAction('yes send it');
    assert.strictEqual(confirmCommunicationAction.type, 'confirmPendingCommunication');
    ivyAgent.pendingConfirmation = null;
}

async function testExecution() {
    const originalExecute = toolManager.execute;
    const originalGenerate = unifiedAI.generateResponse;
    const originalCommunicationSend = communicationOrchestrator.send;
    const executed = [];
    let aiCalls = 0;

    try {
        ivyAgent.drafts.clear();
        toolManager.execute = async (request) => {
            executed.push(request);
            return {
                success: true,
                message: 'ok',
                data: request.action === 'createDraftEmail'
                    ? { draftMessageId: '123' }
                    : null
            };
        };
        unifiedAI.generateResponse = async () => {
            aiCalls += 1;
            return {
                success: true,
                response: 'Subject: Quick Note\n\nHello from Sunday.'
            };
        };
        communicationOrchestrator.send = async ({ channel, contactQuery, message, context }) => {
            if (!context.confirmed && channel === 'whatsapp' && context.inputMode === 'voice') {
                return {
                    success: true,
                    requiresConfirmation: true,
                    channel,
                    contact: { displayName: contactQuery }
                };
            }

            return {
                success: true,
                channel,
                contact: { displayName: contactQuery },
                message: `${channel} sent`
            };
        };

        const emailResult = await ivyAgent.process(
            'write a mail to chandangosai76@gmail.com about project update saying please share the files'
        );
        assert.strictEqual(emailResult.success, true, 'Email draft should succeed');
        assert.strictEqual(emailResult.action.type, 'draftEmail');
        assert.strictEqual(executed[0].tool, 'mac');
        assert.strictEqual(executed[0].action, 'createDraftEmail');
        assert.strictEqual(executed[0].args.to, 'chandangosai76@gmail.com');
        assert.strictEqual(executed[0].args.subject, 'project update');
        assert.strictEqual(executed[0].args.body, 'please share the files');
        assert.strictEqual(aiCalls, 0, 'Body-provided email drafts should not call AI');
        assert.ok(emailResult.response.includes('yes send it'), 'Draft response should guide the user to confirm sending');
        assert.ok(ivyAgent.getPendingConfirmation(), 'Drafting an email should create a pending send confirmation');
        assert.match(emailResult.response, /drafted the email in Mail/i);

        const spokenEmailResult = await ivyAgent.process(
            'write a mail to Chandangosai 76 at the rate gmail dot com saying hello from Sunday'
        );
        assert.strictEqual(spokenEmailResult.success, true, 'Spoken email draft should succeed');
        assert.strictEqual(spokenEmailResult.action.type, 'draftEmail');
        assert.strictEqual(executed[1].args.to, 'Chandangosai76@gmail.com');
        assert.strictEqual(executed[1].args.subject, 'Sunday Greetings');
        assert.strictEqual(executed[1].args.body, 'hello from Sunday');
        assert.ok(ivyAgent.getPendingConfirmation(), 'Spoken email drafts should also create a pending send confirmation');

        const hybridSpokenEmailResult = await ivyAgent.process(
            'Send an email to Arora Lavanya 3568 at the@gmail.com'
        );
        assert.strictEqual(hybridSpokenEmailResult.success, true, 'Hybrid spoken/transcribed email draft should succeed');
        assert.strictEqual(hybridSpokenEmailResult.action.type, 'draftEmail');
        assert.strictEqual(executed[2].args.to, 'AroraLavanya3568@gmail.com');
        assert.strictEqual(executed[2].args.subject, 'Quick Note');
        assert.strictEqual(executed[2].args.body, 'Hello from Sunday.');

        const confirmSendResult = await ivyAgent.process('yes send it');
        assert.strictEqual(confirmSendResult.success, true, 'Confirmed send should succeed');
        assert.strictEqual(confirmSendResult.action.type, 'confirmPendingEmail');
        assert.strictEqual(executed[3].action, 'sendDraftEmail');
        assert.strictEqual(executed[3].args.to, 'AroraLavanya3568@gmail.com');
        assert.strictEqual(ivyAgent.getPendingConfirmation(), null, 'Pending confirmation should clear after sending');
        assert.match(confirmSendResult.response, /sent the email/i);

        const cancelDraftResult = await ivyAgent.process('write a mail to chandangosai76@gmail.com saying hello again');
        assert.strictEqual(cancelDraftResult.success, true, 'Second draft should succeed');
        assert.ok(ivyAgent.getPendingConfirmation(), 'Second draft should recreate pending confirmation');

        const cancelSendResult = await ivyAgent.process('no dont');
        assert.strictEqual(cancelSendResult.success, true, 'Cancelled send should succeed');
        assert.strictEqual(cancelSendResult.action.type, 'cancelPendingEmail');
        assert.strictEqual(ivyAgent.getPendingConfirmation(), null, 'Pending confirmation should clear after cancellation');
        assert.strictEqual(cancelSendResult.response, `Okay, I won't send that email.`);

        const reminderResult = await ivyAgent.process('remind me to call mom at 7 pm');
        assert.strictEqual(reminderResult.success, true, 'Reminder should succeed');
        assert.strictEqual(reminderResult.action.type, 'createReminder');
        assert.strictEqual(executed[5].action, 'createReminder');
        assert.strictEqual(executed[5].args.name, 'call mom');
        assert.match(executed[5].args.dueDate, /^\d{4}-\d{2}-\d{2}T/, 'Reminder should pass an ISO timestamp');

        const alarmResult = await ivyAgent.process('set an alarm for 7 pm');
        assert.strictEqual(alarmResult.success, true, 'Alarm should succeed');
        assert.strictEqual(alarmResult.action.type, 'createAlarm');
        assert.strictEqual(executed[6].action, 'createReminder');
        assert.strictEqual(executed[6].args.name, 'Alarm');
        assert.match(executed[6].args.dueDate, /^\d{4}-\d{2}-\d{2}T/, 'Alarm should pass an ISO timestamp');

        const eventResult = await ivyAgent.process('create calendar event team sync tomorrow at 7 pm');
        assert.strictEqual(eventResult.success, true, 'Calendar event should succeed');
        assert.strictEqual(eventResult.action.type, 'createEvent');
        assert.strictEqual(executed[7].action, 'createCalendarEvent');
        assert.strictEqual(executed[7].args.summary, 'team sync');
        assert.match(executed[7].args.startDate, /^\d{4}-\d{2}-\d{2}T/, 'Calendar should pass an ISO timestamp');
        assert.match(eventResult.response, /added the calendar event/i);

        const whatsappPreview = await ivyAgent.process('send a WhatsApp message to Anmol saying I will be late', {
            inputMode: 'voice'
        });
        assert.strictEqual(whatsappPreview.success, true, 'Voice WhatsApp send should create a confirmation preview');
        assert.strictEqual(whatsappPreview.action.type, 'sendWhatsApp');
        assert.ok(whatsappPreview.response.includes('yes send it'), 'WhatsApp preview should request confirmation');
        assert.ok(ivyAgent.getPendingConfirmation(), 'WhatsApp preview should create a pending communication confirmation');

        const whatsappConfirmed = await ivyAgent.process('yes send it', { inputMode: 'voice' });
        assert.strictEqual(whatsappConfirmed.success, true, 'Confirmed WhatsApp send should succeed');
        assert.strictEqual(whatsappConfirmed.action.type, 'confirmPendingCommunication');
        assert.match(whatsappConfirmed.response, /whatsapp/i);

        const imessageTyped = await ivyAgent.process('send an iMessage to Mom saying I reached');
        assert.strictEqual(imessageTyped.success, true, 'Typed iMessage send should succeed immediately');
        assert.strictEqual(imessageTyped.action.type, 'sendIMessage');
        assert.match(imessageTyped.response, /imessage/i);
    } finally {
        toolManager.execute = originalExecute;
        unifiedAI.generateResponse = originalGenerate;
        communicationOrchestrator.send = originalCommunicationSend;
    }
}

async function run() {
    testIntentRouting();
    testParsing();
    await testExecution();
    console.log('Ivy automation tests passed.');
}

run().catch((error) => {
    console.error('Ivy automation tests failed:', error);
    process.exit(1);
});
