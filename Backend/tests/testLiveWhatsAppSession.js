const whatsappProvider = require('../providers/whatsappProvider');
const settingsManager = require('../core/settingsManager');

async function pollForLogin(timeoutMs = 120000) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
        const status = await whatsappProvider.checkAvailability({ debugVisible: true, keepOpen: true });
        console.log('WhatsApp status:', status.available, status.error || 'ready');
        if (status.success && status.available) {
            return status;
        }
        await new Promise((resolve) => setTimeout(resolve, 4000));
    }
    return {
        success: false,
        available: false,
        error: 'Timed out waiting for WhatsApp Web login.'
    };
}

async function run() {
    console.log('Opening WhatsApp Web for live session validation...');
    const previousSettings = settingsManager.getSettings();
    settingsManager.updateSettings({
        whatsapp: {
            ...previousSettings.whatsapp,
            debugVisible: true
        }
    });

    try {
        const result = await pollForLogin();
        console.log(JSON.stringify(result, null, 2));

        if (!result.success) {
            process.exit(1);
        }
    } finally {
        settingsManager.updateSettings({
            whatsapp: {
                ...previousSettings.whatsapp,
                debugVisible: previousSettings.whatsapp?.debugVisible || false
            }
        });
        await whatsappProvider.closeContext().catch(() => {});
    }
}

run().catch((error) => {
    console.error('WhatsApp live session validation failed:', error);
    process.exit(1);
});
