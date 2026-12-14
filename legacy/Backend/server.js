require('dotenv').config();
const express = require('express');
const Joi = require('joi');
const crypto = require('crypto');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const memoryDb = require('./memory/db');
const actionLogger = require('./logs/actionLogger');
const toolRegistry = require('./tools/toolRegistry');
const permissionSystem = require('./core/permissionSystem');
const backupSystem = require('./core/backupSystem');
const brainRouter = require('./core/brainRouter');
const agentRouter = require('./core/router');
const ollamaClient = require('./ollamaClient');
const unifiedAI = require('./core/unifiedAI');
const appleScriptHelper = require('./tools/macTool');
const mathTool = require('./tools/mathTool');
const screenTool = require('./tools/screenTool');
const webSearchTool = require('./tools/webSearchTool');
const browserTool = require('./tools/browserTool');
const voiceTool = require('./tools/voiceTool');
const performanceMonitor = require('./core/performanceMonitor');
const routineExecutor = require('./core/routineExecutor');
const modelPreloader = require('./core/modelPreloader');
const modelProfileManager = require('./core/modelProfileManager');
const settingsManager = require('./core/settingsManager');
const setupValidator = require('./core/setupValidator');
const latencyRegressionSuite = require('./core/latencyRegressionSuite');
const v2Diagnostics = require('./core/v2Diagnostics');
const pluginManager = require('./core/pluginManager');
const knowledgeBase = require('./core/knowledgeBase');
const browserFlow = require('./core/browserFlow');
const reliabilityOS = require('./core/reliabilityOS');
const { responseCache, queryCache, contextCache } = require('./core/cacheManager');
const agentRoutes = require('./routes/agentRoutes');
const modelRoutes = require('./routes/modelRoutes');
const progressStream = require('./core/progressStream');
const mobileCompanion = require('./core/mobileCompanion');

// Middleware
const { securityHeaders, csrfProtection, generateCsrfToken } = require('./middleware/security');
const { authenticate, authorize } = require('./middleware/auth');
const { validateBody, validateQuery, schemas } = require('./middleware/validation');
const logger = require('./logs/logger');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const promBundle = require('express-prometheus-middleware');

const app = express();
const PORT = Number(process.env.PORT || 3001);
const startupState = {
    startedAt: new Date().toISOString(),
    modelPreloader: {
        attempted: false,
        ready: false,
        error: null,
        completedAt: null
    }
};

memoryDb.initDB();

// Clean old logs on startup (keep last 30 days)
actionLogger.clearOldLogs(30);

// Clean old backups on startup
backupSystem.cleanOldBackups();

async function initializeStartupServices() {
    logger.info('[INIT] Initializing model preloader...');
    startupState.modelPreloader.attempted = true;

    try {
        const result = await modelPreloader.initialize();
        startupState.modelPreloader.ready = Boolean(result.success);
        startupState.modelPreloader.error = result.success ? null : result.error || 'Unknown model preloader error';
        startupState.modelPreloader.completedAt = new Date().toISOString();

        if (result.success) {
            logger.info('[INIT] Model preloader initialized successfully', {
                preloadedModels: result.preloadedModels
            });
        } else {
            logger.error('[INIT] Model preloader initialization failed', {
                error: result.error
            });
        }
    } catch (err) {
        startupState.modelPreloader.ready = false;
        startupState.modelPreloader.error = err.message;
        startupState.modelPreloader.completedAt = new Date().toISOString();
        logger.error('[INIT] Model preloader initialization error', {
            error: err.message,
            stack: err.stack
        });
    }
}

const startupServicesReadyPromise = initializeStartupServices();

voiceTool.checkDependencies().then((status) => {
    if (status?.preferred?.ready) {
        logger.info('[INIT] Local voice stack ready', status.preferred);
    } else {
        logger.warn('[INIT] Local voice stack not fully ready', status?.preferred || {});
    }
}).catch((err) => {
    logger.error('[INIT] Local voice stack initialization error', {
        error: err.message,
        stack: err.stack
    });
});

const WORKSPACE_DIR = path.join(os.homedir(), 'Desktop', 'SUNDAY_Workspace');
if (!fs.existsSync(WORKSPACE_DIR)) {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
}

// Swagger configuration
const swaggerOptions = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'Jarvis OS API',
            version: '1.0.0',
            description: 'API for Jarvis OS - Production Ready Backend',
        },
        servers: [
            {
                url: `http://localhost:${PORT}`,
                description: 'Development server',
            },
        ],
    },
    apis: ['./server.js'],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);

// Apply middleware
app.use(securityHeaders);
app.use(cors({
    origin: true,
    credentials: true,
}));
app.use(express.json({ limit: '80mb' }));
app.use(express.urlencoded({ extended: true }));

// Rate limiting
const limiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW) || 60000,
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 60,
    message: { error: 'Too many requests', retryAfter: '1 minute' },
});
app.use('/api/', limiter);

// Prometheus metrics
app.use(promBundle({
    metricsPath: '/metrics',
    includeMethod: true,
    includePath: true,
}));

// Swagger documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));
app.use('/mobile', express.static(path.join(__dirname, 'public', 'mobile'), {
    setHeaders: (res) => {
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http: ws:;"
        );
    }
}));

// Request logging middleware
app.use((req, res, next) => {
    logger.info(`${req.method} ${req.url}`, { ip: req.ip });
    next();
});

// Error handling middleware
app.use((err, req, res, next) => {
    logger.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
});

// Health Check
/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Health check endpoint
 *     tags: [System]
 *     responses:
 *       200:
 *         description: Server health status
 */
app.get('/api/health', (req, res) => {
    const healthStatus = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        platform: os.platform(),
        arch: os.arch(),
        nodeVersion: process.version,
        backupStats: backupSystem.getBackupStats(),
        recentActions: actionLogger.getRecentActions(5)
    };
    res.json(healthStatus);
});

// Diagnostics
/**
 * @swagger
 * /api/diagnostics:
 *   get:
 *     summary: System diagnostics
 *     tags: [System]
 *     responses:
 *       200:
 *         description: System diagnostic information
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 system:
 *                   type: object
 *                 backend:
 *                   type: object
 *                 database:
 *                   type: object
 *                 workspace:
 *                   type: object
 */
app.get('/api/diagnostics', async (req, res) => {
    const providerStatus = await unifiedAI.getProviderStatus().catch(() => null);
    const setupStatus = await setupValidator.run().catch((error) => ({
        success: false,
        ready: false,
        blockers: [error.message]
    }));
    const settings = settingsManager.getSettings();
    const diagnostics = {
        system: {
            platform: os.platform(),
            arch: os.arch(),
            release: os.release(),
            hostname: os.hostname(),
            cpus: os.cpus().length,
            totalMemory: os.totalmem(),
            freeMemory: os.freemem()
        },
        backend: {
            uptime: process.uptime(),
            memoryUsage: process.memoryUsage(),
            nodeVersion: process.version,
            pid: process.pid
        },
        database: {
            path: path.join(__dirname, 'jarvis_memory.sqlite'),
            exists: fs.existsSync(path.join(__dirname, 'jarvis_memory.sqlite'))
        },
        workspace: {
            path: WORKSPACE_DIR,
            exists: fs.existsSync(WORKSPACE_DIR)
        },
        backup: backupSystem.getBackupStats(),
        tools: Object.keys(toolRegistry.getAllTools()).length,
        pendingConfirmations: permissionSystem.getPendingConfirmations().length,
        localAiPolicy: {
            localCoreOnly: true,
            optionalGeminiFallback: providerStatus?.gemini?.enabled || false,
            providerStatus,
            policy: unifiedAI.getPolicyStatus ? unifiedAI.getPolicyStatus() : null
        },
        modelPreloader: modelPreloader.getStatus(),
        settings: {
            confirmation: settings.confirmation,
            voice: settings.voice,
            whatsapp: {
                debugVisible: settings.whatsapp?.debugVisible || false
            },
            protectedContactsCount: Array.isArray(settings.protectedContacts) ? settings.protectedContacts.length : 0,
            trustedContactsCount: Object.keys(settings.trustedContacts || {}).length
        },
        setupValidator: setupStatus
    };
    res.json(diagnostics);
});

app.get('/api/diagnostics/v2', async (req, res) => {
    try {
        const diagnostics = await v2Diagnostics.build({
            voiceTool,
            setupValidator,
            unifiedAI,
            modelPreloader,
            modelProfileManager,
            settingsManager,
            toolRegistry
        });
        res.json(diagnostics);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/diagnostics/v2' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.get('/api/reliability/state', (req, res) => {
    res.json({
        success: true,
        reliability: reliabilityOS.getStatus()
    });
});

app.post('/api/reliability/voice-flight', (req, res) => {
    try {
        const entry = reliabilityOS.recordVoiceEvent(req.body || {});
        res.json({
            success: true,
            entry
        });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/reliability/voice-flight' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.get('/api/plugins', (req, res) => {
    res.json({
        success: true,
        plugins: pluginManager.listPlugins()
    });
});

app.post('/api/plugins/:id/toggle', (req, res) => {
    const result = pluginManager.setEnabled(req.params.id, req.body?.enabled !== false);
    if (!result.success) {
        return res.status(404).json(result);
    }
    return res.json(result);
});

function enforcePluginRoute(res, route, requiredPermission = 'safe') {
    const authorization = pluginManager.authorizeRoute(route, requiredPermission);
    if (authorization.allowed) {
        return true;
    }

    res.status(403).json({
        success: false,
        error: authorization.reason,
        plugin: authorization.plugin ? {
            id: authorization.plugin.id,
            name: authorization.plugin.name,
            enabled: authorization.plugin.enabled,
            permissions: authorization.plugin.permissions
        } : null
    });
    return false;
}

app.get('/api/models/profiles', async (req, res) => {
    try {
        const activeProfile = await modelProfileManager.getActiveProfile().catch(() => null);
        const installedModels = activeProfile?.installedModels || [];
        const profiles = ['m4', 'm2', 'default'].map((tier) => {
            const machine = {
                brand: tier === 'default' ? 'Default local machine' : `Apple ${tier.toUpperCase()} target`,
                tier
            };
            return modelProfileManager.buildHeuristicProfile(installedModels, machine);
        });

        res.json({
            success: true,
            activeProfile,
            profiles
        });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/models/profiles' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.post('/api/v2/production-checks', async (req, res) => {
    const requested = Array.isArray(req.body?.checks) && req.body.checks.length > 0
        ? req.body.checks
        : ['voice', 'memory', 'knowledge', 'plugins', 'models', 'offline'];

    const checks = {};
    const runCheck = async (name, fn) => {
        if (!requested.includes(name)) {
            return;
        }

        const startedAt = Date.now();
        try {
            checks[name] = {
                success: true,
                latencyMs: Date.now() - startedAt,
                result: await fn()
            };
        } catch (error) {
            checks[name] = {
                success: false,
                latencyMs: Date.now() - startedAt,
                error: error.message
            };
        }
    };

    await Promise.all([
        runCheck('voice', async () => voiceTool.checkDependencies()),
        runCheck('memory', async () => ({
            stats: await memoryDb.getMemoryStats(),
            profile: await memoryDb.getPersonalizationProfile()
        })),
        runCheck('knowledge', async () => knowledgeBase.getStats()),
        runCheck('plugins', async () => pluginManager.getDiagnostics()),
        runCheck('models', async () => ({
            preloader: modelPreloader.getStatus(),
            activeProfile: await modelProfileManager.getActiveProfile().catch(() => null)
        })),
        runCheck('offline', async () => {
            const diagnostics = await v2Diagnostics.build({
                voiceTool,
                setupValidator,
                unifiedAI,
                modelPreloader,
                modelProfileManager,
                settingsManager,
                toolRegistry
            });
            return diagnostics.offlineReadiness;
        }),
        runCheck('screen', async () => screenTool.readScreenContext()),
        runCheck('browser', async () => browserFlow.run({
            actions: [{ type: 'summary' }],
            dryRun: req.body?.dryRun !== false
        }))
    ]);

    const success = Object.values(checks).every(check => check.success);
    res.status(success ? 200 : 207).json({
        success,
        checks,
        generatedAt: new Date().toISOString()
    });
});

app.get('/api/setup/validate', async (req, res) => {
    const result = await setupValidator.run();
    res.json(result);
});

app.get('/health', (req, res) => {
    const preloaderStatus = modelPreloader.getStatus();
    const payload = {
        ok: true,
        service: 'jarvis-backend',
        timestamp: new Date().toISOString(),
        uptime_s: Math.round(process.uptime()),
        startup: startupState,
        modelPreloader: {
            ready: startupState.modelPreloader.ready,
            preloadedCount: preloaderStatus.preloadedCount,
            heartbeatActive: preloaderStatus.heartbeatActive
        }
    };

    return res.status(200).json(payload);
});

app.get('/api/settings', (req, res) => {
    res.json({
        success: true,
        settings: settingsManager.getSettings()
    });
});

app.post('/api/settings', (req, res) => {
    const updated = settingsManager.updateSettings(req.body || {});
    res.json({
        success: true,
        settings: updated
    });
});

// Tool Registry
app.get('/api/tools', (req, res) => {
    const tools = toolRegistry.getAllTools();
    res.json(tools);
});

app.get('/api/tools/permissions', (req, res) => {
    const tools = toolRegistry.getToolsByPermissionLevel('dangerous');
    res.json(tools);
});

// Permission Confirmations
app.post('/api/confirmations', (req, res) => {
    const { action, toolName, details } = req.body;
    if (action === 'create') {
        const confirmation = permissionSystem.createConfirmationRequest(toolName, details);
        return res.json(confirmation);
    } else if (action === 'approve') {
        const result = permissionSystem.approveConfirmation(toolName);
        return res.json(result);
    } else if (action === 'deny') {
        const result = permissionSystem.denyConfirmation(toolName);
        return res.json(result);
    } else {
        return res.status(400).json({ error: 'Invalid action' });
    }
});

app.post('/api/cache/clear', (req, res) => {
    try {
        const target = req.body?.target || 'all';
        const cleared = [];
        if (target === 'all' || target === 'response') {
            responseCache.clear();
            cleared.push('response');
        }
        if (target === 'all' || target === 'query') {
            queryCache.clear();
            cleared.push('query');
        }
        if (target === 'all' || target === 'context') {
            contextCache.clear();
            cleared.push('context');
        }
        res.json({ success: true, cleared });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/cache/clear' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.get('/api/confirmations', (req, res) => {
    const confirmations = permissionSystem.getPendingConfirmations();
    res.json(confirmations);
});

// Backup System
app.get('/api/backups', (req, res) => {
    const backups = backupSystem.getAllBackups();
    res.json(backups);
});

app.get('/api/backups/file/:filePath(*)', (req, res) => {
    const filePath = decodeURIComponent(req.params.filePath);
    const backups = backupSystem.getBackupsForFile(filePath);
    res.json(backups);
});

app.post('/api/backups/restore', authenticate, async (req, res) => {
    try {
        const { backupId } = req.body;
        const backup = await backupSystem.restoreBackup(backupId);
        actionLogger.logAction('restore_backup', { backupId }, 'success');
        res.json({ success: true, backup });
    } catch (err) {
        actionLogger.logError(err, { backupId: req.body.backupId });
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/backups/:backupId', async (req, res) => {
    try {
        const backup = await backupSystem.deleteBackup(req.params.backupId);
        actionLogger.logAction('delete_backup', { backupId: req.params.backupId }, 'success');
        res.json({ success: true, backup });
    } catch (err) {
        actionLogger.logError(err, { backupId: req.params.backupId });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/backups/stats', (req, res) => {
    const stats = backupSystem.getBackupStats();
    res.json(stats);
});

// Action Logging
app.get('/api/logs', (req, res) => {
    const limit = parseInt(req.query.limit) || 50;
    const actions = actionLogger.getRecentActions(limit);
    res.json(actions);
});

// Brain Router
app.post('/api/brain/route', validateBody(Joi.object({
    request: Joi.string().required(),
    context: Joi.object()
})), async (req, res) => {
    try {
        const { request, context } = req.body;
        if (!request || typeof request !== 'string') {
            return res.status(400).json({ error: "Invalid request parameter." });
        }
        const route = await brainRouter.routeRequest(request, context);
        res.json({ success: true, route });
    } catch (err) {
        actionLogger.logError(err, { request: req.body.request });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/brain/status', async (req, res) => {
    try {
        const status = await brainRouter.getRouterStatus();
        res.json(status);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/brain/status' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/brain/detect', (req, res) => {
    const text = req.query.text || '';
    if (!text) {
        return res.status(400).json({ error: "Text parameter required." });
    }
    const requestType = brainRouter.detectRequestType(text);
    const language = brainRouter.detectLanguage(text);
    const responseMode = agentRouter.detectResponseMode(text);
    res.json({ success: true, requestType, language, responseMode });
});

// Performance Monitoring
app.get('/api/performance/stats', (req, res) => {
    const stats = performanceMonitor.getAllStats();
    res.json(stats);
});

app.get('/api/performance/report', (req, res) => {
    const report = performanceMonitor.getPerformanceReport();
    res.type('text/plain').send(report);
});

app.get('/api/performance/latency-regression', async (req, res) => {
    const report = await latencyRegressionSuite.run();
    res.json(report);
});

app.get('/api/performance/suggestions', (req, res) => {
    const suggestions = performanceMonitor.getOptimizationSuggestions();
    res.json(suggestions);
});

app.post('/api/performance/save', (req, res) => {
    performanceMonitor.saveStatsToFile();
    res.json({ success: true });
});

// Ollama Management
app.get('/api/ollama/status', async (req, res) => {
    try {
        const status = await ollamaClient.getSystemStatus();
        const profile = await modelProfileManager.getActiveProfile();
        res.json({ ...status, profile });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/ollama/status' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/ollama/profile', async (req, res) => {
    try {
        const profile = await modelProfileManager.getActiveProfile();
        res.json({ success: true, profile });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/ollama/profile' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/ollama/profile/benchmark', async (req, res) => {
    try {
        const profile = await modelProfileManager.runBenchmarks({ persist: true });
        res.json({ success: true, profile });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/ollama/profile/benchmark' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/ollama/models', async (req, res) => {
    try {
        const models = await ollamaClient.listModels();
        res.json({ success: true, models });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/ollama/models' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/ollama/pull', async (req, res) => {
    try {
        const { modelName } = req.body;
        if (!modelName) {
            return res.status(400).json({ error: "modelName required." });
        }
        const result = await ollamaClient.pullModel(modelName);
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: err.error || 'Failed to pull model' });
    }
});

app.delete('/api/ollama/models/:modelName', async (req, res) => {
    try {
        const result = await ollamaClient.deleteModel(req.params.modelName);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { modelName: req.params.modelName });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/ollama/generate', validateBody(Joi.object({
    model: Joi.string().required(),
    prompt: Joi.string().required(),
    options: Joi.object()
})), async (req, res) => {
    try {
        const { model, prompt, options } = req.body;
        const result = await unifiedAI.generateResponse(model, prompt, {
            ...(options || {}),
            purpose: 'direct_local_api',
            allowCloudFallback: false,
            localOnly: true
        });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { model: req.body.model });
        res.status(500).json({ error: err.error || 'Generation failed' });
    }
});

/**
 * @swagger
 * /api/ollama/chat:
 *   post:
 *     summary: Chat with Ollama model
 *     tags: [Ollama]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - model
 *               - messages
 *             properties:
 *               model:
 *                 type: string
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *               options:
 *                 type: object
 *     responses:
 *       200:
 *         description: Chat response
 */
app.post('/api/ollama/chat', validateBody(Joi.object({
    model: Joi.string().required(),
    messages: Joi.array().items(Joi.object()).required(),
    options: Joi.object()
})), async (req, res) => {
    try {
        const { model, messages, options } = req.body;
        const result = await unifiedAI.chatCompletion(model, messages, {
            ...(options || {}),
            purpose: 'direct_local_api',
            allowCloudFallback: false,
            localOnly: true
        });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { model: req.body.model });
        res.status(500).json({ error: err.error || 'Chat completion failed' });
    }
});

app.post('/api/ollama/install-recommended', async (req, res) => {
    try {
        // ... (rest of the code remains the same)
        const results = await ollamaClient.installRecommendedModels();
        res.json({ success: true, results });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/ollama/install-recommended' });
        res.status(500).json({ error: err.message });
    }
});

// Mac Control with AppleScript (protected)
/**
 * @swagger
 * /api/mac/open-app:
 *   post:
 *     summary: Open macOS application
 *     tags: [Mac Control]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - appName
 *             properties:
 *               appName:
 *                 type: string
 *     responses:
 *       200:
 *         description: Application opened
 *       401:
 *         description: Authentication required
 */
app.post('/api/mac/open-app', authenticate, async (req, res) => {
    try {
        const { appName } = req.body;
        if (!appName) {
            return res.status(400).json({ error: "appName required." });
        }
        const result = await appleScriptHelper.openApp(appName);
        actionLogger.logAction('mac_open_app', { appName }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { appName: req.body.appName });
        res.status(500).json({ error: err.error || err.message });
    }
});

app.post('/api/mac/quit-app', authenticate, async (req, res) => {
    try {
        const { appName } = req.body;
        if (!appName) {
            return res.status(400).json({ error: "appName required." });
        }
        const permission = toolRegistry.checkPermission('close_app', false);
        if (permission.requiresConfirmation) {
            const confirmation = permissionSystem.createConfirmationRequest('close_app', { appName });
            return res.status(403).json({
                error: "Quit app requires confirmation.",
                requiresConfirmation: true,
                confirmation
            });
        }
        const result = await appleScriptHelper.quitApp(appName);
        actionLogger.logAction('mac_quit_app', { appName }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { appName: req.body.appName });
        res.status(500).json({ error: err.error || err.message });
    }
});

app.get('/api/mac/running-apps', async (req, res) => {
    try {
        const apps = await appleScriptHelper.getRunningApps();
        res.json({ success: true, apps });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mac/running-apps' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/clipboard', authenticate, async (req, res) => {
    try {
        const { action, text } = req.body;
        if (action === 'get') {
            const clipboard = await appleScriptHelper.getClipboard();
            res.json({ success: true, clipboard });
        } else if (action === 'set') {
            if (!text) {
                return res.status(400).json({ error: "text required for set action." });
            }
            await appleScriptHelper.setClipboard(text);
            actionLogger.logAction('mac_clipboard_set', { textLength: text.length }, 'success');
            res.json({ success: true });
        } else {
            return res.status(400).json({ error: "Invalid action. Use 'get' or 'set'." });
        }
    } catch (err) {
        actionLogger.logError(err, { action: req.body.action });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/notification', authenticate, async (req, res) => {
    try {
        const { title, message } = req.body;
        if (!title || !message) {
            return res.status(400).json({ error: "title and message required." });
        }
        await appleScriptHelper.sendNotification(title, message);
        actionLogger.logAction('mac_notification', { title, messageLength: message.length }, 'success');
        res.json({ success: true });
    } catch (err) {
        actionLogger.logError(err, { title: req.body.title });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/screenshot', authenticate, async (req, res) => {
    try {
        const { filePath } = req.body;
        const targetPath = filePath || path.join(os.homedir(), 'Desktop', `sunday_screenshot_${Date.now()}.png`);
        await appleScriptHelper.takeScreenshot(targetPath);
        actionLogger.logAction('mac_screenshot', { filePath: targetPath }, 'success');
        res.json({ success: true, filePath: targetPath });
    } catch (err) {
        actionLogger.logError(err, { filePath: req.body.filePath });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/volume', authenticate, async (req, res) => {
    try {
        const { action, level } = req.body;
        if (action === 'get') {
            const volume = await appleScriptHelper.getVolume();
            res.json({ success: true, volume });
        } else if (action === 'set') {
            if (level === undefined || level < 0 || level > 100) {
                return res.status(400).json({ error: "level must be between 0 and 100." });
            }
            await appleScriptHelper.setVolume(level);
            actionLogger.logAction('mac_volume_set', { level }, 'success');
            res.json({ success: true });
        } else {
            return res.status(400).json({ error: "Invalid action. Use 'get' or 'set'." });
        }
    } catch (err) {
        actionLogger.logError(err, { action: req.body.action, level: req.body.level });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/vscode', authenticate, async (req, res) => {
    try {
        const { action, path: targetPath } = req.body;
        if (action === 'open' && targetPath) {
            await appleScriptHelper.openVSCode(targetPath);
            actionLogger.logAction('mac_vscode_open', { path: targetPath }, 'success');
            res.json({ success: true });
        } else if (action === 'open-project' && targetPath) {
            await appleScriptHelper.openVSCodeProject(targetPath);
            actionLogger.logAction('mac_vscode_project', { path: targetPath }, 'success');
            res.json({ success: true });
        } else {
            return res.status(400).json({ error: "Invalid action or missing path." });
        }
    } catch (err) {
        actionLogger.logError(err, { action: req.body.action, path: req.body.path });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/browser', authenticate, async (req, res) => {
    try {
        const { browser, url } = req.body;
        if (!browser || !url) {
            return res.status(400).json({ error: "browser and url required." });
        }
        let promise;
        if (browser.toLowerCase() === 'safari') {
            promise = appleScriptHelper.openSafariURL(url);
        } else if (browser.toLowerCase() === 'chrome') {
            promise = appleScriptHelper.openChromeURL(url);
        } else {
            return res.status(400).json({ error: "Unsupported browser. Use 'safari' or 'chrome'." });
        }
        await promise;
        actionLogger.logAction('mac_browser_open', { browser, url }, 'success');
        res.json({ success: true });
    } catch (err) {
        actionLogger.logError(err, { browser: req.body.browser, url: req.body.url });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/safari/close-tab', authenticate, async (req, res) => {
    try {
        const { urlPattern } = req.body;
        await appleScriptHelper.closeSafariTab(urlPattern || null);
        actionLogger.logAction('mac_safari_close_tab', { urlPattern }, 'success');
        res.json({ success: true });
    } catch (err) {
        actionLogger.logError(err, { urlPattern: req.body.urlPattern });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/mac/safari/close-all-tabs', authenticate, async (req, res) => {
    try {
        await appleScriptHelper.closeAllSafariTabs();
        actionLogger.logAction('mac_safari_close_all', {}, 'success');
        res.json({ success: true });
    } catch (err) {
        actionLogger.logError(err, {});
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/mac/safari/tabs', async (req, res) => {
    try {
        const tabs = await appleScriptHelper.getSafariTabs();
        res.json({ success: true, tabs });
    } catch (err) {
        actionLogger.logError(err, {});
        res.status(500).json({ error: err.message });
    }
});

// Execute terminal commands (protected)
/**
 * @swagger
 * /api/execute:
 *   post:
 *     summary: Execute terminal commands
 *     tags: [System]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - command
 *             properties:
 *               command:
 *                 type: string
 *                 description: Command to execute
 *     responses:
 *       200:
 *         description: Command executed successfully
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Dangerous operation requires confirmation
 */
app.post('/api/execute', authenticate, (req, res) => {
    const perfTimer = performanceMonitor.startTimer('coding');
    const command = req.body.command;

    if (!command || typeof command !== 'string') {
        performanceMonitor.endTimer(perfTimer, { success: false });
        return res.status(400).json({ error: "Invalid payload format." });
    }

    if (permissionSystem.isDangerousOperation(command)) {
        performanceMonitor.endTimer(perfTimer, { success: false, reason: 'dangerous' });
        const confirmation = permissionSystem.createConfirmationRequest('run_terminal', { command });
        actionLogger.logAction('execute_command_blocked', { command, reason: 'Dangerous operation detected' }, 'blocked');
        return res.status(403).json({
            error: "Dangerous operation detected. Requires confirmation.",
            requiresConfirmation: true,
            confirmation
        });
    }

    actionLogger.logAction('execute_command', { command }, 'pending');
    logger.info(`[EXECUTING SYSTEM SCRIPT] ${command}`);

    exec(command, (error, stdout, stderr) => {
        const metric = performanceMonitor.endTimer(perfTimer, { success: !error });
        performanceMonitor.logSlowOperation(metric);

        if (error) {
            logger.error(`[EXEC ERROR] ${error.message}`);
            actionLogger.logError(error, { command });
            return res.status(500).json({ error: error.message });
        }
        actionLogger.logAction('execute_command', { command }, 'success');
        res.json({ success: true, stdout, stderr });
    });
});

// File operations (protected)
app.post('/api/files', authenticate, (req, res) => {
    const perfTimer = performanceMonitor.startTimer('file_ops');
    const { action, keyword, content, filePath } = req.body;

    if (!keyword && !filePath) {
        performanceMonitor.endTimer(perfTimer, { success: false });
        return res.status(400).json({ error: "Invalid keyword or filePath parameter." });
    }

    actionLogger.logAction('file_operation', { action, keyword, filePath }, 'pending');

    if (action === 'open') {
        const findCmd = `mdfind -name "${keyword}" | head -n 1`;
        exec(findCmd, (err, stdout) => {
            const pathMatch = stdout.trim();
            if (!pathMatch) {
                performanceMonitor.endTimer(perfTimer, { success: false });
                actionLogger.logAction('file_operation', { action, keyword }, 'failed');
                return res.status(404).json({ error: `File not found.` });
            }
            exec(`open "${pathMatch}"`, (errOp) => {
                if (errOp) {
                    performanceMonitor.endTimer(perfTimer, { success: false });
                    actionLogger.logError(errOp, { action, keyword });
                    return res.status(500).json({ error: "Failed to open file." });
                }
                performanceMonitor.endTimer(perfTimer, { success: true });
                actionLogger.logAction('file_operation', { action, keyword, openedPath: pathMatch }, 'success');
                res.json({ success: true, openedPath: pathMatch });
            });
        });
    } else if (action === 'open_folder') {
        const findCmd = `mdfind 'kMDItemContentType == "public.folder" && kMDItemFSName == "*${keyword}*"c' | head -n 1`;
        exec(findCmd, (err, stdout) => {
            const pathMatch = stdout.trim();
            if (!pathMatch) {
                performanceMonitor.endTimer(perfTimer, { success: false });
                actionLogger.logAction('file_operation', { action, keyword }, 'failed');
                return res.status(404).json({ error: `Folder not found.` });
            }
            exec(`open "${pathMatch}"`, (errOp) => {
                if (errOp) {
                    performanceMonitor.endTimer(perfTimer, { success: false });
                    actionLogger.logError(errOp, { action, keyword });
                    return res.status(500).json({ error: "Failed to open folder." });
                }
                performanceMonitor.endTimer(perfTimer, { success: true });
                actionLogger.logAction('file_operation', { action, keyword, openedPath: pathMatch }, 'success');
                res.json({ success: true, openedPath: pathMatch });
            });
        });
    } else if (action === 'close') {
        exec(`osascript -e 'tell application "System Events" to get name of every application process whose visible is true'`, (err, stdout) => {
            if (err) {
                performanceMonitor.endTimer(perfTimer, { success: false });
                actionLogger.logError(err, { action, keyword });
                return res.status(500).json({ error: "Failed to list apps for Omni-Closer." });
            }

            const apps = stdout.trim().split(', ');
            let combinedScript = '';
            apps.forEach(app => {
                combinedScript += `
try
    tell application "${app}"
        close (every window whose name contains "${keyword}")
    end tell
end try\n`;
            });

            const cmd = `osascript << 'EOF'\n${combinedScript}\nEOF`;
            exec(cmd, (err) => {
                if (err) {
                    performanceMonitor.endTimer(perfTimer, { success: false });
                    actionLogger.logError(err, { action, keyword });
                    return res.status(500).json({ error: "Failed to natively close file matching keyword." });
                }
                performanceMonitor.endTimer(perfTimer, { success: true });
                actionLogger.logAction('file_operation', { action, keyword }, 'success');
                res.json({ success: true });
            });
        });
    } else if (action === 'create_folder') {
        const targetPath = path.join(WORKSPACE_DIR, keyword);
        if (!fs.existsSync(targetPath)) {
            fs.mkdirSync(targetPath, { recursive: true });
        }
        performanceMonitor.endTimer(perfTimer, { success: true });
        actionLogger.logAction('file_operation', { action, keyword, createdPath: targetPath }, 'success');
        res.json({ success: true, createdPath: targetPath });
    } else if (action === 'create_note') {
        if (!content || typeof content !== 'string') {
            performanceMonitor.endTimer(perfTimer, { success: false });
            return res.status(400).json({ error: "Invalid content payload for creating note." });
        }
        let filename = keyword;
        if (!path.extname(filename)) filename += '.md';

        const targetPath = path.join(WORKSPACE_DIR, filename);

        if (fs.existsSync(targetPath)) {
            backupSystem.backupBeforeEdit(targetPath).then(() => {
                fs.writeFileSync(targetPath, content, 'utf8');
                performanceMonitor.endTimer(perfTimer, { success: true });
                actionLogger.logAction('file_operation', { action, keyword, createdPath: targetPath, backedUp: true }, 'success');
                res.json({ success: true, createdPath: targetPath, backedUp: true });
            }).catch(err => {
                logger.error('[BACKUP] Failed to backup before edit:', err.message);
                fs.writeFileSync(targetPath, content, 'utf8');
                performanceMonitor.endTimer(perfTimer, { success: true });
                actionLogger.logAction('file_operation', { action, keyword, createdPath: targetPath, backedUp: false }, 'success');
                res.json({ success: true, createdPath: targetPath, backedUp: false });
            });
        } else {
            fs.writeFileSync(targetPath, content, 'utf8');
            performanceMonitor.endTimer(perfTimer, { success: true });
            actionLogger.logAction('file_operation', { action, keyword, createdPath: targetPath }, 'success');
            res.json({ success: true, createdPath: targetPath });
        }
    } else if (action === 'edit_file') {
        if (!filePath || !content) {
            performanceMonitor.endTimer(perfTimer, { success: false });
            return res.status(400).json({ error: "filePath and content required for edit." });
        }

        backupSystem.backupBeforeEdit(filePath).then(() => {
            fs.writeFileSync(filePath, content, 'utf8');
            performanceMonitor.endTimer(perfTimer, { success: true });
            actionLogger.logAction('file_operation', { action, filePath, backedUp: true }, 'success');
            res.json({ success: true, filePath, backedUp: true });
        }).catch(err => {
            performanceMonitor.endTimer(perfTimer, { success: false });
            actionLogger.logError(err, { action, filePath });
            res.status(500).json({ error: "Failed to backup before edit" });
        });
    } else if (action === 'delete_note') {
        let filename = keyword;
        if (!path.extname(filename)) filename += '.md';
        const targetPath = path.join(WORKSPACE_DIR, filename);

        const permission = toolRegistry.checkPermission('delete_note', false);
        if (permission.requiresConfirmation) {
            performanceMonitor.endTimer(perfTimer, { success: false, reason: 'confirmation_required' });
            const confirmation = permissionSystem.createConfirmationRequest('delete_note', { filePath: targetPath });
            return res.status(403).json({
                error: "Delete requires confirmation.",
                requiresConfirmation: true,
                confirmation
            });
        }

        if (fs.existsSync(targetPath)) {
            backupSystem.backupBeforeEdit(targetPath).then(() => {
                exec(`mv "${targetPath}" ~/.Trash/`, (errOp) => {
                    if (errOp) {
                        performanceMonitor.endTimer(perfTimer, { success: false });
                        actionLogger.logError(errOp, { action, targetPath });
                        return res.status(500).json({ error: "Failed to move file to trash." });
                    }
                    performanceMonitor.endTimer(perfTimer, { success: true });
                    actionLogger.logAction('file_operation', { action, targetPath, backedUp: true }, 'success');
                    res.json({ success: true, deletedPath: targetPath, backedUp: true });
                });
            }).catch(err => {
                performanceMonitor.endTimer(perfTimer, { success: false });
                actionLogger.logError(err, { action, targetPath });
                res.status(500).json({ error: "Failed to backup before delete" });
            });
        } else {
            performanceMonitor.endTimer(perfTimer, { success: false });
            actionLogger.logAction('file_operation', { action, targetPath }, 'failed');
            res.status(404).json({ error: "File not found." });
        }
    } else {
        performanceMonitor.endTimer(perfTimer, { success: false });
        actionLogger.logAction('file_operation', { action }, 'failed');
        res.status(400).json({ error: "Invalid action payload." });
    }
});

app.get('/api/notes', (req, res) => {
    try {
        const files = fs.readdirSync(WORKSPACE_DIR);
        const notes = files
            .filter(file => file.endsWith('.md') || file.endsWith('.txt'))
            .map(file => {
                const content = fs.readFileSync(path.join(WORKSPACE_DIR, file), 'utf8');
                return { title: file, content };
            });
        res.json({ success: true, notes });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Memory endpoints
/**
 * @swagger
 * /api/memory/entry:
 *   post:
 *     summary: Add memory entry
 *     tags: [Memory]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - content
 *             properties:
 *               content:
 *                 type: string
 *               category:
 *                 type: string
 *               importance:
 *                 type: number
 *                 minimum: 0
 *                 maximum: 100
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Memory entry added
 */
app.post('/api/memory/entry', validateBody(Joi.object({
    content: Joi.string().required(),
    category: Joi.string(),
    importance: Joi.number().min(0).max(100),
    tags: Joi.array().items(Joi.string())
})), async (req, res) => {
    try {
        const { content, category, importance, tags } = req.body;
        const result = await memoryDb.addMemoryEntry(content, category || 'general', importance || 50, tags || []);
        actionLogger.logAction('memory_add', { content, category }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { content: req.body.content });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/entries', async (req, res) => {
    try {
        const category = req.query.category || null;
        const limit = parseInt(req.query.limit) || 50;
        const entries = await memoryDb.getMemoryEntries(category, limit, {
            includeStale: req.query.includeStale === 'true'
        });
        res.json({ success: true, entries });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/profile', async (req, res) => {
    try {
        const profile = await memoryDb.getPersonalizationProfile();
        res.json({ success: true, profile });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/memory/profile' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/hygiene', async (req, res) => {
    try {
        const result = await memoryDb.runMemoryHygiene();
        actionLogger.logAction('memory_hygiene', result, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/memory/hygiene' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/search', async (req, res) => {
    try {
        const keyword = req.query.keyword;
        const limit = parseInt(req.query.limit) || 20;
        if (!keyword) {
            return res.status(400).json({ error: "keyword parameter required" });
        }
        const entries = await memoryDb.searchMemoryByKeyword(keyword, limit);
        res.json({ success: true, entries });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/tags', async (req, res) => {
    try {
        const tags = req.query.tags?.split(',') || [];
        const limit = parseInt(req.query.limit) || 20;
        if (tags.length === 0) {
            return res.status(400).json({ error: "tags parameter required" });
        }
        const entries = await memoryDb.getMemoryByTags(tags, limit);
        res.json({ success: true, entries });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/memory/entry/:memoryId', async (req, res) => {
    try {
        const result = await memoryDb.deleteMemoryEntry(req.params.memoryId);
        actionLogger.logAction('memory_delete', { memoryId: req.params.memoryId }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { memoryId: req.params.memoryId });
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/memory/entry/:memoryId', async (req, res) => {
    try {
        const allowed = ['content', 'category', 'importance', 'pinned', 'stale', 'confidence'];
        const updates = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => allowed.includes(key)));
        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ error: "No supported memory fields provided" });
        }
        const result = await memoryDb.updateMemoryEntry(req.params.memoryId, updates);
        actionLogger.logAction('memory_update', { memoryId: req.params.memoryId, updates: Object.keys(updates) }, 'success');
        if (result.success === false) {
            return res.status(404).json(result);
        }
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { memoryId: req.params.memoryId });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/entry/:memoryId/pin', async (req, res) => {
    try {
        const result = await memoryDb.pinMemoryEntry(req.params.memoryId, req.body?.pinned !== false);
        actionLogger.logAction('memory_pin', { memoryId: req.params.memoryId, pinned: result.pinned }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { memoryId: req.params.memoryId });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/entry/:memoryId/stale', async (req, res) => {
    try {
        const result = await memoryDb.markMemoryStale(req.params.memoryId, req.body?.stale !== false, req.body?.supersededBy || null);
        actionLogger.logAction('memory_stale', { memoryId: req.params.memoryId, stale: result.stale }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { memoryId: req.params.memoryId });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/merge', async (req, res) => {
    try {
        const { targetId, sourceIds } = req.body || {};
        if (!targetId || !Array.isArray(sourceIds)) {
            return res.status(400).json({ error: "targetId and sourceIds are required" });
        }
        const result = await memoryDb.mergeMemoryEntries(targetId, sourceIds);
        actionLogger.logAction('memory_merge', { targetId, count: sourceIds.length }, result.success ? 'success' : 'warning');
        res.json({ success: result.success !== false, result });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/memory/merge' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/preference', async (req, res) => {
    try {
        const { key, value, source } = req.body || {};
        if (!key || value == null) {
            return res.status(400).json({ error: "key and value are required" });
        }
        const result = await memoryDb.setUserPreference(key, value, source || 'control-center');
        await memoryDb.addMemoryEntry(`${key}: ${value}`, key.startsWith('favorite_') ? 'preference' : 'identity', 85, ['profile', 'manual']);
        actionLogger.logAction('memory_preference_set', { key }, 'success');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/memory/preference' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/reset', async (req, res) => {
    try {
        const { confirm, scope } = req.body || {};
        if (confirm !== 'RESET_SUNDAY_MEMORY') {
            return res.status(400).json({ error: "Confirmation token required: RESET_SUNDAY_MEMORY" });
        }
        const result = await memoryDb.resetPersonalMemory(scope || 'personal');
        actionLogger.logAction('memory_reset', { scope: scope || 'personal' }, 'warning');
        res.json({ success: true, result });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/memory/reset' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/stats', async (req, res) => {
    try {
        const stats = await memoryDb.getMemoryStats();
        res.json({ success: true, stats });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory/conversation', async (req, res) => {
    try {
        const { role, content } = req.body;
        if (!role || !content) {
            return res.status(400).json({ error: "role and content required" });
        }
        const result = await memoryDb.addConversationEntry(role, content);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/conversations', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 10;
        const conversations = await memoryDb.getRecentConversations(limit);
        res.json({ success: true, conversations });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/preferences', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;
        const preferences = await memoryDb.getUserPreferences(limit);
        res.json({ success: true, preferences });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory/projects', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 20;
        const projects = await memoryDb.getProjectContexts(limit);
        res.json({ success: true, projects });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/memory', async (req, res) => {
    try {
        const memory = await memoryDb.getMemory();
        res.json({ success: true, memory });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/memory', async (req, res) => {
    try {
        const payload = req.body;
        if (payload.fact) {
            await memoryDb.addFact(payload.fact);
            actionLogger.logAction('memory_fact_add', { fact: payload.fact }, 'success');
            res.json({ success: true });
        } else if (payload.routine) {
            await memoryDb.addRoutine(payload.name, payload.routine);
            actionLogger.logAction('memory_routine_add', { name: payload.name }, 'success');
            res.json({ success: true });
        } else if (payload.action) {
            const { action, payload: innerPayload } = payload;
            if (action === 'addFact') {
                await memoryDb.addFact(innerPayload.fact);
                res.json({ success: true });
            } else if (action === 'addRoutine') {
                await memoryDb.addRoutine(innerPayload.name, innerPayload.sequence);
                res.json({ success: true });
            } else if (action === 'trackApp') {
                await memoryDb.trackApp(innerPayload.appName);
                res.json({ success: true });
            } else if (action === 'addRecentTask') {
                await memoryDb.addRecentTask(innerPayload.description, {
                    taskId: innerPayload.taskId,
                    status: innerPayload.status,
                    category: innerPayload.category
                });
                res.json({ success: true });
            } else if (action === 'setPreference') {
                await memoryDb.setUserPreference(innerPayload.key, innerPayload.value, innerPayload.source || 'frontend');
                res.json({ success: true });
            } else if (action === 'saveProjectContext') {
                await memoryDb.saveProjectContext(innerPayload.projectKey, innerPayload.content);
                res.json({ success: true });
            } else {
                res.status(400).json({ error: "Invalid memory action" });
            }
        } else {
            res.status(400).json({ error: "Invalid payload format." });
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tasks/history', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 20;
        const tasks = await memoryDb.getRecentTaskRuns(limit);
        res.json({ success: true, tasks });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tasks/active', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 20;
        const tasks = await memoryDb.getActiveTaskRuns(limit);
        res.json({ success: true, tasks });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tasks', async (req, res) => {
    try {
        const limit = Math.max(1, Math.min(parseInt(req.query.limit) || 20, 100));
        const [recent, active] = await Promise.all([
            memoryDb.getRecentTaskRuns(limit),
            memoryDb.getActiveTaskRuns(limit)
        ]);
        res.json({ success: true, recent, active });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/tasks' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/tasks/:taskId', async (req, res) => {
    try {
        const task = await memoryDb.getTaskRun(req.params.taskId);
        if (!task) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }
        res.json({ success: true, task });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tasks/:taskId/resume', async (req, res) => {
    try {
        const task = await memoryDb.getTaskRun(req.params.taskId);
        if (!task) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }
        const result = await memoryDb.updateTaskRun(req.params.taskId, {
            status: 'in_progress',
            metadata: {
                ...(task.metadata || {}),
                recoveryAction: 'resume',
                recoveredAt: new Date().toISOString()
            }
        });
        res.json({ success: true, result, message: 'Task marked ready to resume from its last saved state.' });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/tasks/:taskId/resume', taskId: req.params.taskId });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tasks/:taskId/retry', async (req, res) => {
    try {
        const task = await memoryDb.getTaskRun(req.params.taskId);
        if (!task) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }
        const result = await memoryDb.updateTaskRun(req.params.taskId, {
            status: 'queued',
            metadata: {
                ...(task.metadata || {}),
                recoveryAction: 'retry',
                retriedAt: new Date().toISOString()
            }
        });
        res.json({ success: true, result, message: 'Task queued for retry.' });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/tasks/:taskId/retry', taskId: req.params.taskId });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tasks/:taskId/cancel', async (req, res) => {
    try {
        const task = await memoryDb.getTaskRun(req.params.taskId);
        if (!task) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }
        const result = await memoryDb.updateTaskRun(req.params.taskId, {
            status: 'cancelled',
            completedAt: new Date().toISOString(),
            metadata: {
                ...(task.metadata || {}),
                recoveryAction: 'cancel',
                cancelledAt: new Date().toISOString()
            }
        });
        res.json({ success: true, result, message: 'Task cancelled and saved.' });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/tasks/:taskId/cancel', taskId: req.params.taskId });
        res.status(500).json({ error: err.message });
    }
});

async function requireMobileDevice(req, res) {
    const auth = await mobileCompanion.authenticateRequest(req);
    if (!auth.success) {
        res.status(auth.status || 401).json({ success: false, error: auth.error });
        return null;
    }
    return auth.device;
}

function sendWebSocketJson(socket, payload) {
    if (!socket || socket.destroyed) {
        return;
    }
    const body = Buffer.from(JSON.stringify(payload));
    const header = [];
    header.push(0x81);
    if (body.length < 126) {
        header.push(body.length);
    } else if (body.length < 65536) {
        header.push(126, (body.length >> 8) & 0xff, body.length & 0xff);
    } else {
        header.push(127, 0, 0, 0, 0, (body.length >>> 24) & 0xff, (body.length >>> 16) & 0xff, (body.length >>> 8) & 0xff, body.length & 0xff);
    }
    socket.write(Buffer.concat([Buffer.from(header), body]));
}

function parseWebSocketFrames(buffer) {
    const messages = [];
    let offset = 0;
    let closed = false;

    while (offset + 2 <= buffer.length) {
        const first = buffer[offset];
        const second = buffer[offset + 1];
        const opcode = first & 0x0f;
        const masked = Boolean(second & 0x80);
        let length = second & 0x7f;
        let cursor = offset + 2;

        if (length === 126) {
            if (cursor + 2 > buffer.length) break;
            length = buffer.readUInt16BE(cursor);
            cursor += 2;
        } else if (length === 127) {
            if (cursor + 8 > buffer.length) break;
            const high = buffer.readUInt32BE(cursor);
            const low = buffer.readUInt32BE(cursor + 4);
            length = high * 4294967296 + low;
            cursor += 8;
        }

        const maskOffset = cursor;
        if (masked) cursor += 4;
        if (cursor + length > buffer.length) break;

        const payload = Buffer.from(buffer.subarray(cursor, cursor + length));
        if (masked) {
            const mask = buffer.subarray(maskOffset, maskOffset + 4);
            for (let index = 0; index < payload.length; index += 1) {
                payload[index] ^= mask[index % 4];
            }
        }

        if (opcode === 0x8) {
            closed = true;
            offset = cursor + length;
            break;
        }
        if (opcode === 0x1) {
            messages.push(payload.toString('utf8'));
        }
        offset = cursor + length;
    }

    return { messages, remaining: buffer.subarray(offset), closed };
}

function handleMobileLiveUpgrade(req, socket, head) {
    const pathname = req.url.split('?')[0];
    if (pathname !== '/api/mobile/live') {
        socket.destroy();
        return;
    }

    const key = req.headers['sec-websocket-key'];
    if (!key) {
        socket.destroy();
        return;
    }

    const accept = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
    socket.write([
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n'
    ].join('\r\n'));

    const state = {
        device: null,
        unsubscribe: null,
        buffer: Buffer.from(head || [])
    };

    const close = () => {
        if (state.unsubscribe) {
            state.unsubscribe();
            state.unsubscribe = null;
        }
        if (!socket.destroyed) {
            socket.end();
        }
    };

    const handleMessage = async (raw) => {
        let message;
        try {
            message = JSON.parse(raw);
        } catch {
            sendWebSocketJson(socket, { type: 'error', error: 'Invalid JSON WebSocket message.' });
            return;
        }

        if (message.type === 'ping') {
            sendWebSocketJson(socket, { type: 'pong', at: new Date().toISOString() });
            return;
        }

        if (message.type === 'auth') {
            const auth = await mobileCompanion.authenticateRequest({
                headers: {
                    authorization: `Bearer ${message.deviceId || ''}:${message.token || ''}`
                }
            });
            if (!auth.success) {
                sendWebSocketJson(socket, { type: 'auth.error', error: auth.error });
                close();
                return;
            }
            state.device = auth.device;
            if (!state.unsubscribe) {
                state.unsubscribe = mobileCompanion.subscribeLive((event) => {
                    sendWebSocketJson(socket, { type: 'event', event });
                });
            }
            const snapshot = await mobileCompanion.getLiveSnapshot({ after: message.after || 0 });
            sendWebSocketJson(socket, { type: 'auth.ok', device: state.device, snapshot });
            return;
        }

        if (!state.device) {
            sendWebSocketJson(socket, { type: 'error', error: 'Authenticate before sending commands.' });
            return;
        }

        if (message.type === 'subscribe') {
            sendWebSocketJson(socket, {
                type: 'snapshot',
                snapshot: await mobileCompanion.getLiveSnapshot({ after: message.after || 0 })
            });
            return;
        }

        if (message.type === 'send_message') {
            const result = await mobileCompanion.submitChatMessage({
                device: state.device,
                chatId: message.chatId || null,
                input: message.input || message.content
            });
            sendWebSocketJson(socket, { type: 'chat.accepted', result });
            return;
        }

        if (message.type === 'cancel_task' || message.type === 'retry_task' || message.type === 'resume_task') {
            const status = message.type === 'cancel_task' ? 'cancelled' : message.type === 'retry_task' ? 'queued' : 'in_progress';
            const label = message.type === 'cancel_task' ? 'Cancelled from mobile.' : message.type === 'retry_task' ? 'Retry requested from mobile.' : 'Resume requested from mobile.';
            sendWebSocketJson(socket, {
                type: `${message.type}.result`,
                result: await mobileCompanion.markTask(message.taskId, status, label)
            });
            return;
        }

        if (message.type === 'approve' || message.type === 'deny') {
            sendWebSocketJson(socket, {
                type: `${message.type}.result`,
                result: await mobileCompanion.decideApproval(message.approvalId, message.type === 'approve' ? 'approve' : 'deny')
            });
            return;
        }

        sendWebSocketJson(socket, { type: 'error', error: `Unsupported message type: ${message.type}` });
    };

    const consume = () => {
        const parsed = parseWebSocketFrames(state.buffer);
        state.buffer = parsed.remaining;
        if (parsed.closed) {
            close();
            return;
        }
        parsed.messages.forEach((message) => {
            handleMessage(message).catch((err) => sendWebSocketJson(socket, { type: 'error', error: err.message }));
        });
    };

    socket.on('data', (chunk) => {
        state.buffer = Buffer.concat([state.buffer, chunk]);
        consume();
    });
    socket.on('close', close);
    socket.on('error', close);
    consume();
}

app.get('/api/mobile/status', async (req, res) => {
    try {
        res.json(await mobileCompanion.status(req));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/status' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/pairing-code', async (req, res) => {
    try {
        res.json(await mobileCompanion.createPairingCode(req));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/pairing-code' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/pair', async (req, res) => {
    try {
        const result = await mobileCompanion.pairDevice({
            code: req.body.code,
            name: req.body.name,
            userName: req.body.userName,
            platform: req.body.platform
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/pair' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/devices', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listDevices());
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/devices' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/devices/:deviceId/revoke', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.revokeDevice(req.params.deviceId));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/devices/:deviceId/revoke', deviceId: req.params.deviceId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/devices/:deviceId/rename', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.renameDevice(req.params.deviceId, {
            name: req.body.name,
            userName: req.body.userName
        }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/devices/:deviceId/rename', deviceId: req.params.deviceId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/chats', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listConversations({
            deviceId: device.deviceId,
            includeArchived: req.query.includeArchived === 'true',
            limit: req.query.limit
        }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/chats', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.createConversation({
            deviceId: device.deviceId,
            title: req.body.title || 'New SUNDAY thread',
            context: req.body.context || {}
        });
        res.status(201).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.patch('/api/mobile/chats/:chatId', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.updateConversation(req.params.chatId, {
            title: req.body.title,
            summary: req.body.summary,
            context: req.body.context
        }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.delete('/api/mobile/chats/:chatId', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.deleteConversation(req.params.chatId));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/chats/:chatId/archive', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.archiveConversation(req.params.chatId));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId/archive', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/chats/:chatId/pin', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.pinConversation(req.params.chatId, req.body.pinned !== false));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId/pin', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/chats/:chatId/messages', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listMessages(req.params.chatId, { limit: req.query.limit }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId/messages', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/chats/:chatId/messages', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.submitChatMessage({
            device,
            chatId: req.params.chatId,
            input: req.body.input || req.body.content
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/chats/:chatId/messages', chatId: req.params.chatId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/live/snapshot', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.getLiveSnapshot({
            after: req.query.after,
            limit: req.query.limit
        }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/live/snapshot' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/suggestions', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listSuggestions(device.deviceId, req.query.chatId || null));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/suggestions' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/artifacts/:artifactId', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.getArtifact(req.params.artifactId);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/artifacts/:artifactId', artifactId: req.params.artifactId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/artifacts/:artifactId/download', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.getArtifact(req.params.artifactId);
        if (!result.success || !result.artifact?.filePath || !fs.existsSync(result.artifact.filePath)) {
            res.status(404).json({ success: false, error: 'Artifact file not found.' });
            return;
        }
        res.download(result.artifact.filePath, result.artifact.fileName);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/artifacts/:artifactId/download', artifactId: req.params.artifactId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/command', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.submitCommand({
            device,
            input: req.body.input || req.body.command
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/command' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/locations', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listLocations(req.query.limit));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/locations' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/tasks', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listTasks({ limit: req.query.limit }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/tasks/:taskId', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.getTask(req.params.taskId);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks/:taskId', taskId: req.params.taskId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/tasks/:taskId/events', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.getTaskEvents(req.params.taskId, req.query.after);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks/:taskId/events', taskId: req.params.taskId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/tasks/:taskId/cancel', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.markTask(req.params.taskId, 'cancelled', 'Cancelled from mobile.'));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks/:taskId/cancel', taskId: req.params.taskId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/tasks/:taskId/retry', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.markTask(req.params.taskId, 'queued', 'Retry requested from mobile.'));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks/:taskId/retry', taskId: req.params.taskId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/tasks/:taskId/resume', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.markTask(req.params.taskId, 'in_progress', 'Resume requested from mobile.'));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/tasks/:taskId/resume', taskId: req.params.taskId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/outputs', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listOutputs(req.query.limit));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/outputs' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/outputs/:outputId', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.getOutput(req.params.outputId);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/outputs/:outputId', outputId: req.params.outputId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/outputs/:outputId/open', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.openOutput(req.params.outputId);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/outputs/:outputId/open', outputId: req.params.outputId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/approvals', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listApprovals(device.deviceId));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/approvals' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/approvals/:approvalId/approve', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.decideApproval(req.params.approvalId, 'approve'));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/approvals/:approvalId/approve', approvalId: req.params.approvalId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/approvals/:approvalId/deny', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.decideApproval(req.params.approvalId, 'deny'));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/approvals/:approvalId/deny', approvalId: req.params.approvalId });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/upload', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.saveUpload({
            deviceId: device.deviceId,
            device,
            chatId: req.body.chatId || null,
            fileName: req.body.fileName,
            mimeType: req.body.mimeType,
            base64: req.body.base64,
            text: req.body.text,
            autoSummarize: req.body.autoSummarize !== false
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/upload' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/share', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.shareToSunday({
            device,
            type: req.body.type,
            text: req.body.text,
            url: req.body.url,
            fileName: req.body.fileName,
            mimeType: req.body.mimeType,
            base64: req.body.base64,
            command: req.body.command
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/share' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/inbox', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.listInbox(device.deviceId, req.query.limit));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/inbox' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/inbox', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        const result = await mobileCompanion.enqueueInboxCommand({
            device,
            input: req.body.input || req.body.command,
            source: req.body.source || 'mobile',
            runNow: req.body.runNow !== false
        });
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/inbox' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/autostart/status', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.getAutostartStatus());
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/autostart/status' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/autostart/install', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.installAutostart());
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/autostart/install' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/remote/enable', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.enableRemoteAccess({
            deviceId: device.deviceId,
            relayUrl: req.body.relayUrl,
            mode: req.body.mode
        }));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/remote/enable' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/mobile/brief', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.brief(device.deviceId));
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/brief' });
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/mobile/emergency-stop', async (req, res) => {
    try {
        const device = await requireMobileDevice(req, res);
        if (!device) return;
        res.json(await mobileCompanion.emergencyStop());
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/mobile/emergency-stop' });
        res.status(500).json({ success: false, error: err.message });
    }
});

// Routine endpoints
app.get('/api/routines', async (req, res) => {
    try {
        const [routines, suggestions] = await Promise.all([
            routineExecutor.getRoutines(),
            routineExecutor.suggestRoutines({
                minRepeats: parseInt(req.query.minRepeats) || 2,
                limit: parseInt(req.query.limit) || 8
            })
        ]);
        res.json({ success: true, routines, suggestions });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/routines' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/routine/execute', validateBody(Joi.object({
    routineName: Joi.string().required(),
    parameters: Joi.object()
})), async (req, res) => {
    try {
        const { routineName, parameters } = req.body;
        const result = await routineExecutor.executeRoutine(routineName, parameters || {});
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { routineName: req.body.routineName });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/routine/save', validateBody(Joi.object({
    name: Joi.string().required(),
    steps: Joi.array().items(Joi.object()).required()
})), async (req, res) => {
    try {
        const { name, steps } = req.body;
        const result = await routineExecutor.saveRoutine(name, steps);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { name: req.body.name });
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/routine/:name', async (req, res) => {
    try {
        const result = await routineExecutor.deleteRoutine(req.params.name);
        res.status(result.success ? 200 : 404).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/routine/:name', name: req.params.name });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/routine/list', async (req, res) => {
    try {
        const routines = await routineExecutor.getRoutines();
        res.json({ success: true, routines });
    } catch (err) {
        actionLogger.logError(err, {});
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/routine/:routineName', async (req, res) => {
    try {
        const result = await routineExecutor.deleteRoutine(req.params.routineName);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { routineName: req.params.routineName });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/routine/predefined', (req, res) => {
    res.json({ success: true, routines: Object.keys(routineExecutor.PREDEFINED_ROUTINES) });
});

app.post('/api/routine/initialize', async (req, res) => {
    try {
        await routineExecutor.initializePredefinedRoutines();
        res.json({ success: true, message: "Predefined routines initialized" });
    } catch (err) {
        actionLogger.logError(err, {});
        res.status(500).json({ error: err.message });
    }
});

// Config endpoint
app.get('/api/config', (req, res) => {
    const configPath = path.join(__dirname, 'config.json');
    if (fs.existsSync(configPath)) {
        const config = fs.readFileSync(configPath, 'utf8');
        res.type('json').send(config);
    } else {
        res.status(404).send();
    }
});

// Chat endpoint
/**
 * @swagger
 * /api/chat:
 *   post:
 *     summary: Chat with AI (automatic model selection)
 *     tags: [AI]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               messages:
 *                 type: array
 *                 items:
 *                   type: object
 *               prompt:
 *                 type: string
 *               model:
 *                 type: string
 *     responses:
 *       200:
 *         description: AI response
 */
app.post('/api/chat', async (req, res) => {
    agentRoutes.handleChatStream(req, res);
});

app.get('/api/chat/contract', (req, res) => {
    agentRoutes.handleChatContract(req, res);
});

// Agent routes
/**
 * @swagger
 * /api/agent:
 *   post:
 *     summary: Execute agent task
 *     tags: [Agents]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Agent response
 */
app.post('/api/agent', async (req, res) => {
    agentRoutes.handleAgentRequest(req, res);
});

/**
 * @swagger
 * /api/agent/{agent}:
 *   get:
 *     summary: Get agent status
 *     tags: [Agents]
 *     parameters:
 *       - in: path
 *         name: agent
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Agent status
 */
app.get('/api/agent/:agent', (req, res) => {
    agentRoutes.handleAgentStatus(req, res);
});

// Model routes
app.get('/api/models/status', (req, res) => {
    modelRoutes.handleModelStatus(req, res);
});

app.get('/api/models/profile', (req, res) => {
    modelRoutes.handleModelProfile(req, res);
});

app.post('/api/models/benchmark', (req, res) => {
    modelRoutes.handleBenchmarkProfile(req, res);
});

app.get('/api/models', (req, res) => {
    modelRoutes.handleListModels(req, res);
});

app.post('/api/models/pull', (req, res) => {
    modelRoutes.handlePullModel(req, res);
});

app.post('/api/models/delete', (req, res) => {
    modelRoutes.handleDeleteModel(req, res);
});

app.post('/api/models/preload', (req, res) => {
    modelRoutes.handlePreloadModels(req, res);
});

// Progress Streaming (SSE)
app.get('/api/tasks/:taskId/events', (req, res) => {
    const { taskId } = req.params;
    const task = progressStream.getTask(taskId);

    if (!task) {
        return res.status(404).json({ error: 'Task not found' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');

    let lastEventId = parseInt(req.query.afterEventId || '0', 10);
    const flushNewEvents = () => {
        const events = progressStream.getTaskEvents(taskId, lastEventId);
        for (const event of events) {
            lastEventId = event.id;
            res.write(`data: ${JSON.stringify(event)}\n\n`);
        }

        const latestTask = progressStream.getTask(taskId);
        if (!latestTask || ['completed', 'failed'].includes(latestTask.status)) {
            clearInterval(poller);
            clearInterval(heartbeat);
            res.end();
        }
    };

    flushNewEvents();

    const heartbeat = setInterval(() => {
        res.write(': heartbeat\n\n');
    }, 15000);

    const poller = setInterval(flushNewEvents, 400);

    req.on('close', () => {
        clearInterval(poller);
        clearInterval(heartbeat);
    });
});

app.get('/api/progress/stream/:streamId', (req, res) => {
    const streamId = req.params.streamId;
    const stream = progressStream.getStream(streamId);
    
    if (!stream) {
        return res.status(404).json({ error: 'Stream not found' });
    }
    
    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    
    // Send initial state
    res.write(`data: ${JSON.stringify({ type: 'init', stream })}\n\n`);
    
    // Keep connection alive with heartbeat
    const heartbeat = setInterval(() => {
        res.write(`: heartbeat\n\n`);
    }, 30000);
    
    // Watch for updates (simplified - in production, use EventEmitter)
    const watchInterval = setInterval(() => {
        const updatedStream = progressStream.getStream(streamId);
        if (updatedStream) {
            res.write(`data: ${JSON.stringify({ type: 'update', stream: updatedStream })}\n\n`);
        } else {
            // Stream completed or deleted
            clearInterval(watchInterval);
            clearInterval(heartbeat);
            res.write(`data: ${JSON.stringify({ type: 'complete', streamId })}\n\n`);
            res.end();
        }
    }, 1000);
    
    req.on('close', () => {
        clearInterval(watchInterval);
        clearInterval(heartbeat);
    });
});

app.get('/api/progress/active', (req, res) => {
    const activeStreams = progressStream.getActiveStreams();
    res.json({ success: true, streams: activeStreams });
});

app.get('/api/progress/history', (req, res) => {
    const limit = parseInt(req.query.limit) || 10;
    const history = progressStream.getStreamHistory(limit);
    res.json({ success: true, history });
});

// Knowledge Base Endpoints
app.post('/api/knowledge/import', async (req, res) => {
    try {
        const payload = req.body || {};
        const result = payload.folderPath
            ? await knowledgeBase.importFolder(payload)
            : await knowledgeBase.importDocument(payload);
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/knowledge/import' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.post('/api/knowledge/query', async (req, res) => {
    try {
        const result = knowledgeBase.query(req.body || {});
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/knowledge/query' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// Math Tool Endpoints
app.post('/api/math/calculate', async (req, res) => {
    try {
        const { expression } = req.body;
        const result = await mathTool.calculate(expression);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/math/calculate' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/math/solve', async (req, res) => {
    try {
        const { expression } = req.body;
        const result = await mathTool.solve(expression);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/math/solve' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/math/equation', async (req, res) => {
    try {
        const { equation, variable } = req.body;
        const result = await mathTool.solveEquation(equation, variable || 'x');
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/math/equation' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/math/convert', async (req, res) => {
    try {
        const { value, fromUnit, toUnit } = req.body || {};
        const result = mathTool.convertUnits(value, fromUnit, toUnit);
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/math/convert' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/math/percentage', async (req, res) => {
    try {
        const result = mathTool.percentage(req.body || {});
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/math/percentage' });
        res.status(500).json({ error: err.message });
    }
});

// Screen Tool Endpoints
app.post('/api/screen/capture', async (req, res) => {
    try {
        if (!enforcePluginRoute(res, '/api/screen/read', 'safe')) return;
        const result = await screenTool.captureScreen();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/screen/capture' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/screen/ocr', async (req, res) => {
    try {
        if (!enforcePluginRoute(res, '/api/screen/read', 'safe')) return;
        const result = await screenTool.getTextFromScreen();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/screen/ocr' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/screen/window', async (req, res) => {
    try {
        if (!enforcePluginRoute(res, '/api/screen/read', 'safe')) return;
        const result = await screenTool.getActiveWindowInfo();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/screen/window' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/screen/windows', async (req, res) => {
    try {
        if (!enforcePluginRoute(res, '/api/screen/read', 'safe')) return;
        const result = await screenTool.listAllWindows();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/screen/windows' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/screen/read', async (req, res) => {
    try {
        if (!enforcePluginRoute(res, '/api/screen/read', 'safe')) return;
        const result = await screenTool.readScreenContext();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/screen/read' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// Web Search Endpoints
app.post('/api/web/search', async (req, res) => {
    try {
        const { query } = req.body;
        const result = await webSearchTool.search(query);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/web/search' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/web/check', async (req, res) => {
    try {
        const { query } = req.body;
        const shouldSearch = await webSearchTool.shouldUseWebSearch(query);
        const isBasic = await webSearchTool.isBasicQuestion(query);
        res.json({
            success: true,
            query,
            shouldUseWebSearch: shouldSearch,
            isBasicQuestion: isBasic
        });
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/web/check' });
        res.status(500).json({ error: err.message });
    }
});

// Browser Tool Endpoints
app.post('/api/browser/init', async (req, res) => {
    try {
        const { headless } = req.body;
        const result = await browserTool.initBrowser(headless !== false);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/init' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/navigate', async (req, res) => {
    try {
        const { url } = req.body;
        const result = await browserTool.navigateTo(url);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/navigate' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/click', async (req, res) => {
    try {
        const { pageId, selector } = req.body;
        const result = await browserTool.clickElement(pageId, selector);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/click' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/type', async (req, res) => {
    try {
        const { pageId, selector, text } = req.body;
        const result = await browserTool.typeText(pageId, selector, text);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/type' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/getText', async (req, res) => {
    try {
        const { pageId, selector } = req.body;
        const result = await browserTool.getText(pageId, selector);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/getText' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/screenshot', async (req, res) => {
    try {
        const { pageId, path } = req.body;
        const result = await browserTool.screenshot(pageId, path);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/screenshot' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/flow', async (req, res) => {
    try {
        const requiredPermission = req.body?.dryRun === true ? 'safe' : 'ask-first';
        if (!enforcePluginRoute(res, '/api/browser/flow', requiredPermission)) return;
        const result = await browserFlow.run(req.body || {});
        res.status(result.success ? 200 : 400).json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/flow' });
        res.status(500).json({
            success: false,
            error: err.message
        });
    }
});

app.post('/api/browser/close', async (req, res) => {
    try {
        const result = await browserTool.closeBrowser();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/close' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/openApp', async (req, res) => {
    try {
        const { browser } = req.body;
        const result = await browserTool.openBrowserApp(browser || 'Safari');
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/openApp' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/browser/openUrl', async (req, res) => {
    try {
        const { url, browser } = req.body;
        const result = await browserTool.openUrlInBrowser(url, browser || 'Safari');
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/browser/openUrl' });
        res.status(500).json({ error: err.message });
    }
});

// Voice Tool Endpoints
app.post('/api/voice/init', async (req, res) => {
    try {
        const { modelSize } = req.body;
        const result = await voiceTool.initModel(modelSize || 'base');
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/init' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/transcribe', async (req, res) => {
    try {
        const { audioPath, language } = req.body;
        const result = await voiceTool.transcribe(audioPath, { language });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/transcribe' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/transcribe-upload', async (req, res) => {
    try {
        const { audioBase64, mimeType, language, modelSize } = req.body;
        const result = await voiceTool.transcribeAudioBase64(audioBase64, { mimeType, language, modelSize });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/transcribe-upload' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/record', async (req, res) => {
    try {
        const { duration } = req.body;
        const result = await voiceTool.recordAudio(duration || 5);
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/record' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/microphone', async (req, res) => {
    try {
        const { duration, language } = req.body;
        const result = await voiceTool.transcribeMicrophone(duration || 5, { language });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/microphone' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/speak', async (req, res) => {
    try {
        const { text, voice } = req.body;
        const result = await voiceTool.speakText(text, voice || 'Samantha');
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/speak' });
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/voice/synthesize', async (req, res) => {
    try {
        const { text, voice, speed } = req.body;
        const result = await voiceTool.synthesizeToAudio(text, { voice, speed });
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/synthesize' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/voice/voices', async (req, res) => {
    try {
        const result = await voiceTool.listAvailableVoices();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/voices' });
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/voice/dependencies', async (req, res) => {
    try {
        const result = await voiceTool.checkDependencies();
        res.json(result);
    } catch (err) {
        actionLogger.logError(err, { endpoint: '/api/voice/dependencies' });
        res.status(500).json({ error: err.message });
    }
});

// 404 handler
app.use((req, res) => {
    res.status(404).send();
});

// Start server
const server = app.listen(PORT, () => {
    logger.info(`Jarvis OS Execution Backend running on Express at http://localhost:${PORT}`);
    logger.info(`API Documentation available at http://localhost:${PORT}/api-docs`);
    logger.info(`Prometheus metrics available at http://localhost:${PORT}/metrics`);
});

server.on('upgrade', handleMobileLiveUpgrade);
