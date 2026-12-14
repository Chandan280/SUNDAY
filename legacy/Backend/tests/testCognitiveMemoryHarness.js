const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const memoryDb = require('../memory/db');
const { SundayCognitiveMemoryHarness } = require('../core/sundayCognitiveMemoryHarness');

const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');

function runSql(sql, params = []) {
    const db = new sqlite3.Database(dbPath);
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            db.close(() => {});
            if (err) {
                reject(err);
                return;
            }
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

async function cleanup(marker) {
    await runSql('DELETE FROM memory_tags WHERE tag = ?', [marker]);
    await runSql('DELETE FROM memory_entries WHERE content LIKE ?', [`%${marker}%`]);
    await runSql('DELETE FROM conversations WHERE content LIKE ?', [`%${marker}%`]);
    await runSql('DELETE FROM user_preferences WHERE pref_key LIKE ?', [`${marker}%`]);
    await runSql('DELETE FROM routines WHERE name LIKE ?', [`${marker}%`]);
    await runSql('DELETE FROM project_context WHERE project_key LIKE ?', [`${marker}%`]);
    await runSql('DELETE FROM task_runs WHERE task_id LIKE ?', [`${marker}%`]);
}

async function testStaleRowsAreFilteredFromSearch() {
    const marker = `cmh_filter_${Date.now()}`;
    await cleanup(marker);
    const stale = await memoryDb.addMemoryEntry(`${marker} stale preference: user likes verbose diagnostics`, 'preference', 75, [marker]);
    const current = await memoryDb.addMemoryEntry(`${marker} current preference: user likes concise diagnostics`, 'preference', 90, [marker]);
    await memoryDb.markMemoryStale(stale.id, true, current.id);

    const results = await memoryDb.searchMemory(`${marker} verbose diagnostics`, 10);
    assert.ok(results.length > 0, 'Search should still return active related memory');
    assert.ok(results.every((row) => !row.stale), 'Search must not return stale rows');
    assert.ok(!results.some((row) => /stale preference/i.test(row.content)), 'Search must filter stale contradictory content');
    await cleanup(marker);
}

async function testHarnessProducesReportsAndChatSummary() {
    const harness = new SundayCognitiveMemoryHarness({
        namespace: `cmh_test_${Date.now()}`
    });
    const report = await harness.run({ repair: false });
    assert.strictEqual(report.name, 'SUNDAY Cognitive Memory Harness');
    assert.ok(report.overallHealthScore >= 0 && report.overallHealthScore <= 100, 'Health score should be bounded');
    assert.ok(report.metrics.memoryRetrievalAccuracy >= 0, 'Report should include retrieval accuracy');
    assert.ok(report.paths.jsonPath.endsWith('cognitive-memory-report.json'), 'JSON report path should be recorded');
    assert.ok(report.paths.markdownPath.endsWith('cognitive-memory-report.md'), 'Markdown report path should be recorded');
    assert.ok(report.paths.tracePath.endsWith('.trace.jsonl'), 'Trace report path should be recorded');
    assert.ok(report.chatSummary.includes('Overall memory health'), 'Chat summary should be human-readable');
    assert.ok(report.safety.rollbackAvailable, 'Rollback should be available');
}

(async () => {
    memoryDb.initDB();
    await testStaleRowsAreFilteredFromSearch();
    await testHarnessProducesReportsAndChatSummary();
    console.log('SUNDAY Cognitive Memory Harness tests passed.');
})().catch((error) => {
    console.error('SUNDAY Cognitive Memory Harness tests failed:', error);
    process.exit(1);
});
