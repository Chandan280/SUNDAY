const ivyAgent = require('../agents/ivy');
const { processAgentRequest } = require('../routes/agentRoutes');

async function run() {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const input = `write a mail to chandangosai76@gmail.com saying send-it routing verification ${timestamp}`;

    console.log('Running live send-it routing verification...');

    const draftPayload = await processAgentRequest({
        input,
        context: {}
    });
    console.log('Draft route:', draftPayload.route.agent, draftPayload.result.response);

    const sendPayload = await processAgentRequest({
        input: 'send it',
        context: {}
    });
    console.log('Send route:', sendPayload.route.agent, sendPayload.result.response);

    if (draftPayload.route.agent !== 'ivy' || sendPayload.route.agent !== 'ivy' || sendPayload.result.success === false) {
        process.exit(1);
    }
}

run().catch((error) => {
    console.error('Live send-it routing verification failed:', error);
    process.exit(1);
});
