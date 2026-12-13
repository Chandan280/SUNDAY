// Model Preloader - Startup sequence to preload and warmup Ollama models
const ollamaClient = require('../ollamaClient');
const actionLogger = require('../logs/actionLogger');
const modelProfileManager = require('./modelProfileManager');
const progressStream = require('./progressStream');

class ModelPreloader {
    constructor() {
        this.preloadedModels = new Map();
        this.heartbeatTimer = null;
        this.heartbeatIntervalMs = Number(process.env.SUNDAY_MODEL_HEARTBEAT_MS || 12 * 60 * 1000);
        this.auxiliaryWarmModels = ['gemma3:4b'];
        this.keepAliveByRole = {
            fast_chat_model: '2h',
            deep_chat_model: '90m',
            coding_model: '90m',
            micro_fallback_model: '3h'
        };
        this.defaultWarmupQueries = {
            'qwen3:4b': 'Reply with ok.',
            'qwen3:8b': 'Reply with ok.',
            'deepseek-r1:8b': 'Think briefly and reply with ok.',
            'gpt-oss:20b': 'Reply with ok.',
            'gemma3:4b': 'Hello',
            'llama3.2:3b': 'Hello',
            'qwen2.5-coder:7b': 'console.log("Hello");',
            'llama3.2:1b': 'Hi'
        };
    }

    async initialize() {
        actionLogger.logAction('model_preload_init', {}, 'pending');
        
        try {
            // Step 1: Check Ollama running
            const isRunning = await ollamaClient.checkOllamaRunning();
            if (!isRunning) {
                throw new Error('Ollama is not running. Please start Ollama first.');
            }
            
            actionLogger.logAction('model_preload_ollama_check', { running: true }, 'success');
            
            // Step 2: Get list of installed models
            const installedModels = await ollamaClient.listModels();
            actionLogger.logAction('model_preload_installed', { count: installedModels.length }, 'success');
            const profile = await modelProfileManager.ensureProfile();
            
            // Step 3: Pull required models if missing
            const requiredEntries = Object.entries(profile.selections).filter(([, value]) => Boolean(value));
            const requiredModels = [...new Set(requiredEntries.map(([, value]) => value))];
            for (const model of requiredModels) {
                const modelName = model.split(':')[0];
                const isInstalled = installedModels.some(m => m.name.includes(modelName));
                
                if (!isInstalled) {
                    actionLogger.logAction('model_preload_pull', { model }, 'pending');
                    await ollamaClient.pullModel(model);
                    actionLogger.logAction('model_preload_pull', { model }, 'success');
                }
            }
            
            // Step 4: Warmup models with test queries
            for (const [role, model] of requiredEntries) {
                await this.warmupModel(model, {
                    reason: 'initialize',
                    modelRole: role,
                    keep_alive: this.keepAliveByRole[role] || '2h'
                });
            }

            const auxiliaryModels = this.auxiliaryWarmModels.filter((model) => {
                const baseName = model.split(':')[0];
                const isInstalled = installedModels.some(entry => entry.name.includes(baseName));
                return isInstalled && !requiredModels.includes(model);
            });

            for (const model of auxiliaryModels) {
                await this.warmupModel(model, {
                    reason: 'initialize-auxiliary',
                    modelRole: 'fast_factual_assist',
                    keep_alive: '2h'
                });
            }

            this.startHeartbeat(profile);
            
            actionLogger.logAction('model_preload_init', { preloadedCount: this.preloadedModels.size }, 'success');
            
            return {
                success: true,
                preloadedModels: Array.from(this.preloadedModels.keys()),
                message: 'Models preloaded and warmed up successfully'
            };
            
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    startHeartbeat(profile) {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
        }

        this.heartbeatTimer = setInterval(async () => {
            if (progressStream.getActiveStreams().length > 0) {
                actionLogger.logAction('model_heartbeat_skipped', {
                    reason: 'foreground_request_active',
                    activeStreams: progressStream.getActiveStreams().length
                }, 'pending');
                return;
            }

            const entries = Object.entries(profile?.selections || {}).filter(([, value]) => Boolean(value));
            for (const [role, model] of entries) {
                const existing = this.preloadedModels.get(model);
                const lastUsedAt = existing?.lastUsed ? Date.parse(existing.lastUsed) : 0;
                if (Date.now() - lastUsedAt < this.heartbeatIntervalMs / 2) {
                    continue;
                }

                try {
                    await this.warmupModel(model, {
                        reason: 'heartbeat',
                        modelRole: role,
                        keep_alive: this.keepAliveByRole[role] || '2h'
                    });
                } catch (error) {
                    actionLogger.logError(error, { model, role, source: 'model_heartbeat' });
                }
            }
        }, this.heartbeatIntervalMs);
    }

    async warmupModel(model, options = {}) {
        actionLogger.logAction('model_warmup', { model, reason: options.reason || 'manual' }, 'pending');
        
        try {
            const warmupQuery = options.prompt || this.defaultWarmupQueries[model] || 'Hello';

            const response = await ollamaClient.warmModel(model, {
                prompt: warmupQuery,
                keep_alive: options.keep_alive || '2h',
                purpose: 'model_residency',
                num_predict: 10
            });
            
            if (response.success) {
                this.preloadedModels.set(model, {
                    warmedAt: new Date().toISOString(),
                    lastUsed: new Date().toISOString(),
                    responseTime: response.done ? 'fast' : 'normal',
                    keepAlive: options.keep_alive || '2h',
                    modelRole: options.modelRole || null,
                    reason: options.reason || 'manual',
                    metrics: response.metrics || null
                });
                
                actionLogger.logAction('model_warmup', { model, success: true }, 'success');
            } else {
                actionLogger.logAction('model_warmup', { model, success: false }, 'failed');
            }
            
            return response;
            
        } catch (error) {
            actionLogger.logError(error, { model });
            return { success: false, error: error.message };
        }
    }

    async getBestModel(taskType) {
        const model = await ollamaClient.getBestModelForTask(taskType);
        
        if (model && this.preloadedModels.has(model)) {
            // Update last used time
            const modelInfo = this.preloadedModels.get(model);
            modelInfo.lastUsed = new Date().toISOString();
            this.preloadedModels.set(model, modelInfo);
        }
        
        return model;
    }

    getPreloadedModels() {
        return Array.from(this.preloadedModels.entries()).map(([model, info]) => ({
            model,
            ...info
        }));
    }

    async preloadModel(model) {
        if (this.preloadedModels.has(model)) {
            return { success: true, message: 'Model already preloaded', model };
        }
        
        return await this.warmupModel(model);
    }

    getStatus() {
        return {
            preloadedCount: this.preloadedModels.size,
            preloadedModels: this.getPreloadedModels(),
            warmupQueries: Object.keys(this.defaultWarmupQueries),
            heartbeatActive: Boolean(this.heartbeatTimer),
            heartbeatIntervalMs: this.heartbeatIntervalMs,
            keepAliveByRole: this.keepAliveByRole
        };
    }
}

// Singleton instance
const modelPreloader = new ModelPreloader();

module.exports = modelPreloader;
