const memoryContextService = require('./memoryContextService');
const memoryDb = require('../memory/db');

const INSTANT_LANE_MAX_CHARS = 150;
const LATENCY_TARGETS_MS = {
    wake_listen: 300,
    end_of_speech: 150,
    stt_finalize_short: 500,
    route_decision: 30,
    instant_first_text: 1000,
    instant_first_audio: 1500,
    instant_complete: 2000,
    deep_verified_start: 1000
};

function normalizeInput(input = '') {
    return String(input || '')
        .trim()
        .toLowerCase()
        .replace(/[’]/g, "'")
        .replace(/\bsunday\b/g, ' ')
        .replace(/[^a-z0-9' ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function isSimpleRecommendation(normalized = '') {
    return /^(best|give me|suggest|recommend|what should i use|which one|what is the best)\b/.test(normalized)
        && /\b(free|option|tool|app|software|model|way|possible)\b/.test(normalized);
}

function isInstantQuestion(normalized = '') {
    if (!normalized || normalized.length > INSTANT_LANE_MAX_CHARS) {
        return false;
    }

    if (/^(hi|hello|hey|yo|good morning|good afternoon|good evening|thanks|thank you|ok|okay|how are you|whats up|what's up)\b/.test(normalized)) {
        return true;
    }

    if (/^(who|what|where|when|which|whats|what's|name|tell me|explain|describe)\b/.test(normalized)) {
        return !/\b(step by step|deep|analyze|compare|architecture|write code|build|create project|search web|latest|today|news)\b/.test(normalized);
    }

    return isSimpleRecommendation(normalized);
}

function requiresDeepLane(normalized = '', context = {}) {
    if (context.responseMode && context.responseMode !== 'fast') {
        return true;
    }

    return /\b(step by step|think deeply|deep analysis|architecture|system design|build|create|write code|debug|fix|send|message|email|whatsapp|open|close|launch|recall|what do you remember|search web|latest|today|news)\b/.test(normalized);
}

class JarvisResponseOrchestrator {
    constructor() {
        this.latencyTargets = LATENCY_TARGETS_MS;
    }

    classifyLane(input = '', context = {}) {
        const normalized = normalizeInput(input);
        if (!normalized) {
            return 'deep_lane';
        }

        if (requiresDeepLane(normalized, context)) {
            return 'deep_lane';
        }

        if (isInstantQuestion(normalized)) {
            return 'instant_lane';
        }

        return 'deep_lane';
    }

    async prepareRequest({ input = '', context = {}, specifiedAgent = null } = {}) {
        const startedAt = Date.now();
        const lane = specifiedAgent ? 'deep_lane' : this.classifyLane(input, context);
        const memory = await memoryContextService.buildContextForLane(input, lane);
        const responseMode = lane === 'instant_lane'
            ? 'fast'
            : (context.responseMode || context.mode || undefined);
        const routeContext = {
            ...context,
            responseLane: lane,
            responseMode,
            jarvisLatencyTargets: this.latencyTargets,
            memoryPolicy: memory.memoryPolicy,
            memoryContext: context.memoryContext || memory.memoryContext || '',
            identitySnapshot: memory.identitySnapshot,
            relevantMemories: memory.relevantMemories
        };

        await memoryDb.recordLatencyMetric(
            'jarvis_prepare_request',
            Date.now() - startedAt,
            true,
            lane
        ).catch(() => null);

        return {
            lane,
            memory,
            context: routeContext,
            latencyMs: Date.now() - startedAt
        };
    }

    observeInteraction(input = '', assistantResponse = '') {
        memoryContextService.promoteInteraction(input, assistantResponse).catch(() => null);
    }

    getStatus() {
        return {
            active: true,
            lanes: ['instant_lane', 'deep_lane'],
            latencyTargets: this.latencyTargets
        };
    }
}

module.exports = new JarvisResponseOrchestrator();
module.exports.normalizeInput = normalizeInput;
module.exports.isInstantQuestion = isInstantQuestion;
