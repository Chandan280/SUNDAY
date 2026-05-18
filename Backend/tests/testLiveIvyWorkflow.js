const ivyAgent = require('../agents/ivy');

async function run() {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const reminderText = `remind me to Sunday live reminder ${timestamp} tomorrow at 7 pm`;
    const eventText = `create calendar event Sunday live event ${timestamp} tomorrow at 7 pm`;
    const emailText = 'write a mail to chandangosai76@gmail.com saying Sunday live draft check';

    console.log('Running live Ivy workflow test...');

    const reminderResult = await ivyAgent.process(reminderText);
    console.log('Reminder:', reminderResult.success, reminderResult.response);

    const eventResult = await ivyAgent.process(eventText);
    console.log('Calendar:', eventResult.success, eventResult.response);

    const emailDraftResult = await ivyAgent.process(emailText);
    console.log('Email draft:', emailDraftResult.success, emailDraftResult.response);

    const cancelResult = await ivyAgent.process('no dont');
    console.log('Email cancel:', cancelResult.success, cancelResult.response);

    if (!reminderResult.success || !eventResult.success || !emailDraftResult.success || !cancelResult.success) {
        process.exit(1);
    }
}

run().catch((error) => {
    console.error('Live Ivy workflow failed:', error);
    process.exit(1);
});
