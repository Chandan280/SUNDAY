const ollamaClient = require('../ollamaClient');
const actionLogger = require('../logs/actionLogger');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent';
const ALLOW_GEMINI_FALLBACK = /^(1|true|yes)$/i.test(process.env.ALLOW_GEMINI_FALLBACK || '');
const OLLAMA_CHECK_INTERVAL = 30000;
const OPTIONAL_FALLBACK_PURPOSES = new Set([
    'optional_research',
    'rare_reasoning_overflow',
    'explicit_cloud_fallback'
]);

let useOllama = true;
let lastOllamaCheck = null;

function canUseGemini() {
    return ALLOW_GEMINI_FALLBACK && !!GEMINI_API_KEY;
}

function getGeminiDisabledReason() {
    if (!ALLOW_GEMINI_FALLBACK) {
        return 'Gemini fallback disabled by policy';
    }
    if (!GEMINI_API_KEY) {
        return 'GEMINI_API_KEY not configured';
    }
    return null;
}

function normalizePolicy(options = {}) {
    const purpose = options.purpose || 'core_chat';
    return {
        purpose,
        allowCloudFallback: Boolean(options.allowCloudFallback),
        localOnly: options.localOnly !== false,
        requestLabel: options.requestLabel || purpose
    };
}

function evaluateCloudFallbackPolicy(options = {}) {
    const policy = normalizePolicy(options);

    if (!policy.allowCloudFallback) {
        return {
            policy,
            permittedByRequest: false,
            reason: 'Cloud fallback is disabled for this request.'
        };
    }

    if (!OPTIONAL_FALLBACK_PURPOSES.has(policy.purpose)) {
        return {
            policy,
            permittedByRequest: false,
            reason: `Cloud fallback is not allowed for "${policy.purpose}".`
        };
    }

    return {
        policy,
        permittedByRequest: true,
        reason: null
    };
}

function canUseGeminiForRequest(options = {}) {
    const requestPolicy = evaluateCloudFallbackPolicy(options);
    if (!requestPolicy.permittedByRequest) {
        return {
            ...requestPolicy,
            allowed: false
        };
    }

    const disabledReason = getGeminiDisabledReason();
    if (disabledReason) {
        return {
            ...requestPolicy,
            allowed: false,
            reason: disabledReason
        };
    }

    return {
        ...requestPolicy,
        allowed: true
    };
}

async function checkOllamaAvailable() {
    const now = Date.now();

    if (lastOllamaCheck && now - lastOllamaCheck < OLLAMA_CHECK_INTERVAL) {
        return useOllama;
    }

    lastOllamaCheck = now;

    try {
        const isRunning = await ollamaClient.checkOllamaRunning();
        useOllama = isRunning;

        if (!isRunning) {
            actionLogger.logAction('ollama_unavailable', { reason: 'Ollama not running' }, 'warning');
        }

        return isRunning;
    } catch (error) {
        useOllama = false;
        actionLogger.logAction('ollama_unavailable', { reason: 'Ollama check failed', error: error.message }, 'warning');
        return false;
    }
}

function buildProviderMeta(provider, policy, usedFallback = false) {
    return {
        provider,
        providerPolicy: {
            purpose: policy.purpose,
            allowCloudFallback: policy.allowCloudFallback,
            localOnly: policy.localOnly,
            usedCloudFallback: usedFallback
        }
    };
}

function formatUnavailableError(operationLabel, providerDecision, fallbackSource = null) {
    const ollamaUnavailableMessage = 'Ollama is not running. Start Ollama and try again.';
    if (providerDecision && providerDecision.policy && providerDecision.policy.localOnly) {
        return new Error(ollamaUnavailableMessage);
    }

    const reason = providerDecision.reason || getGeminiDisabledReason() || 'No provider available';
    const prefix = fallbackSource
        ? `Local ${operationLabel} failed and cloud fallback is unavailable`
        : `Local ${operationLabel} is unavailable and cloud fallback is unavailable`;
    return new Error(`${prefix}: ${reason}`);
}

async function generateResponse(model, prompt, options = {}) {
    const policyDecision = canUseGeminiForRequest(options);
    const policy = policyDecision.policy;
    const ollamaAvailable = await checkOllamaAvailable();

    if (ollamaAvailable) {
        try {
            const result = await ollamaClient.generateResponse(model, prompt, options);
            actionLogger.logAction('ai_generate', { provider: 'ollama', model, purpose: policy.purpose }, 'success');
            return { ...result, ...buildProviderMeta('ollama', policy, false) };
        } catch (error) {
            actionLogger.logAction('ai_generate', { provider: 'ollama', model, purpose: policy.purpose, error: error.message }, 'failed');
            if (policyDecision.allowed) {
                actionLogger.logAction('ai_fallback', {
                    operation: 'generate',
                    reason: 'Ollama generation failed',
                    to: 'gemini',
                    purpose: policy.purpose
                }, 'warning');
                return await generateWithGemini(prompt, options, policy);
            }

            actionLogger.logAction('ai_fallback_blocked', {
                operation: 'generate',
                purpose: policy.purpose,
                reason: policyDecision.reason
            }, 'blocked');
            throw formatUnavailableError('generation', policyDecision, 'ollama');
        }
    }

    if (policyDecision.allowed) {
        actionLogger.logAction('ai_fallback', {
            operation: 'generate',
            reason: 'Ollama not available',
            to: 'gemini',
            purpose: policy.purpose
        }, 'warning');
        return await generateWithGemini(prompt, options, policy);
    }

    actionLogger.logAction('ai_fallback_blocked', {
        operation: 'generate',
        purpose: policy.purpose,
        reason: policyDecision.reason
    }, 'blocked');
    throw formatUnavailableError('generation', policyDecision);
}

async function chatCompletion(model, messages, options = {}) {
    const policyDecision = canUseGeminiForRequest(options);
    const policy = policyDecision.policy;
    const ollamaAvailable = await checkOllamaAvailable();

    if (ollamaAvailable) {
        try {
            const result = await ollamaClient.chatCompletion(model, messages, options);
            actionLogger.logAction('ai_chat', { provider: 'ollama', model, purpose: policy.purpose }, 'success');
            return { ...result, ...buildProviderMeta('ollama', policy, false) };
        } catch (error) {
            actionLogger.logAction('ai_chat', { provider: 'ollama', model, purpose: policy.purpose, error: error.message }, 'failed');
            if (policyDecision.allowed) {
                actionLogger.logAction('ai_fallback', {
                    operation: 'chat',
                    reason: 'Ollama chat failed',
                    to: 'gemini',
                    purpose: policy.purpose
                }, 'warning');
                return await chatWithGemini(messages, options, policy);
            }

            actionLogger.logAction('ai_fallback_blocked', {
                operation: 'chat',
                purpose: policy.purpose,
                reason: policyDecision.reason
            }, 'blocked');
            throw formatUnavailableError('chat', policyDecision, 'ollama');
        }
    }

    if (policyDecision.allowed) {
        actionLogger.logAction('ai_fallback', {
            operation: 'chat',
            reason: 'Ollama not available',
            to: 'gemini',
            purpose: policy.purpose
        }, 'warning');
        return await chatWithGemini(messages, options, policy);
    }

    actionLogger.logAction('ai_fallback_blocked', {
        operation: 'chat',
        purpose: policy.purpose,
        reason: policyDecision.reason
    }, 'blocked');
    throw formatUnavailableError('chat', policyDecision);
}

function parseStructuredContent(content) {
    if (!content || typeof content !== 'string') {
        return null;
    }

    const trimmed = content.trim();
    if (!trimmed) {
        return null;
    }

    try {
        return JSON.parse(trimmed);
    } catch (error) {
        const match = trimmed.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
        if (!match) {
            return null;
        }

        try {
            return JSON.parse(match[0]);
        } catch (parseError) {
            return null;
        }
    }
}

async function chatCompletionStream(model, messages, options = {}) {
    const policyDecision = canUseGeminiForRequest(options);
    const policy = policyDecision.policy;
    const ollamaAvailable = await checkOllamaAvailable();

    if (ollamaAvailable) {
        try {
            const result = await ollamaClient.chatCompletionStream(model, messages, options);
            actionLogger.logAction('ai_chat_stream', { provider: 'ollama', model, purpose: policy.purpose }, 'success');
            return { ...result, ...buildProviderMeta('ollama', policy, false) };
        } catch (error) {
            actionLogger.logAction('ai_chat_stream', { provider: 'ollama', model, purpose: policy.purpose, error: error.message }, 'failed');
            if (policyDecision.allowed) {
                actionLogger.logAction('ai_fallback_blocked', {
                    operation: 'chat_stream',
                    purpose: policy.purpose,
                    reason: 'Streaming fallback to gemini is not implemented'
                }, 'blocked');
                throw new Error('Local chat streaming failed and cloud streaming fallback is not implemented.');
            }

            actionLogger.logAction('ai_fallback_blocked', {
                operation: 'chat_stream',
                purpose: policy.purpose,
                reason: policyDecision.reason
            }, 'blocked');
            throw formatUnavailableError('chat streaming', policyDecision, 'ollama');
        }
    }

    actionLogger.logAction('ai_fallback_blocked', {
        operation: 'chat_stream',
        purpose: policy.purpose,
        reason: policyDecision.reason || 'Ollama not available'
    }, 'blocked');
    throw formatUnavailableError('chat streaming', policyDecision);
}

async function chatStructured(model, messages, options = {}) {
    const schema = options.schema || options.format;
    if (!schema) {
        throw new Error('Structured chat requires a schema');
    }

    const result = await chatCompletion(model, messages, {
        ...options,
        format: schema
    });

    if (!result.success) {
        return result;
    }

    const parsed = parseStructuredContent(result.response);
    if (!parsed) {
        return {
            ...result,
            success: false,
            error: 'Structured chat response could not be parsed as JSON.'
        };
    }

    return {
        ...result,
        parsed
    };
}

async function generateWithGemini(prompt, options = {}, policy = normalizePolicy(options)) {
    if (!GEMINI_API_KEY) {
        throw new Error('GEMINI_API_KEY not configured');
    }

    actionLogger.logAction('ai_generate', { provider: 'gemini', purpose: policy.purpose }, 'pending');

    try {
        const response = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                contents: [{
                    parts: [{ text: prompt }]
                }],
                generationConfig: {
                    temperature: options.temperature || 0.7,
                    maxOutputTokens: options.num_predict || 2048,
                    topP: options.top_p || 0.9
                }
            })
        });

        const data = await response.json();
        if (data.error) {
            throw new Error(data.error.message);
        }

        const result = {
            success: true,
            response: data.candidates[0].content.parts[0].text,
            model: 'gemini-pro'
        };

        actionLogger.logAction('ai_generate', { provider: 'gemini', purpose: policy.purpose }, 'success');
        return { ...result, ...buildProviderMeta('gemini', policy, true) };
    } catch (error) {
        actionLogger.logAction('ai_generate', { provider: 'gemini', purpose: policy.purpose, error: error.message }, 'failed');
        throw error;
    }
}

async function chatWithGemini(messages, options = {}, policy = normalizePolicy(options)) {
    if (!GEMINI_API_KEY) {
        throw new Error('GEMINI_API_KEY not configured');
    }

    actionLogger.logAction('ai_chat', { provider: 'gemini', purpose: policy.purpose }, 'pending');

    try {
        const contents = messages.map(msg => ({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }]
        }));

        const response = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                contents,
                generationConfig: {
                    temperature: options.temperature || 0.7,
                    maxOutputTokens: options.num_predict || 2048,
                    topP: options.top_p || 0.9
                }
            })
        });

        const data = await response.json();
        if (data.error) {
            throw new Error(data.error.message);
        }

        const result = {
            success: true,
            response: data.candidates[0].content.parts[0].text,
            model: 'gemini-pro'
        };

        actionLogger.logAction('ai_chat', { provider: 'gemini', purpose: policy.purpose }, 'success');
        return { ...result, ...buildProviderMeta('gemini', policy, true) };
    } catch (error) {
        actionLogger.logAction('ai_chat', { provider: 'gemini', purpose: policy.purpose, error: error.message }, 'failed');
        throw error;
    }
}

function getPolicyStatus() {
    return {
        localCoreOnly: true,
        defaultRequestMode: 'local-only',
        optionalFallbackPurposes: Array.from(OPTIONAL_FALLBACK_PURPOSES.values()),
        alwaysLocalPurposes: [
            'core_chat',
            'core_coding',
            'task_planning',
            'communication_drafting',
            'direct_local_api',
            'routing',
            'memory',
            'system_control',
            'file_control',
            'safety'
        ]
    };
}

async function getProviderStatus() {
    const ollamaAvailable = await checkOllamaAvailable();

    return {
        ollama: {
            available: ollamaAvailable,
            inUse: useOllama
        },
        gemini: {
            available: !!GEMINI_API_KEY,
            allowed: ALLOW_GEMINI_FALLBACK,
            enabled: canUseGemini(),
            inUse: !useOllama && canUseGemini(),
            disabledReason: getGeminiDisabledReason()
        },
        currentProvider: useOllama ? 'ollama' : (canUseGemini() ? 'gemini' : 'none'),
        policy: getPolicyStatus()
    };
}

function forceProvider(provider) {
    if (provider === 'ollama' || provider === 'gemini') {
        if (provider === 'gemini' && !canUseGemini()) {
            return {
                success: false,
                error: getGeminiDisabledReason() || 'Gemini is unavailable'
            };
        }

        useOllama = provider === 'ollama';
        actionLogger.logAction('force_provider', { provider }, 'success');
        return { success: true, currentProvider: provider };
    }
    return { success: false, error: 'Invalid provider' };
}

module.exports = {
    generateResponse,
    chatCompletion,
    chatStructured,
    chatCompletionStream,
    getProviderStatus,
    getPolicyStatus,
    normalizePolicy,
    evaluateCloudFallbackPolicy,
    canUseGeminiForRequest,
    forceProvider,
    checkOllamaAvailable,
    canUseGemini
};
