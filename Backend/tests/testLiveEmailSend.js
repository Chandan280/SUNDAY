const ivyAgent = require('../agents/ivy');

async function run() {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const prompt = `write a mail to chandangosai76@gmail.com saying Sunday live send verification ${timestamp}`;

    console.log('Running live email send verification...');

    const draftResult = await ivyAgent.process(prompt);
    console.log('Draft:', draftResult.success, draftResult.response);
    if (!draftResult.success) {
        process.exit(1);
    }

    const sendResult = await ivyAgent.process('yes send it');
    console.log('Send:', sendResult.success, sendResult.response);
    if (!sendResult.success) {
        process.exit(1);
    }
}

run().catch((error) => {
    console.error('Live email send verification failed:', error);
    process.exit(1);
});
