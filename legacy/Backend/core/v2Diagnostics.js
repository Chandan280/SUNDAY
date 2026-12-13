const os = require('os');
const { responseCache, queryCache, contextCache } = require('./cacheManager');
const pluginManager = require('./pluginManager');
const reliabilityOS = require('./reliabilityOS');
const knowledgeBase = require('./knowledgeBase');
const memoryDb = require('../memory/db');
const macTool = require('../tools/macTool');

class V2Diagnostics {
    async build({
        voiceTool,
        setupValidator,
        unifiedAI,
        modelPreloader,
        modelProfileManager,
        settingsManager,
        toolRegistry
    }) {
        const [
            voice,
            setup,
            providerStatus,
            memoryStats,
            desktopAutomation
        ] = await Promise.all([
            voiceTool.checkDependencies().catch(error => ({ success: false, error: error.message })),
            setupValidator.run().catch(error => ({ success: false, ready: false, blockers: [error.message] })),
            unifiedAI.getProviderStatus().catch(() => null),
            memoryDb.getMemoryStats().catch(() => null),
            macTool.checkDesktopAutomationReadiness().catch(error => ({
                success: false,
                ready: false,
                level: 'error',
                guidance: error.message
            }))
        ]);

        return {
            success: true,
            version: 'v2',
            timestamp: new Date().toISOString(),
            system: {
                platform: os.platform(),
                arch: os.arch(),
                release: os.release(),
                cpus: os.cpus().length,
                memory: {
                    total: os.totalmem(),
                    free: os.freemem()
                }
            },
            reliability: reliabilityOS.getStatus(),
            desktopAutomation,
            voice: {
                kokoroPrimary: true,
                dependencies: voice,
                ready: Boolean(voice?.preferred?.ready)
            },
            models: {
                preloader: modelPreloader.getStatus(),
                profile: modelProfileManager.getActiveProfile ? await modelProfileManager.getActiveProfile().catch(() => null) : null,
                providerStatus,
                targetProfiles: modelProfileManager.buildHeuristicProfile
                    ? ['m4', 'm2'].map((tier) => modelProfileManager.buildHeuristicProfile([], {
                        brand: `Apple ${tier.toUpperCase()} target`,
                        tier
                    }))
                    : []
            },
            memory: memoryStats,
            knowledge: knowledgeBase.getStats(),
            cache: {
                response: responseCache.getStats(),
                query: queryCache.getStats(),
                context: contextCache.getStats()
            },
            plugins: pluginManager.getDiagnostics(),
            tools: {
                count: Object.keys(toolRegistry.getAllTools()).length
            },
            localAiPolicy: {
                coreLocalOnly: true,
                optionalGeminiFallback: Boolean(providerStatus?.gemini?.enabled),
                geminiAllowedForCore: false
            },
            offlineReadiness: {
                ready: Boolean(setup?.ready && voice?.preferred?.ready),
                setup
            },
            settings: settingsManager.getSettings()
        };
    }
}

module.exports = new V2Diagnostics();
