const assert = require('assert');

const jarvisOrchestrator = require('../core/jarvisResponseOrchestrator');
const memoryContextService = require('../core/memoryContextService');
const modelProfileManager = require('../core/modelProfileManager');
const memoryDb = require('../memory/db');
const router = require('../core/router');
const noraAgent = require('../agents/nora');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

function cleanupMarker(marker) {
    return new Promise((resolve, reject) => {
        const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
        const db = new sqlite3.Database(dbPath);
        db.serialize(() => {
            db.run('DELETE FROM user_preferences WHERE pref_key = ?', [marker]);
            db.run('DELETE FROM memory_entries WHERE content LIKE ?', [`%${marker}%`]);
        });
        db.close((error) => error ? reject(error) : resolve());
    });
}

async function testLaneClassification() {
    assert.strictEqual(
        jarvisOrchestrator.classifyLane('give me the best free possible option'),
        'instant_lane',
        'Simple recommendation prompts should use the instant lane'
    );
    assert.strictEqual(
        jarvisOrchestrator.classifyLane('write code for a full React app'),
        'deep_lane',
        'Coding/build requests should use the deep lane'
    );
    assert.strictEqual(
        jarvisOrchestrator.classifyLane('what is photosynthesis'),
        'instant_lane',
        'Short evergreen factual prompts should use the instant lane'
    );
}

async function testRememberRoutesToMemory() {
    assert.strictEqual(
        router.detectIntent('remember that my favorite coding language is JavaScript'),
        'memory',
        'Remember requests with coding words should still route to memory'
    );
}

async function testFastModelSelectionUsesMeasuredLatency() {
    const selection = await modelProfileManager.getSelectionForRequest({
        intent: 'chat',
        responseMode: 'fast'
    });

    assert.strictEqual(
        selection.preferredModel,
        'gemma3:4b',
        'Fast lane should prefer the measured fastest local model on the current profile'
    );
    assert.ok(selection.profileSource, 'Fast lane selection should report its profile source');
}

async function testMemoryPromotionAndSnapshot() {
    const marker = `jarvis_core_test_${Date.now()}`;
    try {
        await memoryContextService.promoteInteraction(`my ${marker} is instant memory`, 'I will remember that.');
        const memory = await memoryDb.getMemory();
        const preference = memory.preferences[marker];

        assert.ok(preference, 'Automatic memory promotion should save user preference-style facts');
        assert.strictEqual(preference.value, 'instant memory');

        memoryContextService.invalidateIdentityCache();
        const snapshot = await memoryContextService.getIdentitySnapshot({ timeoutMs: 1000 });
        assert.ok(snapshot.includes(marker), 'Identity snapshot should include promoted memory');
    } finally {
        await cleanupMarker(marker);
        memoryContextService.invalidateIdentityCache();
    }
}

async function testNoraNormalizesFavoriteMemory() {
    const marker = `jarvis_core_fav_${Date.now()}`;
    try {
        const result = await noraAgent.process(`remember that my fa ${marker} is JavaScript`);
        assert.strictEqual(result.success, true);

        const memory = await memoryDb.getMemory();
        const key = `favorite_${marker}`;
        assert.ok(memory.preferences[key], 'Nora should store fa/fav memory as a clean favorite preference');
        assert.strictEqual(memory.preferences[key].value, 'JavaScript');
    } finally {
        await cleanupMarker(marker);
        await cleanupMarker(`favorite_${marker}`);
        memoryContextService.invalidateIdentityCache();
    }
}

async function testNoraSummarizesIdentitySmartly() {
    const name = `Lavanya Test ${Date.now()}`;
    const originalMemory = await memoryDb.getMemory();
    const originalName = originalMemory.preferences?.name || null;
    const originalCreator = originalMemory.preferences?.creator || null;
    const restorePreference = async (key, preference) => {
        if (preference && preference.value) {
            await memoryDb.setUserPreference(key, preference.value, preference.source || 'test_restore');
            return;
        }

        await new Promise((resolve, reject) => {
            const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
            const db = new sqlite3.Database(dbPath);
            db.run('DELETE FROM user_preferences WHERE pref_key = ?', [key]);
            db.close((error) => error ? reject(error) : resolve());
        });
    };

    try {
        const rememberResult = await noraAgent.process(`remember that my name is ${name} and I created you`);
        assert.strictEqual(rememberResult.success, true);

        const summaryResult = await noraAgent.process('what do you know about me');
        assert.strictEqual(summaryResult.success, true);
        assert.ok(summaryResult.response.includes(`Your name is ${name}`), 'Nora should summarize the user name naturally');
        assert.ok(/You created me, SUNDAY/.test(summaryResult.response), 'Nora should summarize creator identity naturally');
        assert.ok(!summaryResult.response.includes('Details I'), 'Nora should not dump raw memory sections when profile facts are available');
    } finally {
        await cleanupMarker(name);
        await new Promise((resolve, reject) => {
            const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
            const db = new sqlite3.Database(dbPath);
            db.serialize(() => {
                db.run('DELETE FROM memory_entries WHERE content LIKE ?', [`%${name}%`]);
            });
            db.close((error) => error ? reject(error) : resolve());
        });
        await restorePreference('name', originalName);
        await restorePreference('creator', originalCreator);
        memoryContextService.invalidateIdentityCache();
    }
}

async function testPrepareRequestAddsMemoryPolicy() {
    const prepared = await jarvisOrchestrator.prepareRequest({
        input: 'what is the best free note app',
        context: {}
    });

    assert.strictEqual(prepared.lane, 'instant_lane');
    assert.strictEqual(prepared.context.responseMode, 'fast');
    assert.strictEqual(prepared.context.memoryPolicy, 'identity_snapshot');
    assert.ok(prepared.context.jarvisLatencyTargets.instant_complete <= 2000);
}

async function run() {
    await testLaneClassification();
    await testRememberRoutesToMemory();
    await testFastModelSelectionUsesMeasuredLatency();
    await testMemoryPromotionAndSnapshot();
    await testNoraNormalizesFavoriteMemory();
    await testNoraSummarizesIdentitySmartly();
    await testPrepareRequestAddsMemoryPolicy();
    console.log('Jarvis core tests passed.');
}

run().catch((error) => {
    console.error('Jarvis core tests failed:', error);
    process.exit(1);
});
