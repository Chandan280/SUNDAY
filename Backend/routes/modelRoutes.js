// Model Routes - API endpoints for model management
const ollamaClient = require('../ollamaClient');
const modelPreloader = require('../core/modelPreloader');
const modelProfileManager = require('../core/modelProfileManager');
const modelTelemetry = require('../core/modelTelemetry');
const actionLogger = require('../logs/actionLogger');

async function handleModelStatus(req, res) {
    try {
        const status = await ollamaClient.getSystemStatus();
        const preloaderStatus = modelPreloader.getStatus();
        const profile = await modelProfileManager.getActiveProfile();
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            ...status,
            preloader: preloaderStatus,
            profile,
            telemetry: modelTelemetry.getStatus()
        }));
    } catch (error) {
        actionLogger.logError(error, {});
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handleListModels(req, res) {
    try {
        const models = await ollamaClient.listModels();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            success: true,
            models: models
        }));
    } catch (error) {
        actionLogger.logError(error, {});
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handlePullModel(req, res) {
    const { modelName } = req.body;
    
    if (!modelName) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Model name is required' }));
    }
    
    try {
        const result = await ollamaClient.pullModel(modelName);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(result));
    } catch (error) {
        actionLogger.logError(error, { modelName });
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handleDeleteModel(req, res) {
    const { modelName } = req.body;
    
    if (!modelName) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Model name is required' }));
    }
    
    try {
        const result = await ollamaClient.deleteModel(modelName);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(result));
    } catch (error) {
        actionLogger.logError(error, { modelName });
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handlePreloadModels(req, res) {
    try {
        const result = await modelPreloader.initialize();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(result));
    } catch (error) {
        actionLogger.logError(error, {});
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handleModelProfile(req, res) {
    try {
        const profile = await modelProfileManager.getActiveProfile();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            success: true,
            profile
        }));
    } catch (error) {
        actionLogger.logError(error, {});
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handleBenchmarkProfile(req, res) {
    try {
        const profile = await modelProfileManager.runBenchmarks({ persist: true });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            success: true,
            profile
        }));
    } catch (error) {
        actionLogger.logError(error, {});
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

module.exports = {
    handleModelStatus,
    handleModelProfile,
    handleBenchmarkProfile,
    handleListModels,
    handlePullModel,
    handleDeleteModel,
    handlePreloadModels
};
