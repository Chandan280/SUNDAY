const contactResolver = require('./contactResolver');
const settingsManager = require('./settingsManager');
const iMessageProvider = require('../providers/imessageProvider');
const whatsappProvider = require('../providers/whatsappProvider');

const PROVIDERS = {
    imessage: iMessageProvider,
    whatsapp: whatsappProvider
};

class CommunicationOrchestrator {
    getProvider(channel = '') {
        return PROVIDERS[String(channel || '').trim().toLowerCase()] || null;
    }

    requiresConfirmation(channel, resolution = {}, context = {}) {
        const settings = settingsManager.getSettings();
        const inputMode = String(context.inputMode || 'text').trim().toLowerCase();
        const protectedContact = settingsManager.isProtectedContact(resolution.contact?.displayName || context.contactQuery || '');

        if (protectedContact) {
            return true;
        }

        if (inputMode === 'voice') {
            return settings.confirmation?.voiceMessages !== 'never';
        }

        if (settings.confirmation?.typedMessages === 'exact_only') {
            return !resolution.exact;
        }

        return false;
    }

    async prepareSend({ channel, contactQuery, message, context = {}, skipAvailability = false }) {
        const provider = this.getProvider(channel);
        if (!provider) {
            return {
                success: false,
                error: `Unsupported communication channel: ${channel}.`,
                error_code: 'PROVIDER_NOT_FOUND'
            };
        }

        const resolution = await contactResolver.resolveContact(contactQuery, { channel });
        if (!resolution.success) {
            return resolution;
        }

        if (!skipAvailability) {
            const availability = await provider.checkAvailability({
                debugVisible: settingsManager.getSettings().whatsapp?.debugVisible,
                inputMode: context.inputMode || 'text'
            });
            if (!availability.success) {
                return availability;
            }
        }

        return {
            success: true,
            provider,
            resolution,
            requiresConfirmation: this.requiresConfirmation(channel, resolution, {
                ...context,
                contactQuery
            }),
            channel,
            message
        };
    }

    async send({ channel, contactQuery, message, context = {} }) {
        const initialPreparation = await this.prepareSend({
            channel,
            contactQuery,
            message,
            context,
            skipAvailability: true
        });
        if (!initialPreparation.success) {
            return initialPreparation;
        }

        if (initialPreparation.requiresConfirmation && !context.confirmed) {
            return {
                success: true,
                requiresConfirmation: true,
                channel,
                contact: initialPreparation.resolution.contact,
                message,
                preview: `Ready to send via ${channel} to ${initialPreparation.resolution.contact.displayName || contactQuery}: ${message}`
            };
        }

        const prepared = await this.prepareSend({ channel, contactQuery, message, context });
        if (!prepared.success) {
            return prepared;
        }

        const result = await prepared.provider.sendMessage(prepared.resolution.contact, message, {
            debugVisible: settingsManager.getSettings().whatsapp?.debugVisible,
            taskId: context.taskId,
            emitEvent: context.emitEvent
        });

        const report = prepared.provider.reportResult(result);
        return {
            ...report,
            contact: prepared.resolution.contact,
            channel,
            message,
            requiresConfirmation: false
        };
    }
}

module.exports = new CommunicationOrchestrator();
