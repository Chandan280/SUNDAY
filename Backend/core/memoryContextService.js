const memoryDb = require('../memory/db');
const actionLogger = require('../logs/actionLogger');

const IDENTITY_CACHE_TTL_MS = 30000;
const RELEVANT_CACHE_TTL_MS = 10000;
const DEFAULT_TIMEOUT_MS = 250;
const LOW_VALUE_PATTERNS = [
    /^(ok|okay|yes|no|thanks|thank you|hello|hi|hey)$/i,
    /^(what|who|where|when|why|how)\b/i
];

function withTimeout(promise, timeoutMs, fallback) {
    let timer = null;
    return Promise.race([
        promise,
        new Promise((resolve) => {
            timer = setTimeout(() => resolve(fallback), timeoutMs);
        })
    ]).finally(() => {
        if (timer) {
            clearTimeout(timer);
        }
    });
}

function cleanLine(value = '', limit = 180) {
    const normalized = String(value || '').replace(/\s+/g, ' ').trim();
    if (normalized.length <= limit) {
        return normalized;
    }

    return `${normalized.slice(0, limit - 3)}...`;
}

function isLowValueMemory(content = '') {
    const normalized = cleanLine(content).toLowerCase();
    if (!normalized || normalized.length < 4) {
        return true;
    }

    if (normalized.length > 900) {
        return true;
    }

    return LOW_VALUE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function extractPreference(input = '') {
    const text = cleanLine(input, 300)
        .replace(/\bfa(?:v|ve)?\b/gi, 'favorite')
        .replace(/\bcour\b/gi, 'color');
    const nameMatch = text.match(/\bmy\s+name\s+is\s+(.+?)(?:\s+and\s+i\s+(?:created|made|built)\s+you|$)/i);
    if (nameMatch) {
        return {
            key: 'name',
            value: cleanLine(nameMatch[1].replace(/[.!?]+$/, ''), 120)
        };
    }

    const favoriteMatch = text.match(/\bmy\s+favou?rite\s+([a-z][a-z0-9 _-]{1,40})\s+is\s+(.+)$/i);
    if (favoriteMatch) {
        const rawKey = cleanLine(favoriteMatch[1], 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'thing';
        return {
            key: rawKey === 'coding_language' ? 'favorite_coding_language' : `favorite_${rawKey}`,
            value: cleanLine(favoriteMatch[2], 180)
        };
    }

    const preferenceMatch = text.match(/\b(?:i prefer|i like|i love)\s+(.+)$/i);
    if (preferenceMatch) {
        return {
            key: 'preference',
            value: cleanLine(preferenceMatch[1], 180)
        };
    }

    const propertyMatch = text.match(/\bmy\s+([a-z][a-z0-9 _-]{1,40})\s+is\s+(.+)$/i);
    if (propertyMatch) {
        const rawKey = cleanLine(propertyMatch[1], 48).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'preference';
        return {
            key: rawKey === 'coding_language' ? 'favorite_coding_language' : rawKey,
            value: cleanLine(propertyMatch[2], 180)
        };
    }

    return null;
}

function extractCreatorFact(input = '') {
    const text = cleanLine(input, 300);
    if (!/\bi\s+(created|made|built)\s+you\b/i.test(text)) {
        return null;
    }

    const nameMatch = text.match(/\bmy\s+name\s+is\s+(.+?)(?:\s+and\s+i\s+(?:created|made|built)\s+you|$)/i);
    const name = nameMatch ? cleanLine(nameMatch[1].replace(/[.!?]+$/, ''), 120) : '';
    return name ? `${name} created SUNDAY.` : 'The user created SUNDAY.';
}

function extractExplicitMemory(input = '') {
    const text = cleanLine(input, 500);
    const match = text.match(/\b(?:remember|learn|save)\s+(?:that\s+)?(.+)$/i);
    if (!match) {
        return null;
    }

    return cleanLine(match[1], 400);
}

function extractPersonalFact(input = '') {
    const text = cleanLine(input, 500);
    if (!/\b(i am|i'm|my name is|i work|i live|i want|we are building|we need|sunday should|sunday needs)\b/i.test(text)) {
        return null;
    }

    if (text.endsWith('?') || isLowValueMemory(text)) {
        return null;
    }

    return text;
}

class MemoryContextService {
    constructor() {
        this.identityCache = { value: '', expiresAt: 0 };
        this.relevantCache = new Map();
    }

    invalidateIdentityCache() {
        this.identityCache = { value: '', expiresAt: 0 };
    }

    formatIdentitySnapshot(memory = {}) {
        const lines = [];
        const facts = Array.isArray(memory.facts) ? memory.facts.slice(0, 6) : [];
        const preferences = Object.entries(memory.preferences || {}).slice(0, 8);
        const activeTasks = Array.isArray(memory.activeTasks) ? memory.activeTasks.slice(0, 4) : [];
        const projectContexts = Array.isArray(memory.projectContexts) ? memory.projectContexts.slice(0, 4) : [];

        if (facts.length > 0) {
            lines.push(`Facts: ${facts.map((fact) => cleanLine(fact, 90)).join('; ')}`);
        }

        if (preferences.length > 0) {
            lines.push(`Preferences: ${preferences.map(([key, pref]) => {
                const value = pref && typeof pref === 'object' ? pref.value : pref;
                return `${key}=${cleanLine(value, 60)}`;
            }).join('; ')}`);
        }

        if (activeTasks.length > 0) {
            lines.push(`Active work: ${activeTasks.map((task) => cleanLine(task.description || task.taskId || '', 90)).filter(Boolean).join('; ')}`);
        }

        if (projectContexts.length > 0) {
            lines.push(`Projects: ${projectContexts.map((project) => `${project.key}: ${cleanLine(project.content, 90)}`).join('; ')}`);
        }

        if (lines.length === 0) {
            return '';
        }

        return [
            'SUNDAY identity memory snapshot:',
            ...lines.map((line) => `- ${line}`)
        ].join('\n');
    }

    async getIdentitySnapshot(options = {}) {
        const now = Date.now();
        if (this.identityCache.value && this.identityCache.expiresAt > now) {
            return this.identityCache.value;
        }

        const timeoutMs = options.timeoutMs ?? 20;
        const memory = await withTimeout(memoryDb.getMemory(), timeoutMs, null);
        if (!memory) {
            return '';
        }

        const snapshot = this.formatIdentitySnapshot(memory);
        this.identityCache = {
            value: snapshot,
            expiresAt: now + IDENTITY_CACHE_TTL_MS
        };
        return snapshot;
    }

    formatRelevantContext({ memories = [], conversations = [] } = {}) {
        const memoryLines = memories
            .slice(0, 5)
            .map((entry) => cleanLine(entry.content, 140))
            .filter(Boolean);
        const conversationLines = conversations
            .slice(0, 4)
            .map((entry) => `${entry.role}: ${cleanLine(entry.content, 140)}`)
            .filter(Boolean);

        if (memoryLines.length === 0 && conversationLines.length === 0) {
            return '';
        }

        return [
            'Relevant memory for this request:',
            ...memoryLines.map((line) => `- ${line}`),
            ...conversationLines.map((line) => `- ${line}`)
        ].join('\n');
    }

    async getRelevantMemories(input = '', options = {}) {
        const query = cleanLine(input, 220).toLowerCase();
        if (!query) {
            return '';
        }

        const cacheKey = `${query}:${options.limit || 5}`;
        const cached = this.relevantCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            return cached.value;
        }

        const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const result = await withTimeout(Promise.all([
            memoryDb.searchMemory(input, options.limit || 5),
            memoryDb.searchConversations(input, Math.max(2, Math.min(options.limit || 5, 4)))
        ]), timeoutMs, [[], []]);
        const value = this.formatRelevantContext({
            memories: result[0] || [],
            conversations: result[1] || []
        });

        this.relevantCache.set(cacheKey, {
            value,
            expiresAt: Date.now() + RELEVANT_CACHE_TTL_MS
        });
        return value;
    }

    async buildContextForLane(input = '', lane = 'deep_lane') {
        const identitySnapshot = await this.getIdentitySnapshot({
            timeoutMs: lane === 'instant_lane' ? 20 : 80
        });

        if (lane === 'instant_lane') {
            return {
                identitySnapshot,
                relevantMemories: '',
                memoryContext: identitySnapshot,
                memoryPolicy: 'identity_snapshot'
            };
        }

        const relevantMemories = await this.getRelevantMemories(input, {
            timeoutMs: 250,
            limit: 6
        });
        const memoryContext = [identitySnapshot, relevantMemories].filter(Boolean).join('\n\n');

        return {
            identitySnapshot,
            relevantMemories,
            memoryContext,
            memoryPolicy: relevantMemories ? 'relevant_memories' : 'identity_snapshot'
        };
    }

    async promoteInteraction(input = '', assistantResponse = '') {
        const explicitMemory = extractExplicitMemory(input);
        const preference = extractPreference(input);
        const personalFact = extractPersonalFact(input);

        try {
            if (explicitMemory && !isLowValueMemory(explicitMemory)) {
                await memoryDb.addMemoryEntry(explicitMemory, 'fact', 85, ['explicit', 'user']);
                this.invalidateIdentityCache();
                return;
            }

            if (preference && preference.key && preference.value && !isLowValueMemory(preference.value)) {
                await memoryDb.setUserPreference(preference.key, preference.value, 'auto');
                await memoryDb.addMemoryEntry(`${preference.key}: ${preference.value}`, 'preference', 75, ['preference', 'auto']);
                const creatorFact = extractCreatorFact(input);
                if (creatorFact) {
                    await memoryDb.setUserPreference('creator', preference.key === 'name' ? preference.value : 'the user', 'auto');
                    await memoryDb.addMemoryEntry(creatorFact, 'identity', 100, ['identity', 'creator', 'auto']);
                }
                this.invalidateIdentityCache();
                return;
            }

            if (personalFact && !isLowValueMemory(personalFact)) {
                await memoryDb.addMemoryEntry(personalFact, 'fact', 65, ['auto', 'user']);
                this.invalidateIdentityCache();
            }
        } catch (error) {
            actionLogger.logError(error, {
                source: 'memory_context_promote',
                inputPreview: cleanLine(input, 120),
                responsePreview: cleanLine(assistantResponse, 120)
            });
        }
    }
}

module.exports = new MemoryContextService();
