const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

process.env.SUNDAY_KNOWLEDGE_DIR = path.join(os.tmpdir(), `sunday-v2-knowledge-${Date.now()}`);
process.env.SUNDAY_PLUGIN_DIR = path.join(os.tmpdir(), `sunday-v2-plugins-${Date.now()}`);

const reliabilityOS = require('../core/reliabilityOS');
const pluginManager = require('../core/pluginManager');
const knowledgeBase = require('../core/knowledgeBase');
const v2Diagnostics = require('../core/v2Diagnostics');
const browserFlow = require('../core/browserFlow');
const browserTool = require('../tools/browserTool');
const mathTool = require('../tools/mathTool');
const modelPreloader = require('../core/modelPreloader');
const toolRegistry = require('../tools/toolRegistry');
const memoryDb = require('../memory/db');

memoryDb.initDB();

function cleanupMemoryMarker(marker) {
    return new Promise((resolve, reject) => {
        const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
        const db = new sqlite3.Database(dbPath);
        db.serialize(() => {
            db.run('DELETE FROM memory_entries WHERE content LIKE ? OR content LIKE ?', [`%${marker}%`, '%v2 test%']);
            db.run('DELETE FROM user_preferences WHERE pref_key LIKE ?', ['v2_test_%']);
        });
        db.close((error) => error ? reject(error) : resolve());
    });
}

function cleanupTaskMarker(marker) {
    return new Promise((resolve, reject) => {
        const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
        const db = new sqlite3.Database(dbPath);
        db.serialize(() => {
            db.run('DELETE FROM task_runs WHERE task_id LIKE ?', [`%${marker}%`]);
        });
        db.close((error) => error ? reject(error) : resolve());
    });
}

async function testReliabilityOS() {
    const transition = reliabilityOS.transition('listening', { requestId: 'v2_test_request' });
    assert.strictEqual(transition.state, 'listening');

    const flight = reliabilityOS.recordVoiceEvent({
        transcript: 'Sunday tell me about India in brief',
        route: 'nova',
        model: 'gemma3:4b',
        firstAudioMs: 900,
        speechDurationMs: 4200
    });
    assert.strictEqual(flight.cutoff, false);
    assert.strictEqual(flight.eventType, 'voice_event');

    const latency = reliabilityOS.evaluateLatency('thinking', 3000);
    assert.strictEqual(latency.exceeded, true);
}

function testPluginManager() {
    const plugins = pluginManager.listPlugins();
    assert.ok(plugins.some(plugin => plugin.id === 'knowledge-base'));
    assert.ok(pluginManager.getDiagnostics().every(plugin => Array.isArray(plugin.missingTools)));

    const toggle = pluginManager.setEnabled('knowledge-base', false);
    assert.strictEqual(toggle.success, true);
    assert.strictEqual(toggle.plugin.enabled, false);
}

async function testKnowledgeBase() {
    const sourcePath = path.join(os.tmpdir(), `sunday-v2-note-${Date.now()}.txt`);
    fs.writeFileSync(sourcePath, 'Lavanya created Sunday. Sunday V2 focuses on reliable voice and memory.');
    const folderPath = path.join(os.tmpdir(), `sunday-v2-folder-${Date.now()}`);
    fs.mkdirSync(folderPath, { recursive: true });
    fs.writeFileSync(path.join(folderPath, 'local-note.md'), 'The Sunday knowledge folder supports source-aware local answers.');

    try {
        const imported = await knowledgeBase.importDocument({ filePath: sourcePath, title: 'Sunday V2 Note' });
        assert.strictEqual(imported.success, true);
        assert.ok(imported.document.charCount > 0);

        const queried = knowledgeBase.query({ query: 'Who created Sunday?', limit: 2 });
        assert.strictEqual(queried.success, true);
        assert.ok(queried.sources.length >= 1);
        assert.strictEqual(queried.sources[0].title, 'Sunday V2 Note');
        assert.ok(queried.sources[0].excerpt.includes('Lavanya'));

        const folderImport = await knowledgeBase.importFolder({ folderPath, limit: 5 });
        assert.strictEqual(folderImport.success, true);
        assert.strictEqual(folderImport.count, 1);
    } finally {
        await cleanupMemoryMarker('Knowledge source imported: Sunday V2 Note');
        await cleanupMemoryMarker('Knowledge source imported: local-note.md');
    }
}

async function testV2DiagnosticsShape() {
    const diagnostics = await v2Diagnostics.build({
        voiceTool: {
            checkDependencies: async () => ({ preferred: { ready: true } })
        },
        setupValidator: {
            run: async () => ({ ready: true, blockers: [] })
        },
        unifiedAI: {
            getProviderStatus: async () => ({ gemini: { enabled: false } })
        },
        modelPreloader,
        modelProfileManager: {
            getActiveProfile: async () => ({ machine: { tier: 'test' } })
        },
        settingsManager: {
            getSettings: () => ({ voice: { profile: 'jarvis' } })
        },
        toolRegistry
    });

    assert.strictEqual(diagnostics.success, true);
    assert.strictEqual(diagnostics.version, 'v2');
    assert.strictEqual(diagnostics.localAiPolicy.geminiAllowedForCore, false);
    assert.ok(diagnostics.reliability.active);
    assert.ok(Array.isArray(diagnostics.plugins));
}

async function testMemoryProfileAndHygiene() {
    const marker = `v2_test_memory_${Date.now()}`;
    try {
        await memoryDb.setUserPreference('v2_test_name', 'Lavanya Test', 'test');
        const first = await memoryDb.addMemoryEntry(`${marker}: JavaScript is the preferred coding language.`, 'preference', 91, ['test']);
        const second = await memoryDb.addMemoryEntry(`${marker}: JavaScript is the preferred coding language.`, 'preference', 80, ['test']);
        assert.strictEqual(second.deduped, true);

        await memoryDb.pinMemoryEntry(first.id, true);
        const profile = await memoryDb.getPersonalizationProfile();
        assert.ok(profile.memories.some((entry) => entry.content.includes(marker)));

        const hygiene = await memoryDb.runMemoryHygiene();
        assert.strictEqual(hygiene.success, true);
    } finally {
        await cleanupMemoryMarker(marker);
    }
}

async function testBrowserFlow() {
    const originalNavigateTo = browserTool.navigateTo;
    const originalGetText = browserTool.getText;
    const originalGetPageSummary = browserTool.getPageSummary;

    try {
        browserTool.navigateTo = async (url) => ({ success: true, url, pageId: 'page_test' });
        browserTool.getText = async (pageId, selector) => ({
            success: true,
            pageId,
            selector,
            text: 'Sunday browser flow text'
        });
        browserTool.getPageSummary = async (pageId) => ({
            success: true,
            pageId,
            title: 'Example',
            text: 'Sunday browser page summary'
        });

        const result = await browserFlow.run({
            steps: [
                { action: 'navigate', url: 'https://example.com' },
                { action: 'read', selector: 'body' },
                { action: 'summary' }
            ]
        });

        assert.strictEqual(result.success, true);
        assert.strictEqual(result.pageId, 'page_test');
        assert.strictEqual(result.results[1].result.text, 'Sunday browser flow text');
        assert.ok(result.summary.includes('Read Example'));
    } finally {
        browserTool.navigateTo = originalNavigateTo;
        browserTool.getText = originalGetText;
        browserTool.getPageSummary = originalGetPageSummary;
    }
}

function testMathFastHelpers() {
    const converted = mathTool.convertUnits(1, 'km', 'm');
    assert.strictEqual(converted.success, true);
    assert.strictEqual(converted.result, 1000);

    const percent = mathTool.percentage({ percent: 20, value: 150 });
    assert.strictEqual(percent.success, true);
    assert.strictEqual(percent.result, 30);
}

async function testTaskRecoveryPersistence() {
    const marker = `v2_test_task_${Date.now()}`;
    const taskId = marker;
    try {
        await memoryDb.upsertTaskRun({
            taskId,
            agent: 'milo',
            description: 'V2 test recoverable task',
            status: 'queued',
            steps: [{ title: 'Start', status: 'done' }]
        });
        const task = await memoryDb.getTaskRun(taskId);
        assert.strictEqual(task.taskId, taskId);
        assert.strictEqual(task.status, 'queued');

        await memoryDb.updateTaskRun(taskId, { status: 'in_progress' });
        const activeTasks = await memoryDb.getActiveTaskRuns(20);
        assert.ok(activeTasks.some((entry) => entry.taskId === taskId));

        await memoryDb.updateTaskRun(taskId, {
            status: 'cancelled',
            completedAt: new Date().toISOString()
        });
    } finally {
        await cleanupTaskMarker(marker);
    }
}

async function run() {
    await testReliabilityOS();
    testPluginManager();
    await testKnowledgeBase();
    await testMemoryProfileAndHygiene();
    await testV2DiagnosticsShape();
    await testBrowserFlow();
    testMathFastHelpers();
    await testTaskRecoveryPersistence();
    console.log('V2 foundation tests passed.');
}

run().catch((error) => {
    console.error('V2 foundation tests failed:', error);
    process.exit(1);
});
