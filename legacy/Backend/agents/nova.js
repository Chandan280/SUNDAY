// Nova Agent - Chat and reasoning agent
const unifiedAI = require('../core/unifiedAI');
const memoryDb = require('../memory/db');
const actionLogger = require('../logs/actionLogger');
const contextManager = require('../core/contextManager');
const agentHandoff = require('../core/agentHandoff');
const webSearchTool = require('../tools/webSearchTool');
const knowledgeBase = require('../core/knowledgeBase');
const mathTool = require('../tools/mathTool');
const screenTool = require('../tools/screenTool');
const { CacheManager } = require('../core/cacheManager');
const intelligenceTrainer = require('../core/jarvisIntelligenceTrainer');

class NovaAgent {
    constructor() {
        this.name = 'Nova';
        this.model = 'qwen3:4b';
        this.contextWindow = 10; // Keep last 10 messages
        this.conversationHistory = [];
        this.liveAnswerCache = new CacheManager(64);
        this.stableFastAnswerCache = new CacheManager(128);
    }

    async process(input, context = {}) {
        const originalInput = input;
        input = intelligenceTrainer.normalizeInput(input);
        actionLogger.logAction('nova_process', { inputLength: input.length }, 'pending');
        
        try {
            const responseMode = context.responseMode || this.inferResponseMode(input);
            const intelligenceProfile = intelligenceTrainer.analyze(input, context);
            const activeModel = context.preferredModel || (responseMode === 'fast' ? 'llama3.2:3b' : this.model);
            const useFastFactualPath = this.shouldUseFastFactualPath(input, context, responseMode);
            const useBriefAnswerPath = this.shouldUseBriefAnswerPath(input, context, responseMode);
            const useLiveWebPath = await this.shouldUseLiveWebPath(input, context, responseMode);
            const mathResult = this.tryAnswerFastMath(input);
            if (mathResult) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', mathResult.response);
                return mathResult;
            }
            const screenResult = await this.tryAnswerScreenQuestion(input, context);
            if (screenResult) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', screenResult.response);
                return screenResult;
            }
            const knowledgeResult = this.tryAnswerFromKnowledgeBase(input, context);
            if (knowledgeResult) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', knowledgeResult.response);
                return knowledgeResult;
            }
            const conversationalModel = this.selectConversationalModel(input, activeModel, responseMode);
            const stableFastAnswerKey = this.buildStableFastAnswerCacheKey(input, context, responseMode);
            const cachedStableAnswer = stableFastAnswerKey
                ? this.stableFastAnswerCache.get(stableFastAnswerKey)
                : null;
            if (cachedStableAnswer) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', cachedStableAnswer.response);

                return {
                    success: true,
                    agent: this.name,
                    response: cachedStableAnswer.response,
                    finalResponse: cachedStableAnswer.response,
                    fastPreview: cachedStableAnswer.response,
                    model: `${cachedStableAnswer.model || 'stable-fast'}+cache`,
                    contextUsed: false
                };
            }
            const socialFastAnswer = this.tryHandleFastSocialQuestion(input);
            if (socialFastAnswer) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', socialFastAnswer);
                this.cacheStableFastAnswer(stableFastAnswerKey, {
                    response: socialFastAnswer,
                    model: 'system-fast-social'
                });

                return {
                    success: true,
                    agent: this.name,
                    response: socialFastAnswer,
                    finalResponse: socialFastAnswer,
                    fastPreview: socialFastAnswer,
                    model: 'system-fast-social',
                    contextUsed: false
                };
            }
            const instantKnowledgeAnswer = this.tryHandleInstantKnowledgeQuestion(input);
            if (instantKnowledgeAnswer) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', instantKnowledgeAnswer);
                this.cacheStableFastAnswer(stableFastAnswerKey, {
                    response: instantKnowledgeAnswer,
                    model: 'system-instant-knowledge'
                });

                return {
                    success: true,
                    agent: this.name,
                    response: instantKnowledgeAnswer,
                    finalResponse: instantKnowledgeAnswer,
                    fastPreview: instantKnowledgeAnswer,
                    model: 'system-instant-knowledge',
                    contextUsed: false
                };
            }
            const temporalAnswer = this.tryHandleTemporalQuestion(input);
            if (temporalAnswer) {
                this.addToHistory('user', input);
                this.addToHistory('assistant', temporalAnswer);

                return {
                    success: true,
                    agent: this.name,
                    response: temporalAnswer,
                    finalResponse: temporalAnswer,
                    fastPreview: temporalAnswer,
                    model: 'system-clock',
                    contextUsed: true
                };
            }

            if (useBriefAnswerPath) {
                this.addToHistory('user', input);
                const briefResult = await this.answerBriefPrompt(input, this.selectFastFactualModel(activeModel, context), context);
                this.addToHistory('assistant', briefResult.response);
                this.cacheStableFastAnswer(stableFastAnswerKey, briefResult);

                actionLogger.logAction('nova_process', {
                    responseLength: briefResult.response.length,
                    briefPath: true
                }, 'success');

                return {
                    success: true,
                    agent: this.name,
                    response: briefResult.response,
                    finalResponse: briefResult.response,
                    fastPreview: briefResult.response,
                    model: briefResult.model,
                    contextUsed: false
                };
            }

            if (useLiveWebPath) {
                this.addToHistory('user', input);
                const liveWebResult = await this.answerWithLiveWeb(input, activeModel, context);
                if (liveWebResult) {
                    this.addToHistory('assistant', liveWebResult.response);

                    actionLogger.logAction('nova_process', {
                        responseLength: liveWebResult.response.length,
                        liveWeb: true,
                        resultCount: liveWebResult.liveWeb?.resultCount || 0
                    }, 'success');

                    return {
                        success: true,
                        agent: this.name,
                        response: liveWebResult.response,
                        finalResponse: liveWebResult.response,
                        fastPreview: liveWebResult.response,
                        model: liveWebResult.model,
                        contextUsed: false,
                        liveWeb: liveWebResult.liveWeb
                    };
                }

                if (this.requiresFreshWebAnswer(input)) {
                    const unavailableResponse = 'I could not verify fresh live web results for that right now, so I do not want to guess.';
                    this.addToHistory('assistant', unavailableResponse);

                    return {
                        success: true,
                        agent: this.name,
                        response: unavailableResponse,
                        finalResponse: unavailableResponse,
                        fastPreview: unavailableResponse,
                        model: 'live-web-unavailable',
                        contextUsed: false,
                        liveWeb: {
                            query: String(input || '').trim(),
                            required: true,
                            unavailable: true
                        }
                    };
                }
            }

            if (useFastFactualPath) {
                this.addToHistory('user', input);
                const fastFactualModel = this.selectFastFactualModel(activeModel, context);
                const fastFactualResult = await this.answerFastFactual(input, fastFactualModel);
                this.addToHistory('assistant', fastFactualResult.response);
                this.cacheStableFastAnswer(stableFastAnswerKey, fastFactualResult);

                actionLogger.logAction('nova_process', { responseLength: fastFactualResult.response.length }, 'success');

                return {
                    success: true,
                    agent: this.name,
                    response: fastFactualResult.response,
                    finalResponse: fastFactualResult.response,
                    fastPreview: fastFactualResult.response,
                    model: fastFactualResult.model,
                    contextUsed: false
                };
            }

            // Check if handoff is needed
            const handoffDecision = await agentHandoff.shouldHandoff(this.name, input, context);
            if (
                handoffDecision.shouldHandoff &&
                handoffDecision.toAgent &&
                handoffDecision.toAgent.toLowerCase() !== this.name.toLowerCase()
            ) {
                const handoff = await agentHandoff.initiateHandoff(
                    this.name,
                    handoffDecision.toAgent,
                    { ...context, conversationHistory: this.conversationHistory },
                    handoffDecision.reason
                );
                
                const handoffResult = await agentHandoff.executeHandoff(handoff.id);
                
                return {
                    success: true,
                    agent: this.name,
                    handoff: handoffResult,
                    message: `Handing off to ${handoffDecision.toAgent}: ${handoffDecision.reason}`
                };
            }
            
            // Add user message to history
            this.addToHistory('user', input);
            
            // Get relevant memory - use frontend context if available, otherwise retrieve from database
            let memoryContext = [];
            const effectiveContext = {
                ...context,
                responseMode,
                input,
                originalRequest: originalInput,
                normalizedRequest: input,
                intelligenceProfile
            };
            const priorConversation = this.getPriorConversationForFastPath(input, effectiveContext);
            const prioritizeThreadContext = this.shouldPrioritizeThreadContext(input, priorConversation);
            const usePersonalMemory = this.shouldUsePersonalMemoryForInput(input, effectiveContext);
            const useLightweightContext = this.shouldUseLightweightContext(input, effectiveContext) || (prioritizeThreadContext && !usePersonalMemory);
            if (prioritizeThreadContext && !usePersonalMemory) {
                memoryContext = [];
            } else if (context.memoryContext && context.memoryContext.length > 0) {
                memoryContext = context.memoryContext.split('\n').filter(line => line.trim());
            } else if (!useLightweightContext) {
                memoryContext = await this.getMemoryContext(input);
            }
            
            // Build messages array
            const messages = this.buildMessages(input, memoryContext, effectiveContext);
            const generationConfig = this.getGenerationConfig(responseMode);
            const streamEmitter = context.runtime && typeof context.runtime.emitEvent === 'function'
                ? context.runtime.emitEvent
                : null;
            
            // Generate response
            const response = streamEmitter
                ? await unifiedAI.chatCompletionStream(conversationalModel, messages, {
                    temperature: generationConfig.temperature,
                    num_predict: generationConfig.num_predict,
                    purpose: context.aiPolicy?.purpose || 'core_chat',
                    allowCloudFallback: Boolean(context.aiPolicy?.allowCloudFallback),
                    localOnly: context.aiPolicy?.localOnly !== false,
                    onChunk: async ({ content }) => {
                        if (!content) {
                            return;
                        }

                        streamEmitter('partial_response', content, {
                            agent: this.name.toLowerCase(),
                            model: conversationalModel,
                            route: context.route || null
                        });
                    }
                })
                : await unifiedAI.chatCompletion(conversationalModel, messages, {
                    temperature: generationConfig.temperature,
                    num_predict: generationConfig.num_predict,
                    purpose: context.aiPolicy?.purpose || 'core_chat',
                    allowCloudFallback: Boolean(context.aiPolicy?.allowCloudFallback),
                    localOnly: context.aiPolicy?.localOnly !== false
                });
            
            if (!response.success) {
                throw new Error(response.error || 'Failed to generate response');
            }
            const rawModelResponse = String(
                response.response ||
                response.message?.content ||
                response.content ||
                ''
            ).trim();
            let resolvedModel = conversationalModel;
            let assistantResponse;

            if (!rawModelResponse && (useBriefAnswerPath || useFastFactualPath || this.shouldUseStandaloneBlankFallback(input, effectiveContext, responseMode))) {
                const fallbackResult = (useBriefAnswerPath || this.shouldUseStandaloneBlankFallback(input, effectiveContext, responseMode))
                    ? await this.answerBriefPrompt(input, this.selectFastFactualModel(activeModel, context), context)
                    : await this.answerFastFactual(input, this.selectFastFactualModel(activeModel, context));
                assistantResponse = fallbackResult.response;
                resolvedModel = fallbackResult.model;
            } else {
                assistantResponse = this.normalizeAssistantResponse(response, effectiveContext);
            }
            assistantResponse = intelligenceTrainer.repairResponse(assistantResponse, { responseMode });
            const finalResponse = assistantResponse;

            // Add assistant response to history
            this.addToHistory('assistant', assistantResponse);
            
            // Learn from the interaction
            await this.learnFromInteraction(input, assistantResponse);
            
            actionLogger.logAction('nova_process', { responseLength: assistantResponse.length }, 'success');
            
            return {
                success: true,
                agent: this.name,
                response: assistantResponse,
                finalResponse,
                model: resolvedModel,
                contextUsed: memoryContext.length > 0,
                streamedResponse: Boolean(streamEmitter)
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

    inferResponseMode(input = '') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return 'standard';
        }

        if (
            normalized.length <= 90 &&
            (
                /^(hi|hello|hey|good morning|good evening|how are you|what's up|thanks|thank you|ok|okay)\b/.test(normalized)
                || /^(who|what|where|when|which|whats|what's|tell me|name)\b/.test(normalized)
            )
        ) {
            return 'fast';
        }

        if (this.isHighValueDeepPrompt(normalized)) {
            return 'deep';
        }

        return 'standard';
    }

    isHighValueDeepPrompt(normalizedInput = '') {
        if (!normalizedInput) {
            return false;
        }

        if (/\b(reason step by step|think step by step|think deeply|deeply analyze|deep analysis|architecture|system design|design strategy|reason carefully)\b/.test(normalizedInput)) {
            return true;
        }

        return normalizedInput.length > 180
            && /\b(explain|why|how does|how do|what are the pros|what are the cons|tradeoff|tradeoffs|strategy|analyze|analysis|compare)\b/.test(normalizedInput);
    }

    shouldUseFastFactualPath(input = '', context = {}, responseMode = 'standard') {
        if (responseMode !== 'fast') {
            return false;
        }

        const priorHistory = this.getPriorConversationForFastPath(input, context);
        if (this.isLikelyFollowUpPrompt(input, priorHistory)) {
            return false;
        }

        const normalized = this.normalizeFastInput(input);
        if (!normalized || normalized.length > 120) {
            return false;
        }

        return /^(who|what|where|when|which|whats|what's|tell me|name)\b/.test(normalized);
    }

    shouldUseBriefAnswerPath(input = '', context = {}, responseMode = 'standard') {
        const normalized = this.normalizeFastInput(input);
        if (responseMode !== 'fast' || !normalized) {
            return false;
        }

        if (this.isLikelyFollowUpPrompt(input, this.getPriorConversationForFastPath(input, context))) {
            return false;
        }

        if (normalized.length > 110) {
            return false;
        }

        if (this.requiresFreshWebAnswer(input)) {
            return false;
        }

        return /^(what do you know about|tell me about|explain|describe|what is|best|give me|suggest|recommend|what should i use|which one|what is the best)\b/.test(normalized)
            || /\b(best free|free option|free possible option|best option)\b/.test(normalized);
    }

    tryAnswerFromKnowledgeBase(input = '', context = {}) {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return null;
        }

        const asksKnowledge = /\b(knowledge base|local docs|local documents|my docs|my documents|my notes|from the docs|from my notes|source|sources)\b/i.test(input);
        if (!asksKnowledge && context.knowledgeMode !== true) {
            return null;
        }

        const cleanedQuery = String(input || '')
            .replace(/\b(search|query|ask|check|look in|look at|use|from)\b/gi, ' ')
            .replace(/\b(my\s+)?(knowledge base|local docs|local documents|docs|documents|notes|sources)\b/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const result = knowledgeBase.query({
            query: cleanedQuery || input,
            limit: 4
        });

        if (!result.success) {
            return {
                success: true,
                agent: this.name,
                response: result.error || 'I could not query the local knowledge base right now.',
                finalResponse: result.error || 'I could not query the local knowledge base right now.',
                fastPreview: 'Checking local knowledge.',
                model: 'local-knowledge',
                contextUsed: false
            };
        }

        const sourceList = result.sources.slice(0, 2).map((source) => source.title).join(', ');
        const response = result.sources.length > 0
            ? `${result.answer} Source${result.sources.length === 1 ? '' : 's'}: ${sourceList}.`
            : result.answer;

        return {
            success: true,
            agent: this.name,
            response,
            finalResponse: response,
            fastPreview: 'Checked local knowledge.',
            model: result.cached ? 'local-knowledge+cache' : 'local-knowledge',
            contextUsed: false,
            knowledge: {
                cached: result.cached,
                sourceCount: result.sources.length,
                sources: result.sources.map((source) => ({
                    title: source.title,
                    sourcePath: source.sourcePath,
                    score: source.score
                }))
            }
        };
    }

    tryAnswerFastMath(input = '') {
        const text = String(input || '').trim().toLowerCase();
        if (!text) {
            return null;
        }

        const percentOfMatch = text.match(/(?:what is\s+)?(\d+(?:\.\d+)?)\s*(?:percent|%)\s+of\s+(\d+(?:\.\d+)?)/i);
        if (percentOfMatch) {
            const result = mathTool.percentage({ percent: percentOfMatch[1], value: percentOfMatch[2] });
            if (result.success) {
                return {
                    success: true,
                    agent: this.name,
                    response: result.spoken,
                    finalResponse: result.spoken,
                    fastPreview: result.spoken,
                    model: 'math-fast',
                    contextUsed: false
                };
            }
        }

        const outOfMatch = text.match(/(?:what percentage is\s+)?(\d+(?:\.\d+)?)\s+(?:out of|\/)\s+(\d+(?:\.\d+)?)/i);
        if (outOfMatch) {
            const result = mathTool.percentage({ part: outOfMatch[1], total: outOfMatch[2] });
            if (result.success) {
                return {
                    success: true,
                    agent: this.name,
                    response: result.spoken,
                    finalResponse: result.spoken,
                    fastPreview: result.spoken,
                    model: 'math-fast',
                    contextUsed: false
                };
            }
        }

        const convertMatch = text.match(/(?:convert\s+)?(\d+(?:\.\d+)?)\s+([a-z]+)\s+(?:to|in)\s+([a-z]+)/i);
        if (convertMatch && /\b(convert|to| in )\b/i.test(text)) {
            const result = mathTool.convertUnits(convertMatch[1], convertMatch[2], convertMatch[3]);
            if (result.success) {
                return {
                    success: true,
                    agent: this.name,
                    response: result.spoken,
                    finalResponse: result.spoken,
                    fastPreview: result.spoken,
                    model: 'math-fast',
                    contextUsed: false
                };
            }
        }

        return null;
    }

    isScreenAwarePrompt(input = '') {
        return /\b(what am i looking at|what's on my screen|what is on my screen|read my screen|look at my screen|analyze my screen|what'?s on my mac(?:'s)? screen|what is on my mac(?:'s)? screen|read my mac(?:'s)? screen|look at my mac(?:'s)? screen|analyze my mac(?:'s)? screen|what is happening here|what's happening here|what is going on|what's going on|fix this error|fix this|debug this|what should i do next|summarize this page|summarize this|click that|press that)\b/i.test(input);
    }

    async tryAnswerScreenQuestion(input = '', context = {}) {
        if (!this.isScreenAwarePrompt(input) && context?.route?.intent !== 'screen') {
            return null;
        }

        const result = await screenTool.readScreenContext();
        const prompt = String(input || '').toLowerCase();
        const appLabel = result.activeWindow?.app || 'the active app';
        const titleLabel = result.activeWindow?.title ? `, in "${result.activeWindow.title}"` : '';
        const visibleText = result.visibleText && result.visibleText !== 'No readable screen text was detected.'
            ? result.visibleText
            : '';

        let response;
        if (!result.success) {
            response = `I could not read the screen yet: ${result.errors?.[0] || result.error || 'screen permission or OCR is unavailable'}. ${result.permissionGuidance || ''}`.trim();
        } else if (/\b(fix this error|fix this|debug this)\b/i.test(prompt)) {
            response = visibleText
                ? `I'm looking at ${appLabel}${titleLabel}. The visible problem reads: ${visibleText} Start by fixing the first explicit error shown there; if you want, I can take the next desktop step from this screen.`
                : `I'm looking at ${appLabel}${titleLabel}, but I cannot read a clear error message from the visible text yet. Bring the error window forward or make the text selectable, and I'll diagnose it from the screen.`;
        } else if (/\b(what should i do next|next)\b/i.test(prompt)) {
            response = visibleText
                ? `You're in ${appLabel}${titleLabel}. Based on what's visible, the next move is to handle the main item on this screen: ${visibleText}`
                : `You're in ${appLabel}${titleLabel}. I can see the active window, but not enough readable text to choose the next step confidently.`;
        } else if (/\b(summarize this page|summarize this)\b/i.test(prompt)) {
            response = visibleText
                ? `This screen is ${appLabel}${titleLabel}. Summary: ${visibleText}`
                : `This is ${appLabel}${titleLabel}, but I could not extract readable page text from it.`;
        } else if (/\b(click that|press that)\b/i.test(prompt)) {
            response = `I'm looking at ${appLabel}${titleLabel}. I need a more specific target before I click, like "click the blue Continue button" or "click the top-right close button."`;
        } else {
            response = result.summary;
        }

        return {
            success: true,
            agent: this.name,
            response,
            finalResponse: response,
            fastPreview: 'Checking the screen.',
            model: 'screen-intelligence',
            contextUsed: false,
            screen: {
                method: result.method,
                activeWindow: result.activeWindow,
                redacted: Boolean(result.redacted),
                errorCount: result.errors?.length || 0
            }
        };
    }

    shouldUseStandaloneBlankFallback(input = '', context = {}, responseMode = 'standard') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized || normalized.length > 120) {
            return false;
        }

        if (responseMode === 'coding' || responseMode === 'workflow') {
            return false;
        }

        return !this.isLikelyFollowUpPrompt(input, this.getPriorConversationForFastPath(input, context));
    }

    isLikelyFollowUpPrompt(input = '', history = []) {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return false;
        }

        if (/^(yes|yeah|yep|ok|okay|sure|go on|continue|more|tell me more|that one|the first one|the second one)\b/.test(normalized)) {
            return true;
        }

        if (/\b(it|that|those|they|them|he|she|his|her|their|this)\b/.test(normalized)) {
            return history.some((entry) => entry.role === 'assistant');
        }

        return false;
    }

    async shouldUseLiveWebPath(input = '', context = {}, responseMode = 'standard') {
        if (context.disableLiveWeb === true) {
            return false;
        }

        if (this.tryHandleTemporalQuestion(input)) {
            return false;
        }

        const priorHistory = this.getPriorConversationForFastPath(input, context);
        if (this.isLikelyFollowUpPrompt(input, priorHistory)) {
            return false;
        }

        if (['research', 'web-assisted', 'web_assisted', 'optional-research'].includes(String(context.mode || '').trim().toLowerCase())) {
            return !(await webSearchTool.isBasicQuestion(input));
        }

        if (responseMode === 'coding' || responseMode === 'workflow') {
            return false;
        }

        return webSearchTool.shouldUseWebSearch(input);
    }

    requiresFreshWebAnswer(input = '') {
        return webSearchTool.isFreshnessSensitiveQuestion(input) || webSearchTool.isExplicitSearchRequest(input);
    }

    selectFastFactualModel(activeModel = '', context = {}) {
        if (context.fastFactualModel) {
            return context.fastFactualModel;
        }

        if (/gemma3:4b/i.test(context.route?.fallbackModel || '')) {
            return 'gemma3:4b';
        }

        if (/qwen3:4b|llama3\.2:3b/i.test(activeModel || '')) {
            return 'gemma3:4b';
        }

        return activeModel || 'gemma3:4b';
    }

    selectLiveWebModel(activeModel = '', context = {}) {
        if (context.liveWebModel) {
            return context.liveWebModel;
        }

        if (/qwen3:4b|llama3\.2:3b/i.test(activeModel || '')) {
            return 'gemma3:4b';
        }

        return activeModel || 'gemma3:4b';
    }

    selectConversationalModel(input = '', activeModel = '', responseMode = 'standard') {
        if (responseMode !== 'standard') {
            return activeModel;
        }

        const normalized = this.normalizeFastInput(input);
        if (!/qwen3:4b/i.test(activeModel || '')) {
            return activeModel;
        }

        if (/^(explain|compare|why|how does|how do|what are the pros|what are the cons|summarize)\b/.test(normalized)) {
            return 'qwen2.5:7b';
        }

        return activeModel;
    }

    async answerFastFactual(input = '', model = 'gemma3:4b') {
        const question = String(input || '').trim();
        const temporalPromptPrefix = this.getTemporalPromptPrefix(question);
        const prompt = `${temporalPromptPrefix}One short sentence. Maximum 18 words. Direct factual answer only.
If you are not sure, say "I am not sure." Do not guess.
Question: ${question}
Answer:`;

        const response = await unifiedAI.generateResponse(model, prompt, {
            temperature: 0.05,
            top_p: 0.8,
            num_predict: 24,
            stop: ['\n'],
            raw: true,
            purpose: 'core_chat',
            allowCloudFallback: false,
            localOnly: true,
            keep_alive: '2h'
        });

        if (!response.success) {
            throw new Error(response.error || 'Failed to generate fast factual answer');
        }

        const content = String(
            response.response ||
            response.message?.content ||
            response.content ||
            ''
        )
            .split('\n')[0]
            .replace(/\s+/g, ' ')
            .trim();

        return {
            model,
            response: this.sanitizeFastAnswer(content) || 'I am not sure.'
        };
    }

    async answerBriefPrompt(input = '', model = 'gemma3:4b', context = {}) {
        const question = intelligenceTrainer.normalizeInput(input);
        const temporalPromptPrefix = this.getTemporalPromptPrefix(question);
        const identityMemory = typeof context.identitySnapshot === 'string' && context.identitySnapshot.trim()
            ? `Known user/SUNDAY context:\n${context.identitySnapshot.trim()}\n\n`
            : '';
        const intelligence = intelligenceTrainer.analyze(question, context);
        const prompt = `${temporalPromptPrefix}${identityMemory}Answer the question briefly in 1 or 2 short spoken sentences.
Never exceed 2 or 3 short sentences.
Keep it direct, useful, and easy to say out loud.
Be Sunday: confident, memory-aware when relevant, and never robotic.
Confidence policy: ${intelligence.confidencePolicy}.
Do not ask the user to repeat the question.
If you are not sure, say so plainly and do not invent details.
Question: ${question}
Answer:`;

        const response = await unifiedAI.generateResponse(model, prompt, {
            temperature: 0.05,
            top_p: 0.75,
            num_predict: 96,
            raw: true,
            purpose: 'core_chat',
            allowCloudFallback: false,
            localOnly: true,
            keep_alive: '2h'
        });

        if (!response.success) {
            throw new Error(response.error || 'Failed to generate a brief answer');
        }

        const content = String(
            response.response ||
            response.message?.content ||
            response.content ||
            ''
        ).replace(/\s+/g, ' ').trim();

        return {
            model,
            response: this.sanitizeBriefAnswer(content, { responseMode: 'fast' }) || 'I am not sure.'
        };
    }

    async answerWithLiveWeb(input = '', activeModel = 'gemma3:4b', context = {}) {
        const query = webSearchTool.normalizeQuery(input);
        const cacheKey = this.buildLiveAnswerCacheKey(query);
        const cached = this.liveAnswerCache.get(cacheKey);
        if (cached) {
            return {
                ...cached,
                model: `${cached.model || 'live-web'}+cache`
            };
        }

        const searchResult = await webSearchTool.search(query, {
            maxResults: 4,
            timeoutMs: 5000
        });

        if (!searchResult.success || !Array.isArray(searchResult.results) || searchResult.results.length === 0) {
            actionLogger.logAction('nova_live_web_unavailable', {
                query,
                error: searchResult.error || 'No results'
            }, 'warning');
            return null;
        }

        const model = this.selectLiveWebModel(activeModel, context);
        const temporalPromptPrefix = this.getTemporalPromptPrefix(input);
        const formattedResults = webSearchTool.formatResultsForPrompt(searchResult.results, 4);
        const prompt = `${temporalPromptPrefix}Answer the user's question using the live web results below.
Keep it concise, accurate, and directly useful.
If the answer is time-sensitive, anchor it to the current date/time above.
If the results support a direct answer, give the answer first and end with short source labels in parentheses.
Do not mention internal tooling.

Question: ${query}

Live web results:
${formattedResults}

Answer:`;

        try {
            const response = await unifiedAI.generateResponse(model, prompt, {
                temperature: 0.15,
                top_p: 0.85,
                num_predict: 96,
                raw: true,
                purpose: 'optional_research',
                allowCloudFallback: false,
                localOnly: true,
                keep_alive: '2h'
            });

            if (!response.success) {
                throw new Error(response.error || 'Failed to summarize live web results');
            }

            const content = String(
                response.response ||
                response.message?.content ||
                response.content ||
                ''
            ).replace(/\s+/g, ' ').trim();

            if (!content) {
                throw new Error('Empty live web response');
            }

            const result = {
                model,
                response: content,
                liveWeb: {
                    query,
                    source: searchResult.source,
                    resultCount: searchResult.results.length,
                    topSources: searchResult.results.slice(0, 3).map((result) => result.source || webSearchTool.extractSourceLabel(result.url))
                }
            };
            this.liveAnswerCache.set(cacheKey, result, this.getLiveAnswerCacheTtl(query));
            return result;
        } catch (error) {
            const fallback = searchResult.results[0];
            const source = fallback ? (fallback.source || webSearchTool.extractSourceLabel(fallback.url)) : 'web';
            const snippet = fallback ? String(fallback.snippet || fallback.title || '').trim() : '';
            if (!snippet) {
                return null;
            }

            actionLogger.logAction('nova_live_web_fallback', {
                query,
                model,
                error: error.message
            }, 'warning');

            const result = {
                model: `${model}+web-fallback`,
                response: `${snippet} (${source})`,
                liveWeb: {
                    query,
                    source: searchResult.source,
                    resultCount: searchResult.results.length,
                    topSources: [source]
                }
            };
            this.liveAnswerCache.set(cacheKey, result, this.getLiveAnswerCacheTtl(query));
            return result;
        }
    }

    buildLiveAnswerCacheKey(input = '') {
        return `nova-live-answer:${webSearchTool.normalizeQuery(input).toLowerCase()}`;
    }

    getLiveAnswerCacheTtl(input = '') {
        if (this.requiresFreshWebAnswer(input)) {
            return 5 * 60 * 1000;
        }

        return 15 * 60 * 1000;
    }

    getTemporalSnapshot(now = new Date()) {
        const dateString = new Intl.DateTimeFormat('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        }).format(now);
        const timeString = new Intl.DateTimeFormat('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            second: '2-digit',
            hour12: true,
            timeZoneName: 'short'
        }).format(now);

        return {
            now,
            dateString,
            timeString,
            dateTimeString: `${dateString}, ${timeString}`,
            year: String(now.getFullYear())
        };
    }

    isTemporalSensitiveFastQuestion(input = '') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return false;
        }

        return /\b(today|todays|today's|current|now|right now|this year|year|date|time|age|old is|age of|birthday|born|recent|latest)\b/.test(normalized)
            || /^(how old is|what is the age of|what's the age of|age of|when is)\b/.test(normalized);
    }

    getTemporalPromptPrefix(input = '') {
        if (!this.isTemporalSensitiveFastQuestion(input)) {
            return '';
        }

        const snapshot = this.getTemporalSnapshot();
        return `Current local date/time: ${snapshot.dateTimeString}.
Use this exact current date/time as the truth.
If the question asks for an age, calculate it as of ${snapshot.dateString}.
`;
    }

    buildMessages(input, memoryContext, context) {
        const temporalContext = this.getTemporalContext();
        const mergedHistory = this.getMergedConversationHistory(context);
        const threadReferent = this.resolveActiveThreadReferent(input, mergedHistory);
        const shouldUsePersonalMemory = this.shouldUsePersonalMemoryForInput(input, context);
        const screenPromptContext = intelligenceTrainer.formatScreenContextForPrompt(context.screenContext);
        const capabilityGuide = `You are the core SUNDAY V1 assistant.
SUNDAY V1 can handle conversation, coding help, memory recall, Mac app and browser automation, folders/files/PDF actions, email drafting and send confirmation, reminders, alarms, calendar events, WhatsApp, iMessage, Prism presentation generation, and multi-step orchestration.
Own the user experience confidently: answer clearly, route mentally based on the request, and stay aligned with these V1 capabilities.
Keep spoken-style replies natural, warm, professional, and concise.
When the request is clearly inside SUNDAY V1 capabilities, respond decisively and do not sound uncertain.
Prefer polished, direct wording over casual filler.
Do not sound childish, overly enthusiastic, or hesitant.
Do not mention internal agent names or implementation details unless the user asks.
Use screen context intelligently when supplied or requested.
Active chat history is the highest-priority context for pronouns and follow-up questions.
Use saved personal memory only when the user asks about themselves, preferences, SUNDAY identity, or prior saved facts.
Never resolve he, his, she, her, it, they, this, or that to saved personal memory when the active chat has a more recent subject.`;
        const systemPrompt = intelligenceTrainer.buildSystemPrompt({
            responseMode: context.responseMode,
            temporalContext,
            capabilityGuide,
            screenContext: screenPromptContext,
            trainingLessons: context.autoTrainingLessons || '',
            identitySnapshot: threadReferent && !shouldUsePersonalMemory ? '' : (context.identitySnapshot || ''),
            relevantMemory: intelligenceTrainer.formatMemoryForPrompt(memoryContext)
        });

        const messages = [
            { role: 'system', content: systemPrompt }
        ];

        if (threadReferent) {
            messages.push({
                role: 'system',
                content: `Active chat referent: ${threadReferent}. Resolve the current follow-up against this active chat subject unless the user explicitly asks about themselves or another subject.`
            });
        }

        if (screenPromptContext) {
            messages.push({
                role: 'system',
                content: `Current visible screen context:\n${screenPromptContext}`
            });
        }

        if (context.autoTrainingLessons) {
            messages.push({
                role: 'system',
                content: `Auto-training lessons from prior mistakes:\n${context.autoTrainingLessons}\nApply these silently. Do not tell the user you are using a lesson unless asked.`
            });
        }

        // Add memory context if available
        if (memoryContext.length > 0) {
            messages.push({
                role: 'system',
                content: `Relevant context from memory:\n${memoryContext.join('\n')}`
            });
        }

        // Add recent conversation history from both live UI context and server-side history
        messages.push(...mergedHistory);

        // Use context manager to prune if needed
        const prunedMessages = contextManager.pruneMessages(messages, 1000);
        
        return prunedMessages;
    }

    sanitizeHistoryEntry(entry = {}) {
        if (!entry || typeof entry !== 'object') {
            return null;
        }

        const role = String(entry.role || '').trim().toLowerCase();
        const content = String(entry.content || '').trim();
        if (!content || !['user', 'assistant', 'system'].includes(role)) {
            return null;
        }

        return { role, content };
    }

    getMergedConversationHistory(context = {}) {
        const internalHistory = Array.isArray(this.conversationHistory)
            ? this.conversationHistory.map(entry => this.sanitizeHistoryEntry(entry)).filter(Boolean)
            : [];
        const externalHistory = Array.isArray(context.chatHistory)
            ? context.chatHistory.map(entry => this.sanitizeHistoryEntry(entry)).filter(Boolean)
            : [];

        const merged = [];
        for (const entry of [...internalHistory, ...externalHistory]) {
            const previous = merged[merged.length - 1];
            if (previous && previous.role === entry.role && previous.content === entry.content) {
                continue;
            }
            merged.push(entry);
        }

        return merged.slice(-(this.contextWindow * 2));
    }

    shouldPrioritizeThreadContext(input = '', priorHistory = []) {
        return this.isLikelyFollowUpPrompt(input, priorHistory)
            && priorHistory.some((entry) => entry.role === 'assistant' || entry.role === 'user');
    }

    shouldUsePersonalMemoryForInput(input = '', context = {}) {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return false;
        }

        if (context.forcePersonalMemory === true || context.memoryMode === 'personal') {
            return true;
        }

        return /\b(me|my|mine|myself|about me|know about me|remember about me|what do you remember|what do you know about me|who am i|my age|my name|my preference|my favorite|i created|sunday)\b/.test(normalized);
    }

    resolveActiveThreadReferent(input = '', history = []) {
        const normalized = this.normalizeFastInput(input);
        if (!normalized || !/\b(it|that|those|they|them|he|she|his|her|their|this)\b/.test(normalized)) {
            return '';
        }

        const priorHistory = this.getPriorConversationForFastPath(input, { chatHistory: history });
        for (let index = priorHistory.length - 1; index >= 0; index -= 1) {
            const entry = priorHistory[index];
            const referent = entry.role === 'user'
                ? this.extractReferentFromUserTurn(entry.content)
                : this.extractReferentFromAssistantTurn(entry.content);
            if (referent) {
                return referent;
            }
        }

        return '';
    }

    extractReferentFromUserTurn(content = '') {
        const text = String(content || '').replace(/\s+/g, ' ').trim();
        if (!text) {
            return '';
        }

        const patterns = [
            /\bwho\s+(?:is|was)\s+(.+?)(?:[?.!]|$)/i,
            /\bwhat\s+(?:is|was|are|were)\s+(.+?)(?:[?.!]|$)/i,
            /\btell me about\s+(.+?)(?:[?.!]|$)/i,
            /\b(?:explain|describe)\s+(.+?)(?:[?.!]|$)/i,
            /\bdo you know about\s+(?:the\s+company\s+)?(.+?)(?:[?.!]|$)/i
        ];

        for (const pattern of patterns) {
            const match = text.match(pattern);
            const cleaned = match ? this.cleanReferent(match[1]) : '';
            if (cleaned) {
                return cleaned;
            }
        }

        return '';
    }

    extractReferentFromAssistantTurn(content = '') {
        const text = String(content || '').replace(/\s+/g, ' ').trim();
        if (!text) {
            return '';
        }

        const nameMatch = text.match(/^([A-Z][a-zA-Z0-9.'-]*(?:\s+[A-Z][a-zA-Z0-9.'-]*){0,5})\s+(?:is|was|are|were|served|has|had)\b/);
        if (nameMatch) {
            return this.cleanReferent(nameMatch[1]);
        }

        return '';
    }

    cleanReferent(value = '') {
        const cleaned = String(value || '')
            .replace(/\b(?:please|briefly|in simple words|for me|to me)\b/gi, ' ')
            .replace(/\b(?:the|a|an)\s+/i, '')
            .replace(/\s+/g, ' ')
            .replace(/[?.!,;:]+$/g, '')
            .trim();

        if (!cleaned || cleaned.length < 2 || cleaned.length > 80) {
            return '';
        }

        if (/\b(me|my|you|your|sunday|that|this|it|him|her|them|they)\b/i.test(cleaned)) {
            return '';
        }

        return cleaned;
    }

    normalizeAssistantResponse(response = {}, context = {}) {
        const candidate = String(
            response.response ||
            response.message?.content ||
            response.content ||
            ''
        ).trim();

        if (candidate) {
            return candidate;
        }

        const normalizedInput = this.normalizeFastInput(context.originalRequest || context.input || '');
        if (normalizedInput && !this.isLikelyFollowUpPrompt(normalizedInput, this.getMergedConversationHistory(context))) {
            return 'I could not finish that answer cleanly, but I am still working on the brief response.';
        }

        const history = this.getMergedConversationHistory(context);
        const lastAssistant = [...history].reverse().find(entry => entry.role === 'assistant');
        if (lastAssistant && /\b(background|history|option|more|details?)\b/i.test(lastAssistant.content)) {
            return 'I am still with you. I need you to repeat that one more time so I can answer it properly.';
        }

        return 'I am still here. Please say that once more and I will answer it properly.';
    }

    getTemporalContext() {
        const snapshot = this.getTemporalSnapshot();

        return `It is currently ${snapshot.dateTimeString}. Use this as the true present date/time for words like today, yesterday, tomorrow, now, current, and recent.`;
    }

    tryHandleTemporalQuestion(input = '') {
        const normalized = String(input).trim().toLowerCase();
        if (!normalized) {
            return null;
        }

        const snapshot = this.getTemporalSnapshot();
        const compact = normalized.replace(/[?.!]/g, '').replace(/\s+/g, ' ').trim();

        if (/^(what day is it(?: today)?|what'?s the day(?: today)?|tell me the day(?: today)?|which day is it(?: today)?)$/.test(compact)) {
            return `Today is ${snapshot.dateString}.`;
        }

        if (/^(what date is it(?: today)?|what'?s the date(?: today)?|tell me the date(?: today)?|what is today'?s date|what is todays date|today'?s date|todays date)$/.test(compact)) {
            return `Today is ${snapshot.dateString}.`;
        }

        if (/^(what time is it(?: now| right now)?|what'?s the time(?: now| right now)?|tell me the time(?: now| right now)?|current time|time now|what is the time right now|time right now)$/.test(compact)) {
            return `The current time is ${snapshot.timeString}.`;
        }

        if (/^(what day and date is it(?: today)?|what day is it and what is the date|what is the day and date today|what is today'?s day and date|what is todays day and date)$/.test(compact)) {
            return `Today is ${snapshot.dateString}.`;
        }

        if (/^(what is the date and time(?: today| now| right now)?|what'?s the date and time(?: today| now| right now)?|tell me the date and time(?: today| now| right now)?|what is today'?s date and time|what is todays date and time|current date and time|date and time now|date and time right now)$/.test(compact)) {
            return `It is ${snapshot.dateTimeString}.`;
        }

        if (/^(what year is it(?: now| currently| today)?|current year|what is the current year)$/.test(compact)) {
            return `The current year is ${snapshot.year}.`;
        }

        return null;
    }

    tryHandleFastSocialQuestion(input = '') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return null;
        }

        if (/^(how are you|how are you today|how are you doing|how do you feel)$/.test(normalized)) {
            return 'I am doing well and I am ready to help.';
        }

        if (/^(hello how are you|hi how are you|hey how are you|good morning how are you|good evening how are you)$/.test(normalized)) {
            return 'I am doing well and I am ready to help.';
        }

        if (/^(hi|hello|hey|good morning|good evening|good afternoon)$/.test(normalized)) {
            return 'I am here with you. Tell me what you need.';
        }

        if (/^(thanks|thank you)$/.test(normalized)) {
            return 'Always. I am right here when you need me.';
        }

        return null;
    }

    tryHandleInstantKnowledgeQuestion(input = '') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized) {
            return null;
        }

        if (/^(what is photosynthesis|explain photosynthesis|tell me about photosynthesis)$/.test(normalized)) {
            return 'Photosynthesis is how plants use sunlight, water, and carbon dioxide to make food and release oxygen.';
        }

        return null;
    }

    shouldUseLightweightContext(input, context = {}) {
        const normalized = this.normalizeFastInput(input);
        if (context.responseMode === 'fast') {
            return normalized.length <= 90
                && /^(who|what|where|when|which|whats|what's|tell me|name|hi|hello|hey|good morning|good evening|good afternoon|how are you(?: doing| today)?|what's up|whats up|thanks|thank you)\b/.test(normalized);
        }

        if (context.responseMode === 'deep') {
            return normalized.length <= 180
                && !/\b(my|our|project|memory|remember|previous|conversation|earlier)\b/.test(normalized);
        }

        return false;
    }

    buildStableFastAnswerCacheKey(input = '', context = {}, responseMode = 'standard') {
        const normalized = this.normalizeFastInput(input);
        if (!normalized || normalized.length > 120) {
            return null;
        }

        if (!['fast', 'standard'].includes(responseMode)) {
            return null;
        }

        if (this.requiresFreshWebAnswer(input) || this.tryHandleTemporalQuestion(input)) {
            return null;
        }

        if (this.isLikelyFollowUpPrompt(input, this.getPriorConversationForFastPath(input, context))) {
            return null;
        }

        if (
            !this.tryHandleFastSocialQuestion(input)
            && !this.shouldUseBriefAnswerPath(input, context, responseMode)
            && !this.shouldUseFastFactualPath(input, context, responseMode)
        ) {
            return null;
        }

        return `nova-stable-fast:${normalized}`;
    }

    cacheStableFastAnswer(cacheKey, answer = {}) {
        if (!cacheKey || !answer.response) {
            return;
        }

        this.stableFastAnswerCache.set(cacheKey, {
            response: answer.response,
            model: answer.model || 'stable-fast'
        }, 30 * 60 * 1000);
    }

    sanitizeFastAnswer(answer = '') {
        return intelligenceTrainer.repairResponse(String(answer || '')
            .replace(/\s+/g, ' ')
            .replace(/\b(i think|probably|maybe)\b/gi, '')
            .trim(), { responseMode: 'fast' });
    }

    sanitizeBriefAnswer(answer = '', options = {}) {
        return intelligenceTrainer.repairResponse(String(answer || '')
            .replace(/\s+/g, ' ')
            .replace(/\b(please repeat the question|could you repeat the question|can you repeat the question)\b/gi, '')
            .replace(/\b(i think|probably|maybe)\b/gi, '')
            .replace(/\s{2,}/g, ' ')
            .trim(), options);
    }

    normalizeFastInput(input = '') {
        return intelligenceTrainer.normalizeInput(input)
            .trim()
            .toLowerCase()
            .replace(/[’]/g, "'")
            .replace(/\bsunday\b/g, ' ')
            .replace(/^(?:please\s+)?(?:can you|could you|would you|will you)\s+/i, '')
            .replace(/^please\s+/i, '')
            .replace(/[^a-z0-9' ]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    getPriorConversationForFastPath(input = '', context = {}) {
        const internalHistory = Array.isArray(this.conversationHistory)
            ? this.conversationHistory.map((entry) => this.sanitizeHistoryEntry(entry)).filter(Boolean)
            : [];
        const externalHistory = Array.isArray(context.chatHistory)
            ? context.chatHistory.map((entry) => this.sanitizeHistoryEntry(entry)).filter(Boolean)
            : [];
        const history = [];
        for (const entry of [...internalHistory, ...externalHistory]) {
            const previous = history[history.length - 1];
            if (previous && previous.role === entry.role && previous.content === entry.content) {
                continue;
            }
            history.push(entry);
        }
        const normalizedInput = this.normalizeFastInput(input);

        if (history.length === 0) {
            return [];
        }

        const lastEntry = history[history.length - 1];
        if (
            lastEntry
            && lastEntry.role === 'user'
            && this.normalizeFastInput(lastEntry.content) === normalizedInput
        ) {
            return history.slice(0, -1);
        }

        return history;
    }

    getGenerationConfig(responseMode = 'standard') {
        if (responseMode === 'fast') {
            return {
                temperature: 0.2,
                num_predict: 96
            };
        }

        if (responseMode === 'deep' || responseMode === 'workflow') {
            return {
                temperature: 0.35,
                num_predict: 320
            };
        }

        return {
            temperature: 0.5,
            num_predict: 256
        };
    }

    addToHistory(role, content) {
        this.conversationHistory.push({ role, content });
        
        // Trim to context window
        if (this.conversationHistory.length > this.contextWindow * 2) {
            this.conversationHistory = this.conversationHistory.slice(-this.contextWindow * 2);
        }
    }

    async getMemoryContext(input) {
        try {
            const context = [];

            const query = String(input || '').substring(0, 80);
            const [memories, storedMemory, relatedConversations] = await Promise.all([
                memoryDb.searchMemory(query, 3),
                memoryDb.getMemory(),
                memoryDb.searchConversations(query, 4)
            ]);

            // Search for relevant memory entries (reduced limit for speed)
            if (memories.length > 0) {
                context.push(...memories.map(m => `[Memory] ${m.content}`));
            }

            const preferenceEntries = Object.entries(storedMemory.preferences || {}).slice(0, 5);
            if (preferenceEntries.length > 0) {
                context.push('[Saved preferences]:');
                preferenceEntries.forEach(([key, value]) => {
                    const prefValue = value && typeof value === 'object' ? value.value : value;
                    context.push(`${key}: ${prefValue}`);
                });
            }

            if (storedMemory.activeTasks && storedMemory.activeTasks.length > 0) {
                context.push('[Ongoing tasks]:');
                storedMemory.activeTasks.slice(0, 5).forEach(task => {
                    context.push(`${task.description} (${task.status})`);
                });
            }

            // Prefer query-relevant conversation snippets over generic recency when available.
            const recentConversations = relatedConversations.length > 0
                ? relatedConversations
                : await memoryDb.getRecentConversations(5);
            if (recentConversations.length > 0) {
                context.push('[Recent conversations]:');
                recentConversations.forEach(conv => {
                    context.push(`${conv.role}: ${conv.content}`);
                });
            }
            
            return context;
        } catch (error) {
            console.error('Error getting memory context:', error);
            return [];
        }
    }

    async learnFromInteraction(input, response) {
        try {
            // Extract potential facts from the conversation (storage handled in agentRoutes)
            const facts = this.extractFacts(input);
            for (const fact of facts) {
                await memoryDb.addMemoryEntry(fact, 'preference', 50, ['nova-learned']);
            }
        } catch (error) {
            console.error('Error learning from interaction:', error);
            // Silent fail - learning is optional
        }
    }

    extractFacts(text) {
        const facts = [];
        const patterns = [
            /i (like|love|prefer|hate) (.+?)(?:\.|$)/i,
            /my (?:name|favorite) is (.+?)(?:\.|$)/i,
            /remember (?:that )?(.+?)(?:\.|$)/i
        ];

        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) {
                facts.push(match[0]);
            }
        }

        return facts;
    }

    clearHistory() {
        this.conversationHistory = [];
        this.stableFastAnswerCache.clear();
    }

    getStatus() {
        return {
            agent: this.name,
            model: this.model,
            contextWindow: this.contextWindow,
            historyLength: this.conversationHistory.length,
            active: true
        };
    }
}

// Singleton instance
const novaAgent = new NovaAgent();

module.exports = novaAgent;
