// Nora Agent - Memory management agent
const memoryDb = require('../memory/db');
const actionLogger = require('../logs/actionLogger');

class NoraAgent {
    constructor() {
        this.name = 'Nora';
    }

    async process(input, context = {}) {
        actionLogger.logAction('nora_process', { inputLength: input.length }, 'pending');
        
        try {
            const action = this.parseAction(input);
            const runtime = context.runtime || {};
            const fastPreview = this.buildFastPreview(action);
            this.emitRuntimeProgress(runtime, fastPreview, {
                agent: this.name.toLowerCase(),
                verified_start: true,
                latency_class: 'fast'
            });
            const result = await this.executeAction(action);
            const response = this.buildResponse(action, result);
            
            actionLogger.logAction('nora_process', { actionType: action.type }, 'success');
            
            // For summarizeMemory, return the response directly as a conversational response
            if (action.type === 'summarizeMemory' && result.success) {
                return {
                    success: true,
                    agent: this.name,
                    response: result.response,
                    finalResponse: result.response,
                    fastPreview,
                    model: 'memory-system'
                };
            }
            
            return {
                success: true,
                agent: this.name,
                action: action,
                result: result,
                response,
                finalResponse: response,
                fastPreview,
                verifiedStart: true,
                model: 'memory-system'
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
        const normalizedInput = this.normalizeMemoryInput(input);
        const lowerInput = normalizedInput.toLowerCase();
        
        // "What do you remember about me?" type questions - MUST CHECK FIRST
        if (lowerInput.includes('what do you remember') || lowerInput.includes('what do you know about me')) {
            return {
                type: 'summarizeMemory'
            };
        }

        if (/^(confirm\s+)?(?:reset|clear|remove|delete)\s+(?:all\s+|every\s+)?(?:my\s+)?memor/i.test(lowerInput)) {
            return {
                type: 'resetMemory',
                confirmed: /^confirm\s+/i.test(lowerInput)
            };
        }
        
        // Learn/remember facts
        if ((lowerInput.includes('remember') || lowerInput.includes('learn') || lowerInput.includes('save')) && 
            !lowerInput.includes('what do you')) {
            const match = normalizedInput.match(/(?:remember|learn|save)\s+(?:that\s+)?(.+)/i);
            return {
                type: 'remember',
                content: match ? match[1].trim() : normalizedInput.replace(/(?:remember|learn|save)\s+(?:that\s+)?/i, '').trim()
            };
        }
        
        // Recall/retrieve
        if (lowerInput.includes('recall') || lowerInput.includes('what did i') || lowerInput.includes('tell me about')) {
            const match = normalizedInput.match(/(?:recall|what did i|tell me about)\s+(.+)/i);
            return {
                type: 'recall',
                query: match ? match[1].trim() : normalizedInput.replace(/(?:recall|what did i|tell me about)\s+/i, '').trim()
            };
        }
        
        // Search memory
        if (lowerInput.includes('search') || lowerInput.includes('find')) {
            const match = normalizedInput.match(/(?:search|find)\s+(.+)/i);
            return {
                type: 'search',
                query: match ? match[1].trim() : normalizedInput.replace(/(?:search|find)\s+/i, '').trim()
            };
        }
        
        // Get recent conversations
        if (lowerInput.includes('recent') && (lowerInput.includes('conversation') || lowerInput.includes('chat'))) {
            return {
                type: 'recentConversations'
            };
        }
        
        // Get memory stats
        if (lowerInput.includes('stats') || lowerInput.includes('status')) {
            return {
                type: 'stats'
            };
        }
        
        // Default: search
        return {
            type: 'search',
            query: normalizedInput
        };
    }

    normalizeMemoryInput(input = '') {
        return String(input || '')
            .replace(/\bfa(?:v|ve)?\b/gi, 'favorite')
            .replace(/\bcour\b/gi, 'color')
            .replace(/\bnot taking\b/gi, 'note taking')
            .replace(/\s+/g, ' ')
            .trim();
    }

    emitRuntimeProgress(runtime = {}, content = '', details = {}) {
        if (typeof runtime.emitEvent !== 'function' || !content) {
            return;
        }

        runtime.emitEvent('task_progress', content, {
            agent: this.name.toLowerCase(),
            ...details
        });
    }

    buildFastPreview(action = {}) {
        switch (action.type) {
            case 'remember':
                return 'Nora is saving that to memory.';
            case 'recall':
                return `Nora is checking memory for ${action.query || 'that'}.`;
            case 'search':
                return `Nora is searching memory for ${action.query || 'that'}.`;
            case 'recentConversations':
                return 'Nora is pulling recent conversations.';
            case 'stats':
                return 'Nora is checking memory status.';
            case 'summarizeMemory':
                return 'Nora is summarizing what she remembers.';
            default:
                return 'Nora is checking memory.';
        }
    }

    buildResponse(action = {}, result = {}) {
        if (result?.success === false) {
            return `Nora could not complete that memory task: ${result.error || 'Unknown error'}.`;
        }

        switch (action.type) {
            case 'remember':
                return 'Nora saved that to memory.';
            case 'recall':
            case 'search': {
                const memories = Array.isArray(result.memories) ? result.memories : [];
                const top = memories.slice(0, 3).map((entry) => entry.content).filter(Boolean);
                if (top.length === 0) {
                    return `Nora could not find anything for ${result.query || 'that'}.`;
                }
                return `Nora found: ${top.join(' ')}`;
            }
            case 'recentConversations': {
                const conversations = Array.isArray(result.conversations) ? result.conversations : [];
                if (conversations.length === 0) {
                    return 'Nora did not find any recent conversations.';
                }
                return `Nora found ${conversations.length} recent conversation${conversations.length === 1 ? '' : 's'}.`;
            }
            case 'stats':
                return 'Nora checked the memory stats.';
            default:
                return result.response || 'Nora completed the memory task.';
        }
    }

    async executeAction(action) {
        switch (action.type) {
            case 'remember':
                return await this.remember(action.content);
            case 'recall':
                return await this.recall(action.query);
            case 'search':
                return await this.search(action.query);
            case 'recentConversations':
                return await this.getRecentConversations();
            case 'stats':
                return await this.getStats();
            case 'summarizeMemory':
                return await this.summarizeMemory();
            case 'resetMemory':
                return await this.resetMemory(action.confirmed);
            default:
                return { success: false, error: 'Unknown action type' };
        }
    }

    async remember(content, category = 'general', importance = 50, tags = []) {
        try {
            const normalizedContent = this.normalizeMemoryInput(content);
            const identityFacts = this.extractIdentityFacts(normalizedContent);
            if (identityFacts.length > 0) {
                for (const fact of identityFacts) {
                    if (fact.preference) {
                        await memoryDb.setUserPreference(fact.key, fact.value, 'nora');
                    }
                    await memoryDb.addMemoryEntry(fact.content, fact.category || 'fact', fact.importance || 90, fact.tags || ['identity', 'explicit']);
                }
                actionLogger.logAction('nora_remember_identity', { count: identityFacts.length }, 'success');
                return {
                    success: true,
                    memoryId: null,
                    content: identityFacts.map((fact) => fact.content).join(' '),
                    identityFacts
                };
            }

            const preference = this.extractPreference(normalizedContent);
            if (preference) {
                await memoryDb.setUserPreference(preference.key, preference.value, 'nora');
                actionLogger.logAction('nora_remember_preference', { key: preference.key }, 'success');
                return {
                    success: true,
                    memoryId: null,
                    content: `${preference.key}: ${preference.value}`,
                    preference
                };
            }

            const result = await memoryDb.addMemoryEntry(normalizedContent, category, importance, tags);
            actionLogger.logAction('nora_remember', { content: content.substring(0, 50) }, 'success');
            return {
                success: true,
                memoryId: result.id,
                content: result.content
            };
        } catch (error) {
            actionLogger.logError(error, { content });
            return {
                success: false,
                error: error.message
            };
        }
    }

    extractPreference(content = '') {
        const favoriteMatch = String(content || '').match(/\bmy\s+favou?rite\s+([a-z][a-z0-9 _-]{1,40})\s+is\s+(.+)$/i);
        if (favoriteMatch) {
            const rawKey = favoriteMatch[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'thing';
            return {
                key: rawKey === 'coding_language' ? 'favorite_coding_language' : `favorite_${rawKey}`,
                value: favoriteMatch[2].trim()
            };
        }

        const propertyMatch = String(content || '').match(/\bmy\s+([a-z][a-z0-9 _-]{1,40})\s+is\s+(.+)$/i);
        if (!propertyMatch) {
            return null;
        }

        const rawKey = propertyMatch[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'preference';
        return {
            key: rawKey === 'coding_language' ? 'favorite_coding_language' : rawKey,
            value: propertyMatch[2].trim()
        };
    }

    extractIdentityFacts(content = '') {
        const text = String(content || '').trim();
        const facts = [];
        const nameMatch = text.match(/\bmy\s+name\s+is\s+(.+?)(?:\s+and\s+i\s+created\s+you|\s+and\s+i\s+made\s+you|$)/i);
        if (nameMatch) {
            const name = nameMatch[1].trim().replace(/[.!?]+$/, '');
            if (name) {
                facts.push({
                    key: 'name',
                    value: name,
                    content: `User name is ${name}.`,
                    category: 'identity',
                    importance: 100,
                    preference: true,
                    tags: ['identity', 'name', 'explicit']
                });
            }
        }

        if (/\bi\s+(created|made|built)\s+you\b/i.test(text)) {
            const name = nameMatch ? nameMatch[1].trim().replace(/[.!?]+$/, '') : null;
            facts.push({
                key: 'creator',
                value: name || 'the user',
                content: name ? `${name} created SUNDAY.` : 'The user created SUNDAY.',
                category: 'identity',
                importance: 100,
                preference: true,
                tags: ['identity', 'creator', 'explicit']
            });
        }

        return facts;
    }

    async recall(query, limit = 5) {
        try {
            const [memories, relatedConversations] = await Promise.all([
                memoryDb.searchMemory(query, limit),
                memoryDb.searchConversations(query, Math.max(2, Math.min(limit, 5)))
            ]);
            
            // Update access count for each memory
            for (const memory of memories) {
                await memoryDb.updateMemoryAccess(memory.id);
            }
            
            return {
                success: true,
                query,
                count: memories.length,
                memories: memories,
                relatedConversations
            };
        } catch (error) {
            actionLogger.logError(error, { query });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async search(query, options = {}) {
        const { limit = 20, category = null, tags = null } = options;
        
        try {
            let memories;
            let relatedConversations = [];
            
            if (tags && tags.length > 0) {
                memories = await memoryDb.getMemoryByTags(tags, limit);
            } else if (category) {
                memories = await memoryDb.getMemoryEntries(category, limit);
            } else {
                [memories, relatedConversations] = await Promise.all([
                    memoryDb.searchMemory(query, limit),
                    memoryDb.searchConversations(query, Math.max(3, Math.min(limit, 8)))
                ]);
            }
            
            return {
                success: true,
                query,
                options,
                count: memories.length,
                memories: memories,
                relatedConversations
            };
        } catch (error) {
            actionLogger.logError(error, { query });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async getRecentConversations(limit = 10) {
        try {
            const conversations = await memoryDb.getRecentConversations(limit);
            return {
                success: true,
                count: conversations.length,
                conversations: conversations
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    async getStats() {
        try {
            const stats = await memoryDb.getMemoryStats();
            return {
                success: true,
                stats: stats
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    async addConversationEntry(role, content) {
        try {
            const result = await memoryDb.addConversationEntry(role, content);
            return {
                success: true,
                entry: result
            };
        } catch (error) {
            actionLogger.logError(error, { role });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async deleteMemory(memoryId) {
        try {
            const result = await memoryDb.deleteMemoryEntry(memoryId);
            actionLogger.logAction('nora_delete', { memoryId }, 'success');
            return {
                success: true,
                deletedId: memoryId
            };
        } catch (error) {
            actionLogger.logError(error, { memoryId });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async updateImportance(memoryId, importance) {
        try {
            const result = await memoryDb.updateMemoryImportance(memoryId, importance);
            return {
                success: true,
                memoryId,
                importance
            };
        } catch (error) {
            actionLogger.logError(error, { memoryId });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async resetMemory(confirmed = false) {
        try {
            if (!confirmed) {
                return {
                    success: true,
                    requiresConfirmation: true,
                    response: 'Memory reset is protected. Say "confirm reset memory" if you want me to remove personal memories and preferences.'
                };
            }

            const result = await memoryDb.resetPersonalMemory('personal');
            actionLogger.logAction('nora_reset_memory', { scope: 'personal' }, 'warning');
            return {
                success: true,
                response: 'I cleared your personal memory and preferences. You can re-add the important details whenever you are ready.',
                result
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    async getContextForAgent(query, limit = 5) {
        // Helper to get relevant memory context for other agents
        try {
            const [memories, conversations] = await Promise.all([
                memoryDb.searchMemory(query, limit),
                memoryDb.searchConversations(query, Math.max(2, Math.min(limit, 4)))
            ]);
            return [
                ...memories.map(m => m.content),
                ...conversations.map(conv => `[${conv.role}] ${conv.content}`)
            ];
        } catch (error) {
            return [];
        }
    }

    async summarizeMemory() {
        try {
            const profile = await memoryDb.getPersonalizationProfile();
            const smartSummary = this.buildSmartProfileSummary(profile);
            if (smartSummary.facts.length > 0) {
                return {
                    success: true,
                    response: smartSummary.response,
                    summary: {
                        factsCount: smartSummary.facts.length,
                        memoriesCount: profile.memories?.length || 0,
                        activeTasksCount: profile.activeTasks?.length || 0
                    }
                };
            }

            const memories = await memoryDb.getMemoryEntries(null, 10);
            const conversations = await memoryDb.getRecentConversations(10);
            const oldMemory = await memoryDb.getMemory();
            const preferences = oldMemory.preferences || {};
            const getPreferenceValue = (key) => {
                const pref = preferences[key];
                if (!pref) {
                    return null;
                }
                return pref && typeof pref === 'object' ? pref.value : pref;
            };

            const isSyntheticTestText = (value = '') => {
                const normalized = String(value || '').trim().toLowerCase();
                if (!normalized) {
                    return true;
                }

                return normalized.includes('memory test marker:')
                    || normalized.includes('semantic marker memory:')
                    || normalized.includes('memory test conversation:')
                    || normalized.includes('task_memory_test')
                    || normalized.includes('improving memory and task persistence');
            };

            const uniqueLines = (items = [], limit = 5) => {
                const seen = new Set();
                const cleaned = [];

                for (const item of items) {
                    const normalized = String(item || '').trim().replace(/\s+/g, ' ');
                    if (!normalized) {
                        continue;
                    }

                    const dedupeKey = normalized.toLowerCase();
                    if (seen.has(dedupeKey)) {
                        continue;
                    }

                    seen.add(dedupeKey);
                    cleaned.push(normalized);

                    if (cleaned.length >= limit) {
                        break;
                    }
                }

                return cleaned;
            };

            const recentPersonalStatements = conversations
                .filter((conv) => conv && conv.role === 'user')
                .map((conv) => String(conv.content || '').trim())
                .filter((content) =>
                    content
                    && !content.endsWith('?')
                    && !isSyntheticTestText(content)
                    && /\b(i am|i'm|my\b|mine\b|i like|i love|i prefer|my favorite|my name is|remember that)\b/i.test(content)
                );

            const storedFacts = uniqueLines(
                (oldMemory.facts || []).filter((fact) => !isSyntheticTestText(fact))
            );
            const storedDetails = uniqueLines(
                memories
                    .map((mem) => mem?.content || '')
                    .filter((content) => !isSyntheticTestText(content))
            );
            const savedPreferences = Object.entries(oldMemory.preferences || {})
                .filter(([key, pref]) => {
                    const value = pref && typeof pref === 'object' ? pref.value : pref;
                    const source = pref && typeof pref === 'object' ? pref.source : '';
                    return source !== 'test' && !isSyntheticTestText(`${key}: ${value}`);
                })
                .slice(0, 5)
                .map(([key, pref]) => {
                    const value = pref && typeof pref === 'object' ? pref.value : pref;
                    return `${key}: ${value}`;
                });
            const activeTasks = uniqueLines(
                (oldMemory.activeTasks || [])
                    .filter((task) => !isSyntheticTestText(`${task.taskId || ''} ${task.description || ''}`))
                    .map((task) => `${task.description} (${task.status})`)
            );
            const personalStatements = uniqueLines(recentPersonalStatements);
            const sections = [];
            if (storedFacts.length > 0) {
                sections.push(`Facts I remember:\n${storedFacts.map((fact) => `- ${fact}`).join('\n')}`);
            }
            if (storedDetails.length > 0) {
                sections.push(`Details I've stored:\n${storedDetails.map((detail) => `- ${detail}`).join('\n')}`);
            }
            if (savedPreferences.length > 0) {
                sections.push(`Preferences I've saved:\n${savedPreferences.map((pref) => `- ${pref}`).join('\n')}`);
            }
            if (activeTasks.length > 0) {
                sections.push(`Tasks currently in progress:\n${activeTasks.map((task) => `- ${task}`).join('\n')}`);
            }
            if (personalStatements.length > 0) {
                sections.push(`Things you've told me recently:\n${personalStatements.map((item) => `- ${item}`).join('\n')}`);
            }

            let response = sections.length > 0
                ? `Based on what I reliably have stored about you:\n\n${sections.join('\n\n')}`
                : "I don't have any reliable personal information stored about you yet. Tell me something about yourself and I'll remember it.";
            
            return {
                success: true,
                response: response.trim(),
                summary: {
                    factsCount: storedFacts.length,
                    memoriesCount: storedDetails.length,
                    conversationsCount: personalStatements.length
                }
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    buildSmartProfileSummary(profile = {}) {
        const identity = profile.identity || {};
        const facts = [];
        const seen = new Set();
        const addFact = (key, sentence) => {
            const normalized = String(sentence || '').replace(/\s+/g, ' ').trim();
            if (!normalized || seen.has(key || normalized.toLowerCase())) {
                return;
            }
            seen.add(key || normalized.toLowerCase());
            facts.push(normalized);
        };

        if (identity.name) {
            addFact('identity:name', `Your name is ${identity.name}.`);
        }
        if (identity.creator) {
            addFact('identity:creator', identity.creator === identity.name
                ? 'You created me, SUNDAY.'
                : `${identity.creator} created me, SUNDAY.`);
        }
        if (identity.favoriteCodingLanguage) {
            addFact('preference:favorite_coding_language', `Your favorite coding language is ${identity.favoriteCodingLanguage}.`);
        }

        Object.entries(profile.favorites || {})
            .filter(([label]) => label !== 'coding language')
            .filter(([label]) => label !== 'language' || !identity.favoriteCodingLanguage)
            .slice(0, 5)
            .forEach(([label, value]) => {
                if (value) {
                    addFact(`favorite:${label}`, `Your favorite ${label} is ${value}.`);
                }
            });

        const pinned = Array.isArray(profile.pinnedMemories) ? profile.pinnedMemories : [];
        pinned
            .filter((entry) => (
                entry
                && !this.isLowValueMemoryLine(entry.content)
                && !this.isRawPreferenceLine(entry.content)
                && !this.isDuplicateProfileMemory(entry.content, identity, profile.favorites || {})
            ))
            .slice(0, 3)
            .forEach((entry) => addFact(`memory:${entry.id}`, this.humanizeMemoryLine(entry.content)));

        const activeTaskCount = Array.isArray(profile.activeTasks) ? profile.activeTasks.length : 0;
        const extra = activeTaskCount > 0
            ? ` I am also tracking ${activeTaskCount} active task${activeTaskCount === 1 ? '' : 's'} for you.`
            : '';

        return {
            facts,
            response: facts.length > 0
                ? `Here is what I know about you: ${facts.join(' ')}${extra}`
                : "I don't have any reliable personal information stored about you yet. Tell me something about yourself and I'll remember it."
        };
    }

    isRawPreferenceLine(content = '') {
        return /^[a-z][a-z0-9_ -]{1,50}\s*:\s*.+$/i.test(String(content || '').trim());
    }

    isLowValueMemoryLine(content = '') {
        const text = String(content || '').toLowerCase();
        return text.includes('memory test marker:')
            || text.includes('semantic marker memory:')
            || text.includes('memory test conversation:')
            || text.includes('task_memory_test')
            || text.includes('improving memory and task persistence');
    }

    isDuplicateProfileMemory(content = '', identity = {}, favorites = {}) {
        const text = String(content || '').toLowerCase();
        if (identity.name && /\b(user name|my name is|name)\b/.test(text)) {
            return true;
        }
        if (identity.creator && /\b(created sunday|created me|creator|created you|made sunday|built sunday)\b/.test(text)) {
            return true;
        }
        if (identity.favoriteCodingLanguage && /\bcoding language\b/.test(text)) {
            return true;
        }

        return Object.entries(favorites || {}).some(([label, value]) => (
            value
            && text.includes(String(label).toLowerCase())
            && text.includes(String(value).toLowerCase())
        ));
    }

    humanizeMemoryLine(content = '') {
        return String(content || '')
            .replace(/^User preference\s+/i, 'Your ')
            .replace(/^User favorite\s+/i, 'Your favorite ')
            .replace(/^User name is\s+/i, 'Your name is ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/([^.!?])$/, '$1.');
    }

    getStatus() {
        return {
            agent: this.name,
            active: true,
            capabilities: [
                'remember',
                'recall',
                'search',
                'recentConversations',
                'stats',
                'deleteMemory',
                'updateImportance',
                'resetMemory',
                'profileSummary'
            ]
        };
    }
}

const noraAgent = new NoraAgent();

module.exports = noraAgent;
