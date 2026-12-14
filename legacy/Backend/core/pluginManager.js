const fs = require('fs');
const path = require('path');
const toolRegistry = require('../tools/toolRegistry');

const PLUGIN_DIR = process.env.SUNDAY_PLUGIN_DIR || path.join(__dirname, '..', 'plugins');
const PLUGIN_STATE_PATH = path.join(PLUGIN_DIR, 'plugins.json');
const VALID_PERMISSION_LEVELS = new Set(['safe', 'ask-first', 'dangerous', 'blocked']);
const PERMISSION_WEIGHT = {
    safe: 1,
    'ask-first': 2,
    dangerous: 3,
    blocked: 99
};

const BUILTIN_PLUGINS = [
    {
        id: 'screen-intelligence',
        name: 'Screen Intelligence',
        version: '0.1.0',
        routes: ['/api/screen/read'],
        tools: ['screen_capture', 'screen_ocr', 'window_info'],
        permissions: ['safe'],
        entrypoint: 'Backend/tools/screenTool.js',
        enabled: true,
        diagnostics: 'Reads current screen/window context for Jarvis-style awareness.'
    },
    {
        id: 'browser-flow',
        name: 'Browser Flow',
        version: '0.1.0',
        routes: ['/api/browser/flow'],
        tools: ['browser', 'browser_automation', 'browser_control'],
        permissions: ['safe', 'ask-first'],
        entrypoint: 'Backend/tools/browserTool.js',
        enabled: true,
        diagnostics: 'Runs structured browser read/click/type/screenshot flows.'
    },
    {
        id: 'knowledge-base',
        name: 'Knowledge Base',
        version: '0.1.0',
        routes: ['/api/knowledge/import', '/api/knowledge/query'],
        tools: ['file', 'search'],
        permissions: ['safe'],
        entrypoint: 'Backend/core/knowledgeBase.js',
        enabled: true,
        diagnostics: 'Indexes local notes/docs for source-aware answers.'
    }
];

function ensurePluginDir() {
    fs.mkdirSync(PLUGIN_DIR, { recursive: true });
}

function readState() {
    try {
        if (!fs.existsSync(PLUGIN_STATE_PATH)) {
            return {};
        }
        return JSON.parse(fs.readFileSync(PLUGIN_STATE_PATH, 'utf8'));
    } catch (error) {
        return {};
    }
}

function writeState(state) {
    ensurePluginDir();
    fs.writeFileSync(PLUGIN_STATE_PATH, JSON.stringify(state, null, 2));
}

function mergePluginState(plugin, state) {
    const saved = state[plugin.id] || {};
    return {
        ...plugin,
        enabled: typeof saved.enabled === 'boolean' ? saved.enabled : plugin.enabled
    };
}

function normalizeManifest(rawPlugin = {}, source = 'manifest', pluginRoot = PLUGIN_DIR) {
    const id = String(rawPlugin.id || '').trim();
    if (!id) {
        return null;
    }

    const routes = Array.isArray(rawPlugin.routes) ? rawPlugin.routes.filter(Boolean) : [];
    const tools = Array.isArray(rawPlugin.tools) ? rawPlugin.tools.filter(Boolean) : [];
    const permissions = Array.isArray(rawPlugin.permissions) && rawPlugin.permissions.length > 0
        ? rawPlugin.permissions.filter(Boolean)
        : ['safe'];

    return {
        id,
        name: rawPlugin.name || id,
        version: rawPlugin.version || '0.0.0',
        routes,
        tools,
        permissions,
        entrypoint: rawPlugin.entrypoint || '',
        enabled: rawPlugin.enabled !== false,
        diagnostics: rawPlugin.diagnostics || `Loaded from ${source}.`,
        source,
        pluginRoot
    };
}

function readExternalPlugins() {
    if (!fs.existsSync(PLUGIN_DIR)) {
        return [];
    }

    const plugins = [];
    for (const entry of fs.readdirSync(PLUGIN_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
            continue;
        }

        const manifestPath = path.join(PLUGIN_DIR, entry.name, 'plugin.json');
        if (!fs.existsSync(manifestPath)) {
            continue;
        }

        try {
            const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            const normalized = normalizeManifest(parsed, manifestPath, path.dirname(manifestPath));
            if (normalized) {
                plugins.push(normalized);
            }
        } catch (error) {
            plugins.push({
                id: `invalid-${entry.name}`,
                name: `Invalid plugin: ${entry.name}`,
                version: '0.0.0',
                routes: [],
                tools: [],
                permissions: ['blocked'],
                entrypoint: manifestPath,
                enabled: false,
                diagnostics: `Manifest failed to parse: ${error.message}`,
                source: manifestPath,
                invalid: true
            });
        }
    }

    return plugins;
}

class PluginManager {
    getAllPluginDefinitions() {
        const seen = new Set();
        const merged = [];
        for (const plugin of [...BUILTIN_PLUGINS.map(item => normalizeManifest(item, 'builtin', path.join(__dirname, '..', '..'))), ...readExternalPlugins()]) {
            if (!plugin || seen.has(plugin.id)) {
                continue;
            }
            seen.add(plugin.id);
            merged.push(plugin);
        }
        return merged;
    }

    listPlugins() {
        const state = readState();
        return this.getAllPluginDefinitions().map(plugin => mergePluginState(plugin, state));
    }

    getPlugin(id) {
        return this.listPlugins().find(plugin => plugin.id === id) || null;
    }

    setEnabled(id, enabled) {
        const plugin = this.getAllPluginDefinitions().find(item => item.id === id);
        if (!plugin) {
            return {
                success: false,
                error: `Unknown plugin: ${id}`
            };
        }

        const diagnostics = this.validatePlugin(plugin);
        if (enabled && !diagnostics.valid) {
            return {
                success: false,
                error: `Plugin "${plugin.name}" is not production-ready: ${diagnostics.issues.join('; ')}`,
                diagnostics
            };
        }

        const state = readState();
        state[id] = {
            ...(state[id] || {}),
            enabled: Boolean(enabled),
            updatedAt: new Date().toISOString()
        };
        writeState(state);

        return {
            success: true,
            plugin: this.getPlugin(id)
        };
    }

    isPermissionAllowed(pluginPermissions = [], requiredPermission = 'safe') {
        if (pluginPermissions.includes('blocked')) {
            return false;
        }

        const requiredWeight = PERMISSION_WEIGHT[requiredPermission] || PERMISSION_WEIGHT.safe;
        return pluginPermissions.some(permission => {
            const weight = PERMISSION_WEIGHT[permission] || 0;
            return weight >= requiredWeight && weight < PERMISSION_WEIGHT.blocked;
        });
    }

    authorizeRoute(route, requiredPermission = 'safe') {
        const plugin = this.listPlugins().find(item => (item.routes || []).includes(route));
        if (!plugin) {
            return {
                allowed: true,
                plugin: null,
                reason: 'No plugin controls this route.'
            };
        }

        const diagnostics = this.validatePlugin(plugin);
        if (!plugin.enabled) {
            return {
                allowed: false,
                plugin,
                reason: `${plugin.name} plugin is disabled. Enable it in the V2 Control Center.`
            };
        }

        if (!diagnostics.valid) {
            return {
                allowed: false,
                plugin,
                reason: `${plugin.name} plugin is not production-ready: ${diagnostics.issues.join('; ')}.`
            };
        }

        if (!this.isPermissionAllowed(plugin.permissions, requiredPermission)) {
            return {
                allowed: false,
                plugin,
                reason: `${plugin.name} does not have ${requiredPermission} permission.`
            };
        }

        return {
            allowed: true,
            plugin,
            reason: 'Plugin route authorized.'
        };
    }

    getDiagnostics() {
        const registeredTools = toolRegistry.getAllTools();
        return this.listPlugins().map(plugin => ({
            id: plugin.id,
            name: plugin.name,
            enabled: plugin.enabled,
            version: plugin.version,
            valid: this.validatePlugin(plugin, registeredTools).valid,
            issues: this.validatePlugin(plugin, registeredTools).issues,
            missingTools: plugin.tools.filter(tool => !registeredTools[tool]),
            routes: plugin.routes,
            permissions: plugin.permissions,
            entrypoint: plugin.entrypoint,
            source: plugin.source
        }));
    }

    validatePlugin(plugin, registeredTools = toolRegistry.getAllTools()) {
        const issues = [];
        if (!plugin.id) {
            issues.push('Missing id');
        }
        if (!plugin.name) {
            issues.push('Missing name');
        }
        if (!Array.isArray(plugin.routes) || plugin.routes.length === 0) {
            issues.push('No routes declared');
        }
        if (!Array.isArray(plugin.permissions) || plugin.permissions.some(permission => !VALID_PERMISSION_LEVELS.has(permission))) {
            issues.push('Invalid permissions');
        }
        if (plugin.entrypoint) {
            const resolved = path.isAbsolute(plugin.entrypoint)
                ? plugin.entrypoint
                : path.resolve(plugin.pluginRoot || PLUGIN_DIR, plugin.entrypoint);
            if (!fs.existsSync(resolved)) {
                issues.push(`Entrypoint not found: ${plugin.entrypoint}`);
            }
        }
        const missingTools = (plugin.tools || []).filter(tool => !registeredTools[tool]);
        if (missingTools.length > 0) {
            issues.push(`Missing tools: ${missingTools.join(', ')}`);
        }
        if (plugin.invalid) {
            issues.push(plugin.diagnostics || 'Invalid manifest');
        }

        return {
            valid: issues.length === 0,
            issues
        };
    }
}

module.exports = new PluginManager();
module.exports.BUILTIN_PLUGINS = BUILTIN_PLUGINS;
