const { exec, spawn } = require('child_process');
const actionLogger = require('./logs/actionLogger');
const { responseCache, queryCache } = require('./core/cacheManager');
const modelTelemetry = require('./core/modelTelemetry');
const crypto = require('crypto');

const OLLAMA_HOST = process.env.OLLAMA_HOST || '127.0.0.1';
const OLLAMA_PORT = process.env.OLLAMA_PORT || '11434';
const OLLAMA_URL = `http://${OLLAMA_HOST}:${OLLAMA_PORT}`;
const DEFAULT_HTTP_TIMEOUT_MS = 120000;
const DEFAULT_EMBED_MODEL = process.env.SUNDAY_EMBED_MODEL || 'nomic-embed-text';

const RESERVED_OPTION_KEYS = new Set([
    'system',
    'keep_alive',
    'timeoutMs',
    'onChunk',
    'format',
    'tools',
    'raw',
    'purpose',
    'allowCloudFallback',
    'localOnly',
    'requestLabel',
    'schema'
]);

// Recommended models for M4-class Macs
const RECOMMENDED_MODELS = {
    general: ['qwen3:4b', 'qwen3:8b', 'gemma3:4b', 'llama3.2:3b'],
    reasoning: ['deepseek-r1:8b', 'gpt-oss:20b', 'qwen3:8b', 'qwen3:4b'],
    coding: ['qwen2.5-coder:7b', 'qwen3:8b', 'gpt-oss:20b', 'deepseek-coder:6.7b', 'codellama:7b'],
    embedding: ['nomic-embed-text', 'mxbai-embed-large'],
    vision: ['llava', 'bakllava']
};

function createStableCacheKey(prefix, payloadParts = []) {
    const serialized = payloadParts.map((part) => {
        if (typeof part === 'string') {
            return part;
        }
        return JSON.stringify(part);
    }).join('::');

    const digest = crypto.createHash('sha256').update(serialized).digest('hex');
    return `${prefix}:${digest}`;
}

async function fetchJson(pathname, payload = null, timeoutMs = DEFAULT_HTTP_TIMEOUT_MS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(`${OLLAMA_URL}${pathname}`, {
            method: payload ? 'POST' : 'GET',
            headers: {
                'Content-Type': 'application/json'
            },
            body: payload ? JSON.stringify(payload) : undefined,
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error(`Ollama HTTP ${response.status}`);
        }

        return await response.json();
    } finally {
        clearTimeout(timeout);
    }
}

function buildInferenceOptions(options = {}) {
    const resolved = {
        temperature: options.temperature ?? 0.7,
        top_p: options.top_p ?? 0.9,
        num_predict: options.num_predict ?? 2048
    };

    for (const [key, value] of Object.entries(options)) {
        if (RESERVED_OPTION_KEYS.has(key)) {
            continue;
        }

        resolved[key] = value;
    }

    return resolved;
}

function toMilliseconds(value) {
    if (!Number.isFinite(value)) {
        return null;
    }

    return Math.round(value / 1e6);
}

function extractMetrics(response = {}, startedAt = Date.now()) {
    const totalDurationMs = toMilliseconds(response.total_duration);
    const loadDurationMs = toMilliseconds(response.load_duration);
    const promptEvalDurationMs = toMilliseconds(response.prompt_eval_duration);
    const evalDurationMs = toMilliseconds(response.eval_duration);
    const promptEvalCount = Number.isFinite(response.prompt_eval_count) ? response.prompt_eval_count : null;
    const evalCount = Number.isFinite(response.eval_count) ? response.eval_count : null;
    const tokensPerSecond = evalDurationMs && evalCount
        ? Number(((evalCount * 1000) / evalDurationMs).toFixed(2))
        : null;

    return {
        totalDurationMs,
        loadDurationMs,
        promptEvalDurationMs,
        evalDurationMs,
        promptEvalCount,
        evalCount,
        tokensPerSecond,
        wallClockMs: Date.now() - startedAt
    };
}

function recordMetrics(model, operation, options = {}, metrics = {}) {
    modelTelemetry.record({
        model,
        operation,
        purpose: options.purpose || 'core_chat',
        ...metrics
    });
}

async function checkOllamaRunning() {
    try {
        await fetchJson('/api/tags', null, 3000);
        return true;
    } catch (error) {
        return false;
    }
}

async function listModels() {
    const data = await fetchJson('/api/tags', null, 5000);
    return data.models || [];
}

function pullModel(modelName) {
    return new Promise((resolve, reject) => {
        actionLogger.logAction('ollama_pull', { modelName }, 'pending');
        
        const process = spawn('ollama', ['pull', modelName]);
        let output = '';
        let errorOutput = '';

        process.stdout.on('data', (data) => {
            output += data.toString();
        });

        process.stderr.on('data', (data) => {
            errorOutput += data.toString();
        });

        process.on('close', (code) => {
            if (code === 0) {
                actionLogger.logAction('ollama_pull', { modelName }, 'success');
                resolve({ success: true, modelName, output });
            } else {
                actionLogger.logError(new Error(errorOutput), { modelName });
                reject({ success: false, error: errorOutput });
            }
        });
    });
}

function extractOllamaError(response) {
    if (!response || typeof response !== 'object') {
        return null;
    }

    if (typeof response.error === 'string' && response.error.trim()) {
        return response.error.trim();
    }

    return null;
}

function generateResponse(model, prompt, options = {}) {
    return new Promise(async (resolve, reject) => {
        actionLogger.logAction('ollama_generate', { model, promptLength: prompt.length }, 'pending');
        const startedAt = Date.now();
        
        // Generate cache key
        const cacheKey = createStableCacheKey('ollama_generate', [model, prompt, options]);
        
        // Check cache first
        const cached = responseCache.get(cacheKey);
        if (cached) {
            actionLogger.logAction('ollama_generate_cache_hit', { model }, 'success');
            return resolve(cached.value);
        }
        
        const payload = {
            model,
            prompt,
            stream: false,
            keep_alive: options.keep_alive || '45m',
            options: buildInferenceOptions(options)
        };

        if (options.system) {
            payload.system = options.system;
        }

        if (options.raw === true) {
            payload.raw = true;
        }

        if (options.format) {
            payload.format = options.format;
        }

        try {
            const response = await fetchJson('/api/generate', payload, DEFAULT_HTTP_TIMEOUT_MS);
            const ollamaError = extractOllamaError(response);
            if (ollamaError) {
                actionLogger.logError(new Error(ollamaError), { model, response });
                return reject({ success: false, error: ollamaError });
            }

            const metrics = extractMetrics(response, startedAt);
            recordMetrics(model, 'generate', options, metrics);
            actionLogger.logAction('ollama_generate', { model }, 'success');

            const result = {
                success: true,
                response: response.response,
                model,
                done: response.done,
                context: response.context,
                metrics
            };

            responseCache.set(cacheKey, result, 300000);
            resolve(result);
        } catch (error) {
            actionLogger.logError(error, { model });
            reject({ success: false, error: error.message || 'Ollama generate failed' });
        }
    });
}

function chatCompletion(model, messages, options = {}) {
    return new Promise(async (resolve, reject) => {
        actionLogger.logAction('ollama_chat', { model, messageCount: messages.length }, 'pending');
        const startedAt = Date.now();
        
        // Generate cache key based on last message and options
        const cacheKey = createStableCacheKey('ollama_chat', [model, messages, options]);
        
        // Check cache first
        const cached = responseCache.get(cacheKey);
        if (cached) {
            actionLogger.logAction('ollama_chat_cache_hit', { model }, 'success');
            return resolve(cached.value);
        }
        
        const payload = {
            model,
            messages,
            stream: false,
            keep_alive: options.keep_alive || '45m',
            options: buildInferenceOptions(options)
        };

        if (options.format) {
            payload.format = options.format;
        }

        if (Array.isArray(options.tools) && options.tools.length > 0) {
            payload.tools = options.tools;
        }

        try {
            const response = await fetchJson('/api/chat', payload, DEFAULT_HTTP_TIMEOUT_MS);
            const ollamaError = extractOllamaError(response);
            if (ollamaError) {
                actionLogger.logError(new Error(ollamaError), { model, response });
                return reject({ success: false, error: ollamaError });
            }

            const metrics = extractMetrics(response, startedAt);
            recordMetrics(model, 'chat', options, metrics);
            actionLogger.logAction('ollama_chat', { model }, 'success');

            const content = response.message?.content || response.response || response.content || '';

            const result = {
                success: true,
                response: content,
                model,
                done: response.done,
                context: response.context,
                metrics,
                message: response.message || null,
                toolCalls: Array.isArray(response.message?.tool_calls) ? response.message.tool_calls : []
            };

            responseCache.set(cacheKey, result, 300000);
            resolve(result);
        } catch (error) {
            actionLogger.logError(error, { model });
            reject({ success: false, error: error.message || 'Ollama chat failed' });
        }
    });
}

function chatCompletionStream(model, messages, options = {}) {
    return new Promise(async (resolve, reject) => {
        actionLogger.logAction('ollama_chat_stream', { model, messageCount: messages.length }, 'pending');
        const startedAt = Date.now();

        const payload = {
            model,
            messages,
            stream: true,
            keep_alive: options.keep_alive || '45m',
            options: buildInferenceOptions(options)
        };

        if (options.format) {
            payload.format = options.format;
        }

        if (Array.isArray(options.tools) && options.tools.length > 0) {
            payload.tools = options.tools;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), options.timeoutMs || DEFAULT_HTTP_TIMEOUT_MS);

        try {
            const response = await fetch(`${OLLAMA_URL}/api/chat`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload),
                signal: controller.signal
            });

            if (!response.ok || !response.body) {
                throw new Error(`Ollama HTTP ${response.status}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let accumulatedContent = '';
            let finalChunk = null;

            while (true) {
                const { value, done } = await reader.read();
                if (done) {
                    break;
                }

                buffer += decoder.decode(value, { stream: true });
                const packets = buffer.split('\n');
                buffer = packets.pop() || '';

                for (const packet of packets) {
                    const trimmed = packet.trim();
                    if (!trimmed) {
                        continue;
                    }

                    const chunk = JSON.parse(trimmed);
                    const ollamaError = extractOllamaError(chunk);
                    if (ollamaError) {
                        throw new Error(ollamaError);
                    }

                    finalChunk = chunk;
                    const partial = String(chunk.message?.content || chunk.response || '').trimEnd();
                    if (partial) {
                        accumulatedContent += partial;
                        if (typeof options.onChunk === 'function') {
                            await options.onChunk({
                                content: partial,
                                chunk
                            });
                        }
                    }
                }
            }

            if (buffer.trim()) {
                const chunk = JSON.parse(buffer.trim());
                const ollamaError = extractOllamaError(chunk);
                if (ollamaError) {
                    throw new Error(ollamaError);
                }
                finalChunk = chunk;
                const partial = String(chunk.message?.content || chunk.response || '').trimEnd();
                if (partial) {
                    accumulatedContent += partial;
                    if (typeof options.onChunk === 'function') {
                        await options.onChunk({
                            content: partial,
                            chunk
                        });
                    }
                }
            }

            const metrics = extractMetrics(finalChunk || {}, startedAt);
            recordMetrics(model, 'chat_stream', options, metrics);
            actionLogger.logAction('ollama_chat_stream', { model }, 'success');
            resolve({
                success: true,
                response: accumulatedContent,
                model,
                done: Boolean(finalChunk?.done),
                context: finalChunk?.context,
                total_duration: finalChunk?.total_duration,
                load_duration: finalChunk?.load_duration,
                prompt_eval_count: finalChunk?.prompt_eval_count,
                prompt_eval_duration: finalChunk?.prompt_eval_duration,
                eval_count: finalChunk?.eval_count,
                eval_duration: finalChunk?.eval_duration,
                metrics
            });
        } catch (error) {
            actionLogger.logError(error, { model });
            reject({ success: false, error: error.message || 'Ollama chat stream failed' });
        } finally {
            clearTimeout(timeout);
        }
    });
}

function generateEmbeddings(model = DEFAULT_EMBED_MODEL, input, options = {}) {
    return new Promise(async (resolve, reject) => {
        const startedAt = Date.now();
        const inputs = Array.isArray(input) ? input : [input];
        const cleanedInputs = inputs
            .map((entry) => String(entry || '').trim())
            .filter(Boolean);

        if (cleanedInputs.length === 0) {
            return resolve({
                success: true,
                model,
                embeddings: []
            });
        }

        actionLogger.logAction('ollama_embed', {
            model,
            inputCount: cleanedInputs.length
        }, 'pending');

        const cacheKey = createStableCacheKey('ollama_embed', [model, cleanedInputs, options]);
        const cached = queryCache.get(cacheKey);
        if (cached) {
            actionLogger.logAction('ollama_embed_cache_hit', { model }, 'success');
            return resolve(cached.value);
        }

        const payload = {
            model,
            input: Array.isArray(input) ? cleanedInputs : cleanedInputs[0],
            truncate: options.truncate !== false,
            keep_alive: options.keep_alive || '30m'
        };

        if (typeof options.dimensions === 'number' && options.dimensions > 0) {
            payload.dimensions = options.dimensions;
        }

        if (options.options && typeof options.options === 'object') {
            payload.options = options.options;
        }

        try {
            const response = await fetchJson('/api/embed', payload, options.timeoutMs || DEFAULT_HTTP_TIMEOUT_MS);
            const embeddings = Array.isArray(response.embeddings) ? response.embeddings : [];
            const metrics = extractMetrics(response, startedAt);
            recordMetrics(model, 'embed', options, metrics);
            const result = {
                success: true,
                model: response.model || model,
                embeddings,
                metrics
            };

            queryCache.set(cacheKey, result, 300000);
            actionLogger.logAction('ollama_embed', { model, inputCount: cleanedInputs.length }, 'success');
            resolve(result);
        } catch (error) {
            actionLogger.logError(error, { model, inputCount: cleanedInputs.length });
            reject({ success: false, error: error.message || 'Ollama embedding failed' });
        }
    });
}

async function getBestModelForTask(taskType) {
    const models = await listModels();
    const modelNames = models.map(m => m.name);

    switch (taskType) {
        case 'reasoning':
            for (const model of RECOMMENDED_MODELS.reasoning) {
                if (modelNames.some(m => m.includes(model.split(':')[0]))) {
                    return model;
                }
            }
            break;
        case 'coding':
            for (const model of RECOMMENDED_MODELS.coding) {
                if (modelNames.some(m => m.includes(model.split(':')[0]))) {
                    return model;
                }
            }
            // Fallback to general models
            for (const model of RECOMMENDED_MODELS.general) {
                if (modelNames.some(m => m.includes(model.split(':')[0]))) {
                    return model;
                }
            }
            break;
        case 'general':
        default:
            for (const model of RECOMMENDED_MODELS.general) {
                if (modelNames.some(m => m.includes(model.split(':')[0]))) {
                    return model;
                }
            }
            break;
    }

    // If no recommended model found, use the first available
    if (modelNames.length > 0) {
        return modelNames[0];
    }

    return null;
}

async function installRecommendedModels() {
    const results = [];
    const allModels = await listModels().catch(() => []);
    const installedModels = allModels.map(m => m.name);

    for (const category of Object.values(RECOMMENDED_MODELS)) {
        for (const model of category) {
            const modelName = model.split(':')[0];
            const isInstalled = installedModels.some(m => m.includes(modelName));
            
            if (!isInstalled) {
                try {
                    await pullModel(model);
                    results.push({ model, status: 'installed' });
                } catch (error) {
                    results.push({ model, status: 'failed', error: error.error || 'Unknown error' });
                }
            } else {
                results.push({ model, status: 'already_installed' });
            }
        }
    }

    return results;
}

async function warmModel(model, options = {}) {
    const prompt = options.prompt || 'Reply with ok.';
    const keepAlive = options.keep_alive || '2h';
    const response = await generateResponse(model, prompt, {
        temperature: 0.1,
        num_predict: options.num_predict || 16,
        keep_alive: keepAlive,
        purpose: options.purpose || 'model_residency'
    });

    return {
        ...response,
        warmed: response.success !== false,
        keep_alive: keepAlive
    };
}

function getModelInfo(modelName) {
    return new Promise((resolve, reject) => {
        exec(`ollama show ${modelName}`, (error, stdout) => {
            if (error) {
                reject(error);
            } else {
                resolve({ success: true, info: stdout });
            }
        });
    });
}

function deleteModel(modelName) {
    return new Promise((resolve, reject) => {
        actionLogger.logAction('ollama_delete', { modelName }, 'pending');
        
        exec(`ollama rm ${modelName}`, (error) => {
            if (error) {
                actionLogger.logError(error, { modelName });
                reject(error);
            } else {
                actionLogger.logAction('ollama_delete', { modelName }, 'success');
                resolve({ success: true, modelName });
            }
        });
    });
}

async function getSystemStatus() {
    const isRunning = await checkOllamaRunning();
    let models = [];
    let diskUsage = null;

    if (isRunning) {
        try {
            models = await listModels();
            
            // Get disk usage for models
            exec('du -sh ~/.ollama/models', (error, stdout) => {
                if (!error) {
                    diskUsage = stdout.trim();
                }
            });
        } catch (e) {
            console.error('Failed to list models:', e);
        }
    }

    return {
        success: true,
        running: isRunning,
        ollamaAvailable: isRunning,
        healthy: isRunning,
        url: OLLAMA_URL,
        modelCount: models.length,
        models: models.map(m => ({
            name: m.name,
            size: m.size,
            modified: m.modified_at
        })),
        diskUsage,
        recommendedModels: RECOMMENDED_MODELS
    };
}

module.exports = {
    checkOllamaRunning,
    listModels,
    pullModel,
    generateResponse,
    chatCompletion,
    chatCompletionStream,
    generateEmbeddings,
    warmModel,
    getBestModelForTask,
    installRecommendedModels,
    getModelInfo,
    deleteModel,
    getSystemStatus,
    RECOMMENDED_MODELS,
    DEFAULT_EMBED_MODEL
};
