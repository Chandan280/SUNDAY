// Routes Index - Central route handler
const agentRoutes = require('./agentRoutes');
const modelRoutes = require('./modelRoutes');

function setupRoutes(server) {
    server.on('request', async (req, res) => {
        // Enable CORS
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            return res.end();
        }

        // Agent routes
        if (req.method === 'POST' && req.url === '/api/agent') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                req.body = JSON.parse(body);
                return agentRoutes.handleAgentRequest(req, res);
            });
            return;
        }

        if (req.method === 'GET' && req.url.startsWith('/api/agent/')) {
            const agent = req.url.split('/').pop();
            return agentRoutes.handleAgentStatus(req, res);
        }

        // Model routes
        if (req.method === 'GET' && req.url === '/api/models/status') {
            return modelRoutes.handleModelStatus(req, res);
        }

        if (req.method === 'GET' && req.url === '/api/models') {
            return modelRoutes.handleListModels(req, res);
        }

        if (req.method === 'POST' && req.url === '/api/models/pull') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                req.body = JSON.parse(body);
                return modelRoutes.handlePullModel(req, res);
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/models/delete') {
            let body = '';
            req.on('data', chunk => body += chunk.toString());
            req.on('end', () => {
                req.body = JSON.parse(body);
                return modelRoutes.handleDeleteModel(req, res);
            });
            return;
        }

        if (req.method === 'POST' && req.url === '/api/models/preload') {
            return modelRoutes.handlePreloadModels(req, res);
        }
    });
}

module.exports = {
    setupRoutes
};
