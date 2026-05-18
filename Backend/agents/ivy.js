// Ivy Agent - Communication agent (drafts only, never auto-sends)
const unifiedAI = require('../core/unifiedAI');
const actionLogger = require('../logs/actionLogger');
const toolManager = require('../tools/toolManager');
const communicationOrchestrator = require('../core/communicationOrchestrator');

class IvyAgent {
    constructor() {
        this.name = 'Ivy';
        this.model = 'qwen3:4b';
        this.drafts = new Map();
        this.pendingConfirmation = null;
        this.lastAction = null;
        this.lastResult = null;
    }

    /**
     * Guard: detect self-contradicting inputs where the user starts an action
     * then cancels it mid-sentence ("set alarm but actually no don't").
     */
    checkNegation(input) {
        const lower = String(input || '').trim().toLowerCase();
        const ACTION_THEN_NEGATE = /\b(set|create|send|remind|schedule|draft|write)\b.*\b(but\s+(?:actually\s+)?no|don'?t|cancel|nevermind|never\s*mind|stop|forget\s+(?:it|that)|actually\s+no)\b/i;

        if (ACTION_THEN_NEGATE.test(lower)) {
            return {
                success: true,
                agent: this.name,
                response: `It sounds like you changed your mind. I haven't done anything. Just let me know if you'd like me to proceed.`,
                finalResponse: `It sounds like you changed your mind. I haven't done anything. Just let me know if you'd like me to proceed.`,
                clarification: true
            };
        }

        return null;
    }

    /**
     * Guard: detect vague/ambiguous reminders and alarms.
     * Catches inputs where the subject is a pronoun and no time is given.
     */
    checkAmbiguity(input) {
        const lower = String(input || '').trim().toLowerCase();

        // Check for vague reminder/alarm subjects
        if (/\b(remind me|reminder|alarm)\b/i.test(lower)) {
            const VAGUE_SUBJECTS = /\b(that thing|the thing|something|it|that|stuff|things)\b/i;
            const HAS_SPECIFIC_CONTENT = /\b(call|buy|pick up|meet|send|submit|finish|pay|clean|cook|check|book|doctor|dentist|gym|class|interview|flight)\b/i;

            if (VAGUE_SUBJECTS.test(lower) && !HAS_SPECIFIC_CONTENT.test(lower)) {
                return {
                    success: true,
                    agent: this.name,
                    response: `I'd love to set that reminder, but could you tell me what specifically you'd like to be reminded about, and when?`,
                    finalResponse: `I'd love to set that reminder, but could you tell me what specifically you'd like to be reminded about, and when?`,
                    clarification: true
                };
            }
        }

        return null;
    }

    async process(input, context = {}) {
        actionLogger.logAction('ivy_process', { inputLength: input.length }, 'pending');
        
        try {
            this.activeModel = context.preferredModel || this.model;

            // Guard: detect negation/cancellation mid-sentence
            const negationCheck = this.checkNegation(input);
            if (negationCheck) {
                return negationCheck;
            }

            // Guard: detect vague/ambiguous content
            const ambiguityCheck = this.checkAmbiguity(input);
            if (ambiguityCheck) {
                return ambiguityCheck;
            }

            const action = this.parseAction(input);
            const runtime = context.runtime || {};
            const fastPreview = this.buildFastPreview(action);
            this.emitRuntimeProgress(runtime, fastPreview, {
                verified_start: true,
                latency_class: 'fast'
            });
            const result = await this.executeAction(action, context);
            const success = result?.success !== false;
            const response = this.buildResponse(action, result);

            // Store successful action for follow-up context (alarm, reminder, event updates)
            if (success && ['createReminder', 'createAlarm', 'createEvent'].includes(action.type)) {
                this.lastAction = { ...action };
                this.lastResult = { ...result };
            }

            actionLogger.logAction('ivy_process', { actionType: action.type }, success ? 'success' : 'failed');

            return {
                success,
                agent: this.name,
                action: action,
                result: result,
                response,
                finalResponse: response,
                fastPreview,
                verifiedStart: true
            };
            
        } catch (error) {
            actionLogger.logError(error, { input });
            return {
                success: false,
                agent: this.name,
                error: error.message
            };
        }
    }

    parseAction(input) {
        // Guard: detect negation/cancellation mid-sentence before parsing
        const negationCheck = this.checkNegation(input);
        if (negationCheck) {
            return { type: 'ambiguous', negated: true, needsClarification: true };
        }

        const normalizedInput = String(input || '').trim();
        const lowerInput = normalizedInput.toLowerCase();

        // Follow-up modification: detect "change it to 8", "no change it to 8am", "make it 8"
        // after a previous reminder/alarm/event was created
        const followUpModifyMatch = normalizedInput.match(
            /^(?:no\s*,?\s*)?(?:change|update|modify|make)\s+(?:it|that|the\s+(?:alarm|reminder|event))\s+(?:to\s+)?(.+)$/i
        );
        if (followUpModifyMatch && this.lastAction && ['createReminder', 'createAlarm', 'createEvent'].includes(this.lastAction.type)) {
            const newTimeText = followUpModifyMatch[1];
            let newDateTime = this.extractDateTime(newTimeText);
            // Fallback: bare number like "8" → default to am, or carry over previous meridiem
            if (!newDateTime && /^\d{1,2}$/.test(newTimeText.trim())) {
                const hour = parseInt(newTimeText.trim(), 10);
                const now = new Date();
                const baseDate = new Date(now);
                // Try to carry over am/pm from previous action's due date
                let usePm = false;
                if (this.lastAction.due instanceof Date) {
                    const prevHour = this.lastAction.due.getHours();
                    usePm = prevHour >= 12;
                }
                baseDate.setHours(usePm && hour < 12 ? hour + 12 : hour, 0, 0, 0);
                if (baseDate.getTime() <= now.getTime()) {
                    baseDate.setDate(baseDate.getDate() + 1);
                }
                newDateTime = { date: baseDate, matchedText: newTimeText.trim() };
            }
            if (newDateTime) {
                const actionType = this.lastAction.type;
                const title = this.lastAction.title || 'Updated reminder';
                return {
                    type: actionType,
                    title: title,
                    due: newDateTime.date,
                    isFollowUp: true,
                    followUpType: 'update',
                    previousDue: this.lastAction.due
                };
            }
        }

        const extractedDateTime = this.extractDateTime(normalizedInput);
        const normalizedEmailInput = this.normalizeSpokenEmailText(normalizedInput);
        const extractedRecipientEmail = this.extractEmailAddress(normalizedEmailInput);
        const pendingConfirmation = this.getPendingConfirmation();

        if (pendingConfirmation) {
            if (this.isAffirmativeConfirmation(normalizedInput)) {
                return pendingConfirmation.type === 'sendCommunication'
                    ? {
                        type: 'confirmPendingCommunication',
                        confirmation: pendingConfirmation
                    }
                    : {
                        type: 'confirmPendingEmail',
                        confirmation: pendingConfirmation
                    };
            }

            if (this.isNegativeConfirmation(normalizedInput)) {
                return pendingConfirmation.type === 'sendCommunication'
                    ? {
                        type: 'cancelPendingCommunication',
                        confirmation: pendingConfirmation
                    }
                    : {
                        type: 'cancelPendingEmail',
                        confirmation: pendingConfirmation
                    };
            }
        }

        const communicationAction = this.parseCommunicationAction(normalizedInput);
        if (communicationAction) {
            return communicationAction;
        }
        
        // Draft email
        if (/\b(send|write|draft|compose)\b/.test(lowerInput) && /\b(mail|email)\b/.test(lowerInput)) {
            const match = normalizedEmailInput.match(/(?:send|write|draft|compose)\s+(?:an?\s+)?(?:mail|email)\s+(?:to\s+)?(.+?)(?:\s+(?:about|regarding|subject)\s+(.+?))?(?:\s+(?:saying|that says|body|message|:)\s+(.+))?$/i);
            const rawRecipient = match
                ? match[1].trim()
                : normalizedEmailInput.replace(/(?:send|write|draft|compose)\s+(?:an?\s+)?(?:mail|email)\s+(?:to\s+)?/i, '').trim();
            return {
                type: 'draftEmail',
                recipient: this.extractEmailAddress(rawRecipient) || rawRecipient,
                subject: match && match[2] ? match[2].trim() : null,
                body: match && match[3] ? match[3].trim() : null
            };
        }

        if (/\bemail\s+.+@.+\b/i.test(normalizedEmailInput) || extractedRecipientEmail) {
            const recipientMatch = extractedRecipientEmail || this.extractEmailAddress(normalizedEmailInput);
            return {
                type: 'draftEmail',
                recipient: recipientMatch || null,
                subject: null,
                body: normalizedEmailInput.replace(/\bemail\b/i, '').replace(recipientMatch || '', '').trim() || null
            };
        }
        
        // Create reminder
        if (/\b(reminder|remind me)\b/i.test(normalizedInput)) {
            const reminderBody = normalizedInput
                .replace(/^(?:create|set|put|add)\s+(?:a\s+)?reminder\b/i, '')
                .replace(/^remind me\b/i, '')
                .trim();
            return {
                type: 'createReminder',
                title: this.cleanTaskTitle(reminderBody || normalizedInput, extractedDateTime?.matchedText),
                due: extractedDateTime?.date || null
            };
        }

        if (/\b(set|create|add)\b/i.test(normalizedInput) && /\balarm\b/i.test(normalizedInput)) {
            const alarmBody = normalizedInput
                .replace(/^(?:set|create|add)\s+(?:an?\s+)?alarm\b/i, '')
                .trim();
            const alarmTitle = this.cleanTaskTitle(alarmBody || 'Alarm', extractedDateTime?.matchedText, 'Alarm');
            return {
                type: 'createAlarm',
                title: alarmTitle || 'Alarm',
                due: extractedDateTime?.date || this.extractDateTime(alarmBody || normalizedInput)?.date || null
            };
        }
        
        // Create calendar event
        if (/\b(calendar|event|schedule)\b/i.test(normalizedInput)) {
            const eventBody = normalizedInput
                .replace(/^(?:create|add|schedule|put)\s+(?:a\s+)?(?:calendar\s+)?event\b/i, '')
                .replace(/^(?:create|add|schedule|put)\s+/i, '')
                .trim();
            return {
                type: 'createEvent',
                title: this.cleanTaskTitle(eventBody || normalizedInput, extractedDateTime?.matchedText, 'Sunday Event'),
                time: extractedDateTime?.date || null
            };
        }
        
        // Default: treat as message draft
        return {
            type: 'draftMessage',
            recipient: 'Unknown',
            content: input
        };
    }

    async executeAction(action, runtime = {}) {
        const runtimeContext = runtime.runtime || runtime;
        switch (action.type) {
            case 'confirmPendingEmail':
                return await this.confirmPendingEmail(action.confirmation, runtimeContext);
            case 'cancelPendingEmail':
                return this.cancelPendingEmail(action.confirmation);
            case 'confirmPendingCommunication':
                return await this.confirmPendingCommunication(action.confirmation, runtime);
            case 'cancelPendingCommunication':
                return this.cancelPendingCommunication(action.confirmation);
            case 'sendIMessage':
                return await this.sendCommunication('imessage', action.recipient, action.content, runtime);
            case 'sendWhatsApp':
                return await this.sendCommunication('whatsapp', action.recipient, action.content, runtime);
            case 'draftMessage':
                return await this.draftMessage(action.recipient, action.content);
            case 'draftEmail':
                return await this.draftEmail(action.recipient, action.subject, action.body, runtimeContext);
            case 'createReminder':
                return await this.createReminder(action.title, action.due, runtimeContext);
            case 'createAlarm':
                return await this.createAlarm(action.title, action.due, runtimeContext);
            case 'createEvent':
                return await this.createEvent(action.title, action.time, runtimeContext);
            default:
                return { success: false, error: 'Unknown action type' };
        }
    }

    emitRuntimeProgress(runtime = {}, content = '', details = {}) {
        if (typeof runtime.emitEvent !== 'function') {
            return;
        }

        runtime.emitEvent('task_progress', content, {
            agent: this.name.toLowerCase(),
            ...details
        });
    }

    parseCommunicationAction(input = '') {
        const normalized = String(input || '').trim();
        const lower = normalized.toLowerCase();
        const extractPayload = (match, recipientIndex = 1, messageIndex = 2) => ({
            recipient: match?.[recipientIndex]?.trim() || null,
            content: match?.[messageIndex]?.trim() || null
        });

        if (/\b(whatsapp)\b/i.test(normalized)) {
            let match = normalized.match(/send\s+(?:a\s+)?whatsapp\s+(?:message\s+)?to\s+(.+?)(?:\s+(?:saying|that says|:)\s+(.+))?$/i);
            if (!match) {
                match = normalized.match(/message\s+(.+?)\s+on\s+whatsapp(?:\s+(?:saying|that says|:)\s+(.+))?$/i);
            }
            if (!match) {
                match = normalized.match(/whatsapp\s+(.+?)(?:\s+(?:saying|that says|:)\s+(.+))$/i);
            }
            if (match) {
                const payload = extractPayload(match);
                return {
                    type: 'sendWhatsApp',
                    recipient: payload.recipient,
                    content: payload.content
                };
            }
        }

        if (/\b(imessage|text)\b/i.test(lower) && /\b(send|message|text)\b/i.test(lower)) {
            let match = normalized.match(/send\s+(?:an?\s+)?(?:imessage|text|message)\s+(?:to\s+)?(.+?)(?:\s+(?:saying|that says|:)\s+(.+))?$/i);
            if (!match) {
                match = normalized.match(/(?:message|text)\s+(.+?)\s+on\s+imessage(?:\s+(?:saying|that says|:)\s+(.+))?$/i);
            }
            if (match) {
                const payload = extractPayload(match);
                return {
                    type: 'sendIMessage',
                    recipient: payload.recipient,
                    content: payload.content
                };
            }
        }

        return null;
    }

    getPendingConfirmation() {
        if (!this.pendingConfirmation) {
            return null;
        }

        if (this.pendingConfirmation.expiresAt <= Date.now()) {
            this.pendingConfirmation = null;
            return null;
        }

        return this.pendingConfirmation;
    }

    clearPendingConfirmation() {
        this.pendingConfirmation = null;
    }

    isAffirmativeConfirmation(input = '') {
        return /^\s*(yes|yeah|yep|confirm|approved?|go ahead|do it|send it|yes send it|okay|ok|sure)\b/i.test(input.trim());
    }

    isNegativeConfirmation(input = '') {
        return /^\s*(no|nope|cancel|stop|don't|do not|no dont|no don't)\b/i.test(input.trim());
    }

    async sendCommunication(channel, recipient, content, context = {}) {
        const runtime = context.runtime || {};
        const message = String(content || '').trim();
        if (!recipient || !message) {
            return {
                success: false,
                error: 'Both a recipient and a message are required.'
            };
        }

        const channelLabel = channel === 'whatsapp' ? 'WhatsApp' : 'iMessage';
        this.emitRuntimeProgress(runtime, `Ivy is preparing the ${channelLabel} send.`, {
            phase: 'preparing',
            channel
        });

        const result = await communicationOrchestrator.send({
            channel,
            contactQuery: recipient,
            message,
            context: {
                inputMode: context.inputMode || 'text',
                confirmed: Boolean(context.confirmed),
                taskId: runtime.taskId,
                emitEvent: runtime.emitEvent
            }
        });

        if (result.requiresConfirmation) {
            this.pendingConfirmation = {
                type: 'sendCommunication',
                channel,
                recipient,
                message,
                contact: result.contact,
                createdAt: Date.now(),
                expiresAt: Date.now() + 10 * 60 * 1000
            };
        } else if (result.success) {
            this.clearPendingConfirmation();
        }

        return result;
    }

    async confirmPendingCommunication(confirmation, context = {}) {
        const activeConfirmation = this.getPendingConfirmation() || confirmation;
        if (!activeConfirmation || activeConfirmation.type !== 'sendCommunication') {
            return {
                success: false,
                error: 'There is no pending message to send.'
            };
        }

        return await this.sendCommunication(
            activeConfirmation.channel,
            activeConfirmation.contact?.displayName || activeConfirmation.recipient,
            activeConfirmation.message,
            {
                ...context,
                confirmed: true
            }
        );
    }

    cancelPendingCommunication(confirmation) {
        const activeConfirmation = this.getPendingConfirmation() || confirmation;
        if (!activeConfirmation || activeConfirmation.type !== 'sendCommunication') {
            return {
                success: false,
                error: 'There is no pending message to cancel.'
            };
        }

        this.clearPendingConfirmation();
        return {
            success: true,
            cancelled: true,
            channel: activeConfirmation.channel,
            recipient: activeConfirmation.recipient,
            message: 'Communication send cancelled.'
        };
    }

    async draftMessage(recipient, content) {
        let finalContent = content;
        
        // If no content provided, ask AI to generate it based on context
        if (!content) {
            const prompt = `Draft a friendly message to ${recipient}. Keep it concise and natural.`;
            const response = await unifiedAI.generateResponse(this.activeModel || this.model, prompt, {
                temperature: 0.7,
                purpose: 'communication_drafting',
                allowCloudFallback: false,
                localOnly: true
            });
            
            if (response.success) {
                finalContent = response.response;
            } else {
                finalContent = 'Message content could not be generated.';
            }
        }
        
        const draftId = this.generateDraftId();
        const draft = {
            id: draftId,
            type: 'message',
            recipient,
            content: finalContent,
            createdAt: new Date().toISOString(),
            status: 'draft'
        };
        
        this.drafts.set(draftId, draft);
        
        return {
            success: true,
            draftId,
            draft: draft,
            note: 'Draft created. Review before sending.'
        };
    }

    async draftEmail(recipient, subject, body, runtime = {}) {
        const normalizedRecipient = this.extractEmailAddress(this.normalizeSpokenEmailText(recipient || '')) || recipient;
        let finalSubject = subject ? subject.trim() : null;
        let finalBody = body ? body.trim() : null;

        if (!normalizedRecipient) {
            return {
                success: false,
                error: 'No email recipient was found.'
            };
        }

        if (finalBody && !finalSubject) {
            finalSubject = this.buildDefaultEmailSubject(finalBody);
        } else if (finalSubject && !finalBody) {
            finalBody = this.buildDefaultEmailBody(finalSubject);
        } else if (!finalSubject && !finalBody) {
            this.emitRuntimeProgress(runtime, 'Ivy is preparing the email draft.', {
                phase: 'drafting'
            });
            const prompt = `Draft a short professional email to ${normalizedRecipient}. Return only two sections in plain text:
Subject: <subject line>

<email body>`;
            const response = await unifiedAI.generateResponse(this.activeModel || this.model, prompt, {
                temperature: 0.4,
                purpose: 'communication_drafting',
                allowCloudFallback: false,
                localOnly: true
            });
            
            if (response.success) {
                const emailContent = this.parseEmailContent(response.response);
                finalSubject = emailContent.subject || 'Sunday Greetings';
                finalBody = emailContent.body || 'Hello from Sunday.';
            }
        }

        finalSubject = finalSubject || 'Sunday Greetings';
        finalBody = finalBody || 'Hello from Sunday.';
        
        const draftId = this.generateDraftId();
        const draft = {
            id: draftId,
            type: 'email',
            recipient: normalizedRecipient,
            subject: finalSubject,
            body: finalBody,
            createdAt: new Date().toISOString(),
            status: 'draft'
        };
        
        this.drafts.set(draftId, draft);

        this.emitRuntimeProgress(runtime, 'Ivy is opening the email draft in Mail.', {
            phase: 'opening'
        });

        const toolResult = await toolManager.execute({
            tool: 'mac',
            action: 'createDraftEmail',
            args: {
                to: normalizedRecipient,
                subject: finalSubject || 'No Subject',
                body: finalBody || ''
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        if (toolResult.success) {
            draft.mailDraftId = toolResult.data?.draftMessageId || null;
            draft.status = 'awaiting_send_confirmation';
            this.pendingConfirmation = {
                type: 'sendEmail',
                draftId,
                recipient: normalizedRecipient,
                subject: finalSubject,
                body: finalBody,
                mailDraftId: toolResult.data?.draftMessageId || null,
                createdAt: Date.now(),
                expiresAt: Date.now() + 10 * 60 * 1000
            };
        }

        return {
            success: toolResult.success,
            draftId,
            draft: draft,
            message: toolResult.success
                ? 'Email draft created in Mail.'
                : (toolResult.message || toolResult.error || 'Failed to create email draft.')
        };
    }

    async confirmPendingEmail(confirmation, runtime = {}) {
        const activeConfirmation = this.getPendingConfirmation() || confirmation;
        if (!activeConfirmation || activeConfirmation.type !== 'sendEmail') {
            return {
                success: false,
                error: 'There is no pending email to send.'
            };
        }

        this.emitRuntimeProgress(runtime, 'Ivy is sending the email now.', {
            phase: 'sending'
        });

        const toolResult = await toolManager.execute({
            tool: 'mac',
            action: 'sendDraftEmail',
            args: {
                draftMessageId: activeConfirmation.mailDraftId,
                to: activeConfirmation.recipient,
                subject: activeConfirmation.subject
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        if (toolResult.success) {
            const draft = this.getDraft(activeConfirmation.draftId);
            if (draft) {
                draft.status = 'sent';
                draft.sentAt = new Date().toISOString();
            }
            this.clearPendingConfirmation();
        }

        return {
            success: toolResult.success,
            draft: this.getDraft(activeConfirmation.draftId),
            recipient: activeConfirmation.recipient,
            message: toolResult.success
                ? 'Email sent from Mail.'
                : (toolResult.message || toolResult.error || 'Failed to send email.')
        };
    }

    cancelPendingEmail(confirmation) {
        const activeConfirmation = this.getPendingConfirmation() || confirmation;
        if (!activeConfirmation || activeConfirmation.type !== 'sendEmail') {
            return {
                success: false,
                error: 'There is no pending email to cancel.'
            };
        }

        const draft = this.getDraft(activeConfirmation.draftId);
        if (draft) {
            draft.status = 'cancelled';
            draft.cancelledAt = new Date().toISOString();
        }

        this.clearPendingConfirmation();
        return {
            success: true,
            cancelled: true,
            draft,
            recipient: activeConfirmation.recipient,
            message: 'Email send cancelled.'
        };
    }

    async createReminder(title, due, runtime = {}) {
        this.emitRuntimeProgress(runtime, 'Ivy is creating the reminder.', {
            phase: 'creating'
        });

        const draftId = this.generateDraftId();
        const draft = {
            id: draftId,
            type: 'reminder',
            title,
            due: due || null,
            createdAt: new Date().toISOString(),
            status: 'created'
        };
        
        this.drafts.set(draftId, draft);

        const toolResult = await toolManager.execute({
            tool: 'mac',
            action: 'createReminder',
            args: {
                name: title,
                dueDate: due ? due.toISOString() : null
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        return {
            success: toolResult.success,
            draftId,
            draft,
            message: toolResult.success
                ? 'Reminder created in Reminders.'
                : (toolResult.message || toolResult.error || 'Failed to create reminder.')
        };
    }

    async createAlarm(title, due, runtime = {}) {
        const alarmDate = due || this.getDefaultScheduledDate(60);
        return await this.createReminder(title || 'Alarm', alarmDate, runtime);
    }

    async createEvent(title, time, runtime = {}) {
        const scheduledTime = time || this.getDefaultScheduledDate(60);
        this.emitRuntimeProgress(runtime, 'Ivy is adding the calendar event.', {
            phase: 'creating'
        });

        const draftId = this.generateDraftId();
        const draft = {
            id: draftId,
            type: 'event',
            title,
            time: scheduledTime,
            createdAt: new Date().toISOString(),
            status: 'created'
        };
        
        this.drafts.set(draftId, draft);

        const toolResult = await toolManager.execute({
            tool: 'mac',
            action: 'createCalendarEvent',
            args: {
                summary: title,
                startDate: scheduledTime.toISOString(),
                duration: 30
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: { max_attempts: 1 },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        return {
            success: toolResult.success,
            draftId,
            draft,
            message: toolResult.success
                ? 'Calendar event created.'
                : (toolResult.message || toolResult.error || 'Failed to create calendar event.')
        };
    }

    buildResponse(action, result = {}) {
        const success = result?.success !== false;
        if (!success) {
            return `I couldn't complete that communication task: ${result.error || result.message || 'Unknown error'}.`;
        }

        switch (action.type) {
            case 'sendIMessage':
                if (result.requiresConfirmation) {
                    return `Ivy is ready to send the iMessage to ${result.contact?.displayName || action.recipient}. Say yes send it to confirm or no dont to cancel.`;
                }
                return result.message || `Ivy sent the iMessage to ${result.contact?.displayName || action.recipient}.`;
            case 'sendWhatsApp':
                if (result.requiresConfirmation) {
                    return `Ivy is ready to send the WhatsApp message to ${result.contact?.displayName || action.recipient}. Say yes send it to confirm or no dont to cancel.`;
                }
                return result.message || `Ivy sent the WhatsApp message to ${result.contact?.displayName || action.recipient}.`;
            case 'draftEmail':
                return `Ivy drafted the email in Mail for ${action.recipient}. Read it, then say yes send it to send or no dont to cancel.`;
            case 'confirmPendingEmail':
                return `Ivy sent the email to ${result.recipient || action.confirmation?.recipient}.`;
            case 'cancelPendingEmail':
                return `Okay, I won't send that email.`;
            case 'confirmPendingCommunication':
                return result.message || `Ivy sent the ${action.confirmation?.channel || 'message'} to ${result.contact?.displayName || action.confirmation?.recipient}.`;
            case 'cancelPendingCommunication':
                return `Okay, I won't send that ${action.confirmation?.channel || 'message'}.`;
            case 'createReminder':
                return `Ivy created the reminder${result.draft?.title ? ` "${result.draft.title}"` : ''}.`;
            case 'createAlarm':
                return `Ivy set the alarm reminder for you.`;
            case 'createEvent':
                return `Ivy added the calendar event${result.draft?.title ? ` "${result.draft.title}"` : ''}.`;
            case 'draftMessage':
                return `Ivy drafted the message for ${action.recipient}.`;
            default:
                return result.message || 'Completed the communication task.';
        }
    }

    buildFastPreview(action = {}) {
        switch (action.type) {
            case 'sendIMessage':
                return `Ivy is preparing the iMessage for ${action.recipient || 'that contact'}.`;
            case 'sendWhatsApp':
                return `Ivy is preparing the WhatsApp message for ${action.recipient || 'that contact'}.`;
            case 'draftEmail':
                return `Ivy is drafting the email for ${action.recipient || 'that recipient'}.`;
            case 'confirmPendingEmail':
            case 'confirmPendingCommunication':
                return 'Ivy is sending that now.';
            case 'createReminder':
                return `Ivy is creating the reminder${action.title ? ` "${action.title}"` : ''}.`;
            case 'createAlarm':
                return 'Ivy is setting the alarm.';
            case 'createEvent':
                return `Ivy is adding the calendar event${action.title ? ` "${action.title}"` : ''}.`;
            case 'draftMessage':
                return `Ivy is drafting the message for ${action.recipient || 'that contact'}.`;
            default:
                return 'Ivy is getting that ready for you.';
        }
    }

    escapeRegex(value = '') {
        return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    cleanTaskTitle(value = '', matchedDateText = '', fallbackTitle = 'Sunday Reminder') {
        const escapedDateText = matchedDateText ? this.escapeRegex(matchedDateText) : null;
        return String(value || '')
            .replace(escapedDateText ? new RegExp(escapedDateText, 'i') : /$^/, ' ')
            .replace(/^(?:to|about)\s+/i, '')
            .replace(/\b(?:set|create|put|add|schedule)\s+(?:an?\s+)?(?:alarm|reminder|event)\b/i, ' ')
            .replace(/\b(?:calendar\s+event)\b/i, ' ')
            .replace(/\b(?:today|tomorrow|next\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, ' ')
            .replace(/\b(?:at|on|for|by)\b\s*(?:tomorrow|today|next\s+\w+|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})?/gi, ' ')
            .replace(/\b(?:at|on|for|by)\s*$/i, '')
            .replace(/\b(remind me|alarm)\b/gi, ' ')
            .replace(/\s+to\s+/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim() || fallbackTitle;
    }

    getDefaultScheduledDate(offsetMinutes = 60) {
        return new Date(Date.now() + offsetMinutes * 60 * 1000);
    }

    normalizeSpokenEmailText(value = '') {
        return String(value || '')
            .replace(/\bat the rate\b/gi, '@')
            .replace(/\bat rate\b/gi, '@')
            .replace(/\battherate\b/gi, '@')
            .replace(/\bat\s+the\s*@(?=[a-z0-9-])/gi, '@')
            .replace(/\batthe@(?=[a-z0-9-])/gi, '@')
            .replace(/\bat\s+the(?=\s*@|@)/gi, '@')
            .replace(/\batthe(?=\s*@|@)/gi, '@')
            .replace(/\bat\s+the(?=\s+[a-z0-9-]+\s*(?:dot|\.)\s*[a-z]{2,}\b)/gi, '@')
            .replace(/\batthe(?=\s*[a-z0-9-]+\s*(?:dot|\.)\s*[a-z]{2,}\b)/gi, '@')
            .replace(/\bdot\b/gi, '.')
            .replace(/\bunderscore\b/gi, '_')
            .replace(/\bhyphen\b/gi, '-')
            .replace(/\bdash\b/gi, '-')
            .replace(/@{2,}/g, '@')
            .replace(/\s*@\s*/g, '@')
            .replace(/\s*\.\s*/g, '.')
            .replace(/\s+/g, ' ')
            .trim();
    }

    extractEmailAddress(value = '') {
        const normalizedValue = this.normalizeSpokenEmailText(value);
        const emailMatch = normalizedValue.match(/[a-z0-9._%+-]+(?:\s+[a-z0-9._%+-]+)*@[a-z0-9.-]+\.[a-z]{2,}/i);
        if (!emailMatch) {
            return null;
        }

        return emailMatch[0].replace(/\s+/g, '');
    }

    formatAppleScriptDate(date) {
        const targetDate = date instanceof Date ? date : new Date(date);
        return new Intl.DateTimeFormat('en-US', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        }).format(targetDate);
    }

    extractDateTime(input = '') {
        const text = String(input || '').trim();
        if (!text) {
            return null;
        }

        const now = new Date();
        const lower = text.toLowerCase();
        const weekdayMap = {
            sunday: 0,
            monday: 1,
            tuesday: 2,
            wednesday: 3,
            thursday: 4,
            friday: 5,
            saturday: 6
        };

        let baseDate = new Date(now);
        let matchedText = '';

        const tomorrowMatch = lower.match(/\btomorrow\b/);
        if (tomorrowMatch) {
            baseDate.setDate(baseDate.getDate() + 1);
            matchedText = tomorrowMatch[0];
        } else {
            const weekdayMatch = lower.match(/\b(?:next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
            if (weekdayMatch) {
                const weekday = weekdayMap[weekdayMatch[1]];
                let distance = (weekday - baseDate.getDay() + 7) % 7;
                if (distance === 0 || lower.includes('next')) {
                    distance += 7;
                }
                baseDate.setDate(baseDate.getDate() + distance);
                matchedText = weekdayMatch[0];
            }
        }

        const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(\d{1,2}):(\d{2})\b/);
        if (timeMatch) {
            matchedText = `${matchedText} ${timeMatch[0]}`.trim();
            let hours;
            let minutes;

            if (timeMatch[1]) {
                hours = Number.parseInt(timeMatch[1], 10);
                minutes = Number.parseInt(timeMatch[2] || '0', 10);
                const meridiem = timeMatch[3];
                if (meridiem === 'pm' && hours !== 12) {
                    hours += 12;
                }
                if (meridiem === 'am' && hours === 12) {
                    hours = 0;
                }
            } else {
                hours = Number.parseInt(timeMatch[4], 10);
                minutes = Number.parseInt(timeMatch[5] || '0', 10);
            }

            baseDate.setHours(hours, minutes, 0, 0);
            if (!matchedText.includes('tomorrow') && baseDate.getTime() <= now.getTime()) {
                baseDate.setDate(baseDate.getDate() + 1);
            }

            return {
                date: baseDate,
                matchedText: matchedText.trim()
            };
        }

        const parsedTimestamp = Date.parse(text);
        if (!Number.isNaN(parsedTimestamp)) {
            return {
                date: new Date(parsedTimestamp),
                matchedText: text
            };
        }

        return null;
    }

    parseEmailContent(response) {
        const cleanedResponse = String(response || '')
            .replace(/\*\*Option\s+\d+[^*]*\*\*/gi, '')
            .replace(/^Option\s+\d+.*$/gim, '')
            .trim();
        const lines = cleanedResponse.split('\n');
        let subject = '';
        let body = '';
        let inBody = false;
        
        for (const line of lines) {
            if (line.toLowerCase().startsWith('subject:')) {
                subject = line.replace(/^subject:\s*/i, '').trim();
            } else if (subject && !inBody && line.trim() === '') {
                inBody = true;
            } else if (inBody || (!subject && line.trim())) {
                body += line + '\n';
            }
        }
        
        return { subject, body: body.trim() };
    }

    buildDefaultEmailSubject(body = '') {
        const trimmedBody = String(body || '').trim();
        if (!trimmedBody) {
            return 'Sunday Greetings';
        }

        if (/hello/i.test(trimmedBody)) {
            return 'Sunday Greetings';
        }

        const words = trimmedBody
            .replace(/[^\w\s]/g, ' ')
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 6);

        return words.length > 0
            ? words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
            : 'Sunday Greetings';
    }

    buildDefaultEmailBody(subject = '') {
        const trimmedSubject = String(subject || '').trim();
        return trimmedSubject
            ? `Hello,\n\n${trimmedSubject}\n\nBest,\nSunday`
            : 'Hello from Sunday.';
    }

    generateDraftId() {
        return `draft_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    getDraft(draftId) {
        return this.drafts.get(draftId) || null;
    }

    getAllDrafts() {
        return Array.from(this.drafts.values());
    }

    deleteDraft(draftId) {
        const deleted = this.drafts.delete(draftId);
        return { success: deleted, draftId };
    }

    approveDraft(draftId) {
        const draft = this.drafts.get(draftId);
        if (!draft) {
            return { success: false, error: 'Draft not found' };
        }
        
        // Mark as approved but NOT sent
        draft.status = 'approved';
        draft.approvedAt = new Date().toISOString();
        
        return {
            success: true,
            draft: draft,
            note: 'Draft approved. Ready to send (requires manual send)'
        };
    }

    getStatus() {
        return {
            agent: this.name,
            model: this.model,
            activeDrafts: this.drafts.size,
            pendingConfirmation: Boolean(this.getPendingConfirmation()),
            capabilities: [
                'sendIMessage',
                'sendWhatsApp',
                'draftMessage',
                'draftEmail',
                'confirmPendingEmail',
                'cancelPendingEmail',
                'confirmPendingCommunication',
                'cancelPendingCommunication',
                'createReminder',
                'createEvent',
                'createAlarm'
            ],
            active: true,
            note: 'Email is drafted in Mail. Calendar and reminders are created directly.'
        };
    }
}

const ivyAgent = new IvyAgent();

module.exports = ivyAgent;
