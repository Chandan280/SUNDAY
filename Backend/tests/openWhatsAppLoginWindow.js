const settingsManager = require('../core/settingsManager');
const whatsappProvider = require('../providers/whatsappProvider');

async function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run() {
    console.log('Opening SUNDAY WhatsApp login window...');
    const previousSettings = settingsManager.getSettings();

    settingsManager.updateSettings({
        whatsapp: {
            ...previousSettings.whatsapp,
            debugVisible: true
        }
    });

    let ready = false;

    try {
        for (let attempt = 0; attempt < 180; attempt += 1) {
            const status = await whatsappProvider.checkAvailability({
                debugVisible: true,
                keepOpen: true
            });

            console.log('WhatsApp status:', status.available, status.error || 'ready');

            if (status.success && status.available) {
                ready = true;
                console.log('SUNDAY WhatsApp profile is logged in and ready.');
                break;
            }

            await sleep(4000);
        }

        if (!ready) {
            console.error('Timed out waiting for WhatsApp login in the SUNDAY profile.');
            process.exitCode = 1;
            return;
        }

        // Keep the process alive until the caller stops it, so the browser
        // stays attached to the exact SUNDAY automation profile during login.
        await new Promise(() => {});
    } finally {
        settingsManager.updateSettings({
            whatsapp: {
                ...previousSettings.whatsapp,
                debugVisible: previousSettings.whatsapp?.debugVisible || false
            }
        });
    }
}

run().catch((error) => {
    console.error('WhatsApp login helper failed:', error);
    process.exit(1);
});
