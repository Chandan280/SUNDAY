const toolManager = require('../tools/toolManager');

class IMessageProvider {
    constructor() {
        this.name = 'imessage';
    }

    async checkAvailability() {
        return { success: true, available: true };
    }

    async openTarget(contact, runtime = {}) {
        if (!contact?.imessageTarget) {
            return {
                success: false,
                error: 'No iMessage route is available for this contact.',
                error_code: 'IMESSAGE_ROUTE_UNAVAILABLE'
            };
        }

        return await toolManager.execute({
            tool: 'mac',
            action: 'openMessagesChat',
            args: { recipient: contact.imessageTarget },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });
    }

    async sendMessage(contact, message, runtime = {}) {
        if (!contact?.imessageTarget) {
            return {
                success: false,
                error: 'No iMessage route is available for this contact.',
                error_code: 'IMESSAGE_ROUTE_UNAVAILABLE'
            };
        }

        const result = await toolManager.execute({
            tool: 'mac',
            action: 'sendIMessage',
            args: {
                recipient: contact.imessageTarget,
                message
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        return {
            success: result.success,
            provider: this.name,
            verification: result.success ? 'messages_script' : null,
            contact,
            message,
            error: result.success ? null : result.message,
            data: result.data,
            rawResult: result
        };
    }

    reportResult(result = {}) {
        if (!result.success) {
            return {
                success: false,
                message: result.error || 'Messages could not send the iMessage.',
                error_code: result.error_code || 'IMESSAGE_SEND_FAILED'
            };
        }

        return {
            success: true,
            message: `iMessage sent to ${result.contact?.displayName || result.contact?.imessageTarget}.`,
            provider: this.name,
            verification: result.verification || 'messages_script'
        };
    }
}

module.exports = new IMessageProvider();
