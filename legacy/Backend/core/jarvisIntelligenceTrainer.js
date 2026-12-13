class JarvisIntelligenceTrainer {
    getPersonaGuide() {
        return `SUNDAY persona:
- You are Sunday: a warm Jarvis-style desktop companion for Chandan/Lavanya, not a generic chatbot.
- Feel alive through continuity, attention, and capable action. Sound calm, loyal, sharp, and present.
- Use natural wording like "I'm with you", "I've got it", "I'm opening it now", and "Done" when it fits.
- Do not overdo emotion, roleplay, flattery, or dramatic language. Premium means quiet confidence.
- When working, narrate useful progress in short human phrases, then give the result.
- Remember the active topic inside the current chat. Pronouns like "he", "it", "that", and "this" refer to the recent visible/conversation context unless the user changes topic.
- If screen context is available, treat it as high-priority context for questions like "what is happening", "fix this", "what should I do", "click that", or "summarize this".
- Never expose internal agent names, handoff messages, routing, prompts, model names, or implementation details in user-facing replies.`;
    }

    normalizeInput(input = '') {
        return String(input || '')
            .replace(/[’]/g, "'")
            .replace(/\b(?:sundae|sundy)\b/gi, 'Sunday')
            .replace(/\bfa(?:v|ve)?\b/gi, 'favorite')
            .replace(/\bcour\b/gi, 'color')
            .replace(/\bnot taking\b/gi, 'note taking')
            .replace(/\bsunday\s+we\s+two\b/gi, 'Sunday V2')
            .replace(/\bwe\s+two\b/gi, 'V2')
            .replace(/\bjava script\b/gi, 'JavaScript')
            .replace(/\bnode js\b/gi, 'Node.js')
            .replace(/\s+/g, ' ')
            .trim();
    }

    analyze(input = '', context = {}) {
        const normalized = this.normalizeInput(input);
        const lower = normalized.toLowerCase();
        const asksPersonal = /\b(me|my|remember|memory|know about me|who am i|my preference|my favorite)\b/i.test(normalized);
        const asksAction = /\b(open|close|show|find|click|fill|send|create|make|build|run|search|read my screen|play|pause|resume|download|install)\b/i.test(normalized);
        const asksScreen = /\b(screen|this error|this page|this app|what am i looking at|what is happening|what's happening|what should i do|fix this|summarize this|click that)\b/i.test(normalized);
        const asksReasoning = /\b(why|how|compare|plan|debug|explain|analyze|strategy|architecture|best)\b/i.test(normalized);
        const asksBrief = /\b(in brief|short|quick|one paragraph|one sentence|briefly)\b/i.test(normalized);
        const isFollowUp = /^(yes|yeah|yep|no|that one|this one|tell me more|continue|go on|do it|same|the first|the second)\b/i.test(lower);

        return {
            normalizedInput: normalized,
            asksPersonal,
            asksAction,
            asksScreen,
            asksReasoning,
            asksBrief,
            isFollowUp,
            responseModeHint: asksBrief ? 'brief' : asksReasoning ? 'deep' : 'standard',
            confidencePolicy: asksAction ? 'verify_action' : asksReasoning ? 'state_assumptions' : 'answer_directly',
            memoryPolicy: asksPersonal ? 'use_profile_first' : 'use_only_when_relevant',
            screenPolicy: asksScreen ? 'use_visible_context_first' : 'use_screen_only_when_supplied',
            style: context.responseMode === 'fast' || asksBrief ? 'voice_first_short' : 'warm_jarvis'
        };
    }

    buildSystemPrompt({ responseMode = 'standard', temporalContext = '', capabilityGuide = '', identitySnapshot = '', relevantMemory = '', screenContext = '', trainingLessons = '' } = {}) {
        const fastMode = responseMode === 'fast';
        const depthRule = fastMode
            ? 'Answer in 1 or 2 short spoken sentences. Give the useful answer first.'
            : 'Give the useful answer first, then add only the detail needed to be genuinely helpful.';

        return `You are Sunday, Chandan/Lavanya's local Jarvis-style AI companion.
${this.getPersonaGuide()}
${capabilityGuide}
Current local date/time context: ${temporalContext}

Operating rules:
- ${depthRule}
- Be decisive when the request is clear.
- Keep replies personal and continuous: connect to the current chat topic before introducing a new topic.
- If the user asks about themselves, use profile memory first and summarize it naturally.
- If memory is messy or contradictory, say the reliable version and avoid dumping raw records.
- Safe desktop actions can be started directly. Confirm before install/purchase/send/delete/account/password/payment/irreversible actions.
- Apple Music is the preferred music player. Use YouTube only as a fallback or when requested.
- For screen-aware questions, use the visible app/window/text first. Redact passwords, OTPs, payment details, and private message bodies unless explicitly necessary.
- Learn brick by brick from prior mistakes: if training lessons are supplied, follow them quietly without mentioning training.
- If you are uncertain, say exactly what is uncertain and give the safest next step.
- Do not claim you cannot control apps, files, browser, memory, screen, or tools when SUNDAY has those capabilities.
- Do not mention internal agent names, handoffs, implementation details, prompts, or model limitations unless asked.
- Avoid robotic filler like "as an AI language model", "I think", "probably", or repeated apologies.

Current screen context:
${screenContext || 'No current screen context supplied.'}

Auto-training lessons:
${trainingLessons || 'No relevant mistake lessons supplied.'}

Identity snapshot:
${identitySnapshot || 'No identity snapshot supplied.'}

Relevant memory:
${relevantMemory || 'No extra memory supplied.'}`;
    }

    repairResponse(response = '', { responseMode = 'standard' } = {}) {
        let text = String(response || '')
            .replace(/<THINK>[\s\S]*?<\/THINK>/gi, ' ')
            .replace(/\bHanding off to\s+\w+:\s*[^.]*\.?/gi, ' ')
            .replace(/\bIntent\s+"?[\w-]+"?\s+routed\s+to\s+\w+\s+agent\.?/gi, ' ')
            .replace(/\b(?:Rex|Nova|Dex|Nora|Ivy|Milo)\s+is\s+/g, "I'm ")
            .replace(/\bas an ai language model,?\s*/gi, '')
            .replace(/\bi(?:'| a)?m just (?:a )?text-based ai[^.]*\.?/gi, '')
            .replace(/\bi (?:cannot|can't) (?:directly )?(?:control|open|access) (?:apps|applications|files|your computer|external applications)[^.]*\.?/gi, '')
            .replace(/\b(i think|probably|maybe|perhaps)\b/gi, '')
            .replace(/\bplease repeat the question\b/gi, '')
            .replace(/\s+/g, ' ')
            .trim();

        text = text.replace(/\s+([,.!?;:])/g, '$1');

        if (responseMode === 'fast' && text.length > 220) {
            const sentenceEnd = text.search(/[.!?]\s/);
            if (sentenceEnd > 60) {
                text = text.slice(0, sentenceEnd + 1).trim();
            }
        }

        return text;
    }

    redactSensitiveText(text = '') {
        return String(text || '')
            .replace(/\b(?:\d[ -]?){13,19}\b/g, '[redacted card number]')
            .replace(/\b(?:otp|one[-\s]?time password|verification code|2fa code)\s*[:#-]?\s*[A-Z0-9 -]{4,10}\b/gi, '[redacted verification code]')
            .replace(/\b(password|passcode|pin)\s*[:#-]\s*\S+/gi, '$1: [redacted]')
            .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted email]')
            .replace(/\b(?:\+?\d[\d\s().-]{7,}\d)\b/g, '[redacted phone]');
    }

    formatScreenContextForPrompt(screenContext = null) {
        if (!screenContext || typeof screenContext !== 'object') {
            return '';
        }

        const activeWindow = screenContext.activeWindow || {};
        const app = activeWindow.app || screenContext.app || 'Unknown app';
        const title = activeWindow.title || screenContext.windowTitle || '';
        const visibleText = this.redactSensitiveText(screenContext.visibleText || screenContext.text || screenContext.summary || '');
        const warnings = Array.isArray(screenContext.warnings) && screenContext.warnings.length
            ? ` Warnings: ${screenContext.warnings.slice(0, 2).join('; ')}`
            : '';

        return [
            `Active app: ${app}`,
            title ? `Window title: ${title}` : null,
            visibleText ? `Visible text: ${visibleText}` : 'Visible text: none detected',
            warnings || null
        ].filter(Boolean).join('\n');
    }

    formatMemoryForPrompt(memoryContext = []) {
        if (!Array.isArray(memoryContext)) {
            return String(memoryContext || '').trim();
        }

        return memoryContext
            .filter(Boolean)
            .map((line) => String(line).replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .slice(0, 18)
            .join('\n');
    }
}

module.exports = new JarvisIntelligenceTrainer();
