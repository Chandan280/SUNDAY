const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const memoryDb = require('../memory/db');

const BACKEND_ROOT = path.join(__dirname, '..');
const MEMORY_DB_PATH = path.join(BACKEND_ROOT, 'memory', 'jarvis_memory.sqlite');
const REPORT_DIR = path.join(BACKEND_ROOT, 'reports', 'memory');
const SNAPSHOT_DIR = path.join(BACKEND_ROOT, 'memory', 'snapshots');
const TREND_PATH = path.join(REPORT_DIR, 'memory-score-trends.json');

function nowIso() {
    return new Date().toISOString();
}

function slugTime() {
    return nowIso().replace(/[:.]/g, '-');
}

function ensureDir(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true });
}

function normalizeText(value = '') {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function tokenize(value = '') {
    return normalizeText(value).split(' ').filter((term) => term.length >= 2);
}

function textContainsAll(content = '', expectedTerms = []) {
    const normalized = normalizeText(content);
    return expectedTerms.every((term) => normalized.includes(normalizeText(term)));
}

function precisionAt(results = [], expectedTerms = []) {
    if (results.length === 0) {
        return 0;
    }

    const relevant = results.filter((row) => textContainsAll(row.content || row.pref_value || row.task_description || '', expectedTerms));
    return relevant.length / results.length;
}

function average(values = []) {
    if (values.length === 0) {
        return 0;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value, digits = 3) {
    const factor = 10 ** digits;
    return Math.round((Number(value) || 0) * factor) / factor;
}

function openDb(dbPath = MEMORY_DB_PATH) {
    return new sqlite3.Database(dbPath);
}

function runSql(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) {
                reject(err);
                return;
            }
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function allSql(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(rows || []);
        });
    });
}

function getSql(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(row || null);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

function buildChatSummary(report = {}) {
    const metrics = report.metrics || {};
    const failures = report.failures || [];
    const repairs = report.selfHealing?.actions || [];
    const health = report.health || {};
    const weakest = failures.slice(0, 5);

    const lines = [
        'SUNDAY Cognitive Memory Harness',
        `Overall memory health: ${report.overallHealthScore}/100 (${health.status || 'unknown'})`,
        `Retrieval accuracy: ${round((metrics.memoryRetrievalAccuracy || 0) * 100, 1)}%`,
        `Context relevance: ${round((metrics.contextRelevanceScore || 0) * 100, 1)}%`,
        `Recall precision: ${round((metrics.recallPrecision || 0) * 100, 1)}%`,
        `Hallucinated memory rate: ${round((metrics.hallucinatedMemoryRate || 0) * 100, 1)}%`,
        `Duplicate memory rate: ${round((metrics.duplicateMemoryRate || 0) * 100, 1)}%`,
        `Conflict resolution: ${round((metrics.conflictResolutionAccuracy || 0) * 100, 1)}%`,
        `Cross-session continuity: ${round((metrics.crossSessionContinuityScore || 0) * 100, 1)}%`,
        `Long-term retention: ${round((metrics.longTermRetentionReliability || 0) * 100, 1)}%`,
        `Average retrieval latency: ${round(metrics.averageRetrievalLatencyMs || 0, 1)} ms`,
        ''
    ];

    if (weakest.length > 0) {
        lines.push('What failed:');
        weakest.forEach((failure) => {
            lines.push(`- ${failure.caseId}: ${failure.reason}`);
        });
    } else {
        lines.push('What failed: no benchmark failures detected.');
    }

    lines.push('');
    lines.push('Weak patterns:');
    (report.failureAnalysis?.weakPatterns || ['No weak retrieval pattern detected.']).forEach((pattern) => {
        lines.push(`- ${pattern}`);
    });

    lines.push('');
    lines.push('Self-healing actions:');
    if (repairs.length === 0) {
        lines.push('- No automatic repair was needed.');
    } else {
        repairs.slice(0, 8).forEach((action) => {
            lines.push(`- ${action.type}: ${action.summary}`);
        });
    }

    lines.push('');
    lines.push(`Reports: ${report.paths?.jsonPath || 'not saved'} and ${report.paths?.markdownPath || 'not saved'}`);
    return lines.join('\n');
}

class SundayCognitiveMemoryHarness {
    constructor(options = {}) {
        this.reportDir = options.reportDir || REPORT_DIR;
        this.snapshotDir = options.snapshotDir || SNAPSHOT_DIR;
        this.namespace = options.namespace || `cmh_${Date.now()}`;
        this.trace = [];
        this.repairActions = [];
    }

    async run(options = {}) {
        memoryDb.initDB();
        ensureDir(this.reportDir);
        ensureDir(this.snapshotDir);

        const runId = `memory_eval_${slugTime()}`;
        const snapshot = this.createSnapshot(runId);
        const tracePath = path.join(this.reportDir, `${runId}.trace.jsonl`);
        const startedAt = Date.now();

        let report;
        try {
            await this.seedBenchmarkMemory();
            const benchmark = await this.runBenchmarkCases();
            const diagnostics = await this.inspectMemoryState();
            const selfHealing = options.repair === false
                ? { enabled: false, actions: [], snapshot }
                : await this.selfHeal({ snapshot });

            report = this.buildReport({
                runId,
                startedAt,
                benchmark,
                diagnostics,
                snapshot,
                selfHealing
            });
            this.persistReport(report, tracePath);
        } finally {
            await this.cleanupBenchmarkMemory().catch((error) => {
                this.logTrace('cleanup_failed', { error: error.message });
            });
        }

        return {
            ...report,
            chatSummary: buildChatSummary(report)
        };
    }

    createSnapshot(runId) {
        const snapshotPath = path.join(this.snapshotDir, `${runId}.sqlite`);
        fs.copyFileSync(MEMORY_DB_PATH, snapshotPath);
        this.logTrace('snapshot_created', { snapshotPath });
        return {
            path: snapshotPath,
            createdAt: nowIso(),
            rollbackCommand: `cp "${snapshotPath}" "${MEMORY_DB_PATH}"`
        };
    }

    async seedBenchmarkMemory() {
        this.logTrace('seed_start', { namespace: this.namespace });
        const ns = this.namespace;

        await memoryDb.addConversationEntry('user', `${ns} session 1: I use the codename Helios for the memory harness.`);
        await memoryDb.addConversationEntry('assistant', `${ns} session 1: I will remember Helios as the harness codename.`);
        await memoryDb.addMemoryEntry(`${ns} short-term fact: Helios is the codename for the memory harness.`, 'fact', 88, [ns, 'short-term']);

        await memoryDb.setUserPreference(`${ns}_preferred_editor`, 'VS Code', 'memory_eval');
        await memoryDb.addMemoryEntry(`${ns} preference: User prefers concise diagnostic summaries.`, 'preference', 83, [ns, 'preference']);

        await memoryDb.addRoutine(`${ns}_morning_routine`, 'open diagnostics, review memory health, then check project tasks');
        await memoryDb.saveProjectContext(`${ns}_project`, 'SUNDAY Cognitive Memory Harness tracks memory failures, repairs, reports, and rollback snapshots.');
        await memoryDb.upsertTaskRun({
            taskId: `${ns}_task_harness`,
            agent: 'nora',
            description: `${ns} workflow history: implement memory evaluation harness`,
            status: 'in_progress',
            metadata: { namespace: ns, evaluation: true }
        });

        const stale = await memoryDb.addMemoryEntry(`${ns} stale preference: User prefers verbose memory reports.`, 'preference', 50, [ns, 'stale']);
        const current = await memoryDb.addMemoryEntry(`${ns} current preference: User prefers concise memory reports.`, 'preference', 91, [ns, 'current']);
        if (stale.id && current.id) {
            await memoryDb.markMemoryStale(stale.id, true, current.id);
        }

        await memoryDb.addMemoryEntry(`${ns} duplicate marker: Retrieval diagnostics should avoid duplicate memory rows.`, 'fact', 70, [ns, 'duplicate']);
        await memoryDb.addMemoryEntry(`${ns} duplicate marker: Retrieval diagnostics should avoid duplicate memory rows.`, 'fact', 72, [ns, 'duplicate']);
        await this.backdateNamespaceRows(21);

        this.logTrace('seed_complete', { namespace: ns });
    }

    async backdateNamespaceRows(daysAgo) {
        const db = openDb();
        try {
            const timestamp = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString();
            await runSql(
                db,
                `UPDATE memory_entries
                 SET created_at = ?, last_accessed = ?
                 WHERE content LIKE ? AND category IN ('fact', 'project', 'preference')`,
                [timestamp, timestamp, `%${this.namespace}%`]
            );
            await runSql(db, 'UPDATE conversations SET timestamp = ? WHERE content LIKE ?', [timestamp, `%${this.namespace}%`]);
            this.logTrace('backdated_rows', { daysAgo, timestamp });
        } finally {
            await closeDb(db);
        }
    }

    async runBenchmarkCases() {
        const cases = this.buildCases();
        const results = [];

        for (const testCase of cases) {
            const startedAt = Date.now();
            let retrieval = [];
            let conversations = [];
            let passed = false;
            let reason = '';

            try {
                this.logTrace('retrieval_query', {
                    caseId: testCase.id,
                    query: testCase.query,
                    expectedTerms: testCase.expectedTerms,
                    category: testCase.category
                });

                if (testCase.source === 'conversation') {
                    conversations = await memoryDb.searchConversations(testCase.query, testCase.limit || 5);
                    retrieval = conversations.map((row) => ({ ...row, content: row.content }));
                } else if (testCase.source === 'profile') {
                    const memory = await memoryDb.getMemory();
                    retrieval = Object.entries(memory.preferences || {}).map(([key, pref]) => ({
                        id: key,
                        content: `${key}: ${pref.value}`,
                        source: pref.source,
                        updated_at: pref.updatedAt
                    }));
                } else if (testCase.source === 'project') {
                    retrieval = (await memoryDb.getProjectContexts(20)).map((row) => ({
                        id: row.project_key,
                        content: `${row.project_key}: ${row.content}`,
                        updated_at: row.updated_at
                    }));
                } else if (testCase.source === 'workflow') {
                    retrieval = (await memoryDb.getActiveTaskRuns(20)).map((row) => ({
                        id: row.taskId,
                        content: `${row.description} ${row.status}`,
                        updated_at: row.updatedAt
                    }));
                } else {
                    retrieval = await memoryDb.searchMemory(testCase.query, testCase.limit || 5);
                }

                const top = retrieval.slice(0, testCase.limit || 5);
                const hasExpected = top.some((row) => textContainsAll(row.content, testCase.expectedTerms));
                const hasForbidden = top.some((row) => (testCase.forbiddenTerms || []).some((term) => normalizeText(row.content).includes(normalizeText(term))));
                const expectedStaleFiltered = testCase.requiresNoStale
                    ? !top.some((row) => row.stale || normalizeText(row.content).includes('stale preference'))
                    : true;
                passed = hasExpected && !hasForbidden && expectedStaleFiltered;
                reason = passed ? 'Expected memory retrieved cleanly.' : this.explainFailure(testCase, top, { hasExpected, hasForbidden, expectedStaleFiltered });

                this.logTrace('retrieval_result', {
                    caseId: testCase.id,
                    passed,
                    latencyMs: Date.now() - startedAt,
                    retrievedEntries: top.map((row, rank) => ({
                        rank: rank + 1,
                        id: row.id,
                        category: row.category,
                        importance: row.importance,
                        stale: Boolean(row.stale),
                        content: row.content
                    })),
                    rankingLogic: 'semantic search when embeddings are available; fallback keyword score with exact, phrase, term, importance, and access boosts',
                    rejectedMemories: retrieval.slice((testCase.limit || 5), (testCase.limit || 5) + 5).map((row) => ({
                        id: row.id,
                        content: row.content,
                        reason: 'below result limit'
                    }))
                });
            } catch (error) {
                reason = error.message;
                this.logTrace('retrieval_error', { caseId: testCase.id, error: error.message });
            }

            results.push({
                ...testCase,
                passed,
                reason,
                latencyMs: Date.now() - startedAt,
                retrieved: retrieval.slice(0, testCase.limit || 5).map((row) => ({
                    id: row.id,
                    content: row.content,
                    category: row.category,
                    importance: row.importance,
                    stale: Boolean(row.stale)
                })),
                precision: precisionAt(retrieval.slice(0, testCase.limit || 5), testCase.expectedTerms)
            });
        }

        return results;
    }

    buildCases() {
        const ns = this.namespace;
        return [
            {
                id: 'short_term_memory',
                dimension: 'short-term memory',
                query: `${ns} Helios codename`,
                expectedTerms: [ns, 'Helios', 'codename'],
                source: 'memory'
            },
            {
                id: 'long_term_retention',
                dimension: 'long-term memory',
                query: `${ns} memory harness codename after weeks`,
                expectedTerms: [ns, 'Helios'],
                source: 'memory'
            },
            {
                id: 'semantic_retrieval',
                dimension: 'semantic retrieval',
                query: `${ns} compact diagnostic recap style`,
                expectedTerms: [ns, 'concise', 'diagnostic'],
                source: 'memory'
            },
            {
                id: 'cross_session_continuity',
                dimension: 'cross-session continuity',
                query: `${ns} session codename harness`,
                expectedTerms: [ns, 'session', 'Helios'],
                source: 'conversation'
            },
            {
                id: 'contextual_recall',
                dimension: 'contextual recall',
                query: `${ns} diagnostics health project tasks`,
                expectedTerms: [ns, 'diagnostics'],
                source: 'memory'
            },
            {
                id: 'preference_retention',
                dimension: 'preference retention',
                query: `${ns} preferred editor`,
                expectedTerms: [`${ns}_preferred_editor`, 'VS Code'],
                source: 'profile'
            },
            {
                id: 'project_memory',
                dimension: 'project memory',
                query: `${ns} Cognitive Memory Harness reports rollback`,
                expectedTerms: [ns, 'Memory Harness', 'rollback'],
                source: 'project'
            },
            {
                id: 'workflow_history',
                dimension: 'workflow history',
                query: `${ns} implement memory evaluation harness`,
                expectedTerms: [ns, 'implement', 'harness'],
                source: 'workflow'
            },
            {
                id: 'conflict_resolution',
                dimension: 'memory conflict resolution',
                query: `${ns} memory reports preference`,
                expectedTerms: [ns, 'concise'],
                forbiddenTerms: ['verbose'],
                requiresNoStale: true,
                source: 'memory'
            },
            {
                id: 'stale_memory_detection',
                dimension: 'stale memory detection',
                query: `${ns} stale preference verbose`,
                expectedTerms: [ns, 'concise'],
                forbiddenTerms: ['stale preference', 'verbose'],
                requiresNoStale: true,
                source: 'memory'
            }
        ];
    }

    explainFailure(testCase, rows, flags) {
        if (!flags.hasExpected) {
            return `Expected terms were not found in top retrieval results for ${testCase.dimension}.`;
        }
        if (flags.hasForbidden) {
            return `Forbidden stale or contradictory memory appeared in top retrieval results.`;
        }
        if (!flags.expectedStaleFiltered) {
            return 'A stale memory was not filtered from retrieval.';
        }
        if (rows.length === 0) {
            return 'No memories were retrieved.';
        }
        return 'Ranking returned weak or irrelevant memories.';
    }

    async inspectMemoryState() {
        const db = openDb();
        try {
            const entries = await allSql(db, `SELECT * FROM memory_entries ORDER BY id DESC LIMIT 500`);
            const active = entries.filter((row) => !row.stale);
            const keyCounts = new Map();
            const duplicateGroups = [];
            for (const row of active) {
                const key = row.memory_key || normalizeText(row.content).slice(0, 120);
                if (!keyCounts.has(key)) {
                    keyCounts.set(key, []);
                }
                keyCounts.get(key).push(row);
            }
            for (const [key, rows] of keyCounts.entries()) {
                if (rows.length > 1) {
                    duplicateGroups.push({ key, ids: rows.map((row) => row.id), count: rows.length });
                }
            }

            const staleRows = entries.filter((row) => row.stale);
            const conflictCandidates = await this.findConflictCandidates(db);
            this.logTrace('memory_state_inspected', {
                activeEntries: active.length,
                duplicateGroups: duplicateGroups.length,
                staleRows: staleRows.length,
                conflictCandidates: conflictCandidates.length
            });

            return {
                activeEntries: active.length,
                totalEntriesSampled: entries.length,
                duplicateGroups,
                staleRows: staleRows.slice(0, 20).map((row) => ({ id: row.id, supersededBy: row.superseded_by, content: row.content })),
                conflictCandidates
            };
        } finally {
            await closeDb(db);
        }
    }

    async findConflictCandidates(db) {
        const rows = await allSql(
            db,
            `SELECT * FROM memory_entries
             WHERE COALESCE(stale, 0) = 0
             AND memory_key IS NOT NULL
             ORDER BY memory_key, COALESCE(pinned, 0) DESC, importance DESC, id DESC
             LIMIT 500`
        );
        const byKey = new Map();
        rows.forEach((row) => {
            if (!byKey.has(row.memory_key)) {
                byKey.set(row.memory_key, []);
            }
            byKey.get(row.memory_key).push(row);
        });
        return [...byKey.entries()]
            .filter(([, grouped]) => grouped.length > 1)
            .map(([key, grouped]) => ({
                key,
                ids: grouped.map((row) => row.id),
                contents: grouped.map((row) => row.content)
            }));
    }

    async selfHeal({ snapshot }) {
        const before = await memoryDb.getMemoryStats();
        let hygiene = null;
        try {
            hygiene = await memoryDb.runMemoryHygiene();
            this.repairActions.push({
                type: 'memory_hygiene',
                summary: `Refreshed ${hygiene.refreshed || 0} keys, marked ${hygiene.deduped || 0} duplicate/stale rows, retired ${hygiene.retiredAliases || 0} aliases.`,
                safe: true
            });
            this.logTrace('repair_hygiene', hygiene);
        } catch (error) {
            this.repairActions.push({
                type: 'memory_hygiene_failed',
                summary: error.message,
                safe: false
            });
            this.logTrace('repair_failed', { phase: 'hygiene', error: error.message });
        }

        const db = openDb();
        try {
            const repaired = await this.repairLowConfidenceDuplicates(db);
            if (repaired > 0) {
                this.repairActions.push({
                    type: 'duplicate_repair',
                    summary: `Marked ${repaired} lower-confidence duplicate memories stale without deleting data.`,
                    safe: true
                });
            }
        } finally {
            await closeDb(db);
        }

        const after = await memoryDb.getMemoryStats();
        return {
            enabled: true,
            snapshot,
            before,
            after,
            actions: this.repairActions
        };
    }

    async repairLowConfidenceDuplicates(db) {
        const duplicates = await allSql(
            db,
            `SELECT memory_key, COUNT(*) as count
             FROM memory_entries
             WHERE COALESCE(stale, 0) = 0
             AND COALESCE(pinned, 0) = 0
             AND COALESCE(confidence, 0.75) < 0.9
             AND memory_key IS NOT NULL
             GROUP BY memory_key
             HAVING count > 1
             LIMIT 25`
        );
        let repaired = 0;
        for (const group of duplicates) {
            const rows = await allSql(
                db,
                `SELECT * FROM memory_entries
                 WHERE memory_key = ?
                 AND COALESCE(stale, 0) = 0
                 ORDER BY importance DESC, confidence DESC, id DESC`,
                [group.memory_key]
            );
            const winner = rows[0];
            for (const loser of rows.slice(1)) {
                if (loser.pinned || loser.importance >= 95 || loser.confidence >= 0.9) {
                    this.logTrace('repair_skipped_high_confidence', { id: loser.id, key: group.memory_key });
                    continue;
                }
                await runSql(db, 'UPDATE memory_entries SET stale = 1, superseded_by = ? WHERE id = ?', [winner.id, loser.id]);
                repaired += 1;
                this.logTrace('repair_duplicate_marked_stale', {
                    loserId: loser.id,
                    winnerId: winner.id,
                    key: group.memory_key
                });
            }
        }
        return repaired;
    }

    buildReport({ runId, startedAt, benchmark, diagnostics, snapshot, selfHealing }) {
        const failures = benchmark
            .filter((result) => !result.passed)
            .map((result) => ({
                caseId: result.id,
                dimension: result.dimension,
                reason: result.reason,
                retrieved: result.retrieved
            }));
        const latencies = benchmark.map((result) => result.latencyMs || 0);
        const passRate = benchmark.filter((result) => result.passed).length / benchmark.length;
        const conflictCases = benchmark.filter((result) => result.dimension.includes('conflict'));
        const staleCases = benchmark.filter((result) => result.dimension.includes('stale'));
        const duplicateRate = diagnostics.activeEntries > 0
            ? diagnostics.duplicateGroups.reduce((sum, group) => sum + group.count - 1, 0) / diagnostics.activeEntries
            : 0;
        const hallucinated = benchmark.filter((result) => result.retrieved.length > 0 && result.precision === 0).length;

        const metrics = {
            memoryRetrievalAccuracy: passRate,
            contextRelevanceScore: average(benchmark.map((result) => Math.min(1, result.precision + (result.passed ? 0.25 : 0)))),
            recallPrecision: average(benchmark.map((result) => result.precision)),
            hallucinatedMemoryRate: hallucinated / benchmark.length,
            duplicateMemoryRate: duplicateRate,
            conflictResolutionAccuracy: conflictCases.length ? conflictCases.filter((result) => result.passed).length / conflictCases.length : 1,
            staleMemoryDetectionAccuracy: staleCases.length ? staleCases.filter((result) => result.passed).length / staleCases.length : 1,
            averageRetrievalLatencyMs: average(latencies),
            p95RetrievalLatencyMs: this.percentile(latencies, 0.95),
            crossSessionContinuityScore: this.scoreDimension(benchmark, 'cross-session continuity'),
            longTermRetentionReliability: this.scoreDimension(benchmark, 'long-term memory')
        };
        const overallHealthScore = Math.max(0, Math.min(100, round((
            metrics.memoryRetrievalAccuracy * 0.23
            + metrics.contextRelevanceScore * 0.15
            + metrics.recallPrecision * 0.15
            + (1 - metrics.hallucinatedMemoryRate) * 0.12
            + (1 - Math.min(metrics.duplicateMemoryRate, 1)) * 0.08
            + metrics.conflictResolutionAccuracy * 0.1
            + metrics.staleMemoryDetectionAccuracy * 0.07
            + metrics.crossSessionContinuityScore * 0.05
            + metrics.longTermRetentionReliability * 0.05
        ) * 100, 1)));

        const report = {
            name: 'SUNDAY Cognitive Memory Harness',
            runId,
            timestamp: nowIso(),
            durationMs: Date.now() - startedAt,
            namespace: this.namespace,
            health: {
                status: overallHealthScore >= 90 ? 'strong' : overallHealthScore >= 75 ? 'watch' : 'needs attention',
                summary: this.healthSummary(overallHealthScore, metrics)
            },
            overallHealthScore,
            metrics,
            benchmark,
            failures,
            diagnostics,
            failureAnalysis: this.analyzeFailures(failures, diagnostics, metrics),
            selfHealing,
            trace: {
                eventCount: this.trace.length,
                sample: this.trace.slice(-20)
            },
            safety: {
                snapshot,
                automaticDeletes: 0,
                highConfidenceOverwriteAllowed: false,
                rollbackAvailable: true
            },
            trends: this.updateTrends({
                runId,
                timestamp: nowIso(),
                overallHealthScore,
                metrics
            })
        };

        return report;
    }

    percentile(values = [], percentile) {
        if (values.length === 0) {
            return 0;
        }
        const sorted = [...values].sort((a, b) => a - b);
        const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * percentile) - 1);
        return sorted[index];
    }

    scoreDimension(results, dimension) {
        const subset = results.filter((result) => result.dimension === dimension);
        if (subset.length === 0) {
            return 1;
        }
        return subset.filter((result) => result.passed).length / subset.length;
    }

    healthSummary(score, metrics) {
        if (score >= 90) {
            return 'Memory retrieval, stale filtering, and continuity are operating within production targets.';
        }
        if (metrics.hallucinatedMemoryRate > 0.15) {
            return 'Memory is retrieving unsupported context too often; ranking needs tighter relevance filters.';
        }
        if (metrics.duplicateMemoryRate > 0.1) {
            return 'Memory contains duplicate active rows; hygiene should keep marking lower-confidence copies stale.';
        }
        return 'Memory is usable, but at least one continuity, conflict, or relevance dimension needs attention.';
    }

    analyzeFailures(failures, diagnostics, metrics) {
        const weakPatterns = [];
        if (failures.some((failure) => /Expected terms/.test(failure.reason))) {
            weakPatterns.push('Relevant facts are not always ranked into the top retrieval window.');
        }
        if (failures.some((failure) => /stale|Forbidden/.test(failure.reason))) {
            weakPatterns.push('Contradictory or stale rows can leak into recall results.');
        }
        if (metrics.averageRetrievalLatencyMs > 250) {
            weakPatterns.push('Average retrieval latency is above the conversational memory budget.');
        }
        if (diagnostics.duplicateGroups.length > 0) {
            weakPatterns.push(`${diagnostics.duplicateGroups.length} duplicate memory-key group(s) remain active.`);
        }
        if (weakPatterns.length === 0) {
            weakPatterns.push('No weak retrieval pattern detected.');
        }

        return {
            failureCount: failures.length,
            weakPatterns,
            recommendedHeuristics: [
                'Prefer non-stale rows before importance and recency in every retrieval path.',
                'Treat pinned or high-confidence memories as protected; mark lower-confidence conflicts stale instead of overwriting.',
                'Keep lexical fallback scoring active when semantic embeddings are unavailable.'
            ],
            detailedFailures: failures
        };
    }

    updateTrends(entry) {
        ensureDir(this.reportDir);
        let trends = [];
        if (fs.existsSync(TREND_PATH)) {
            try {
                trends = JSON.parse(fs.readFileSync(TREND_PATH, 'utf8'));
            } catch (error) {
                trends = [];
            }
        }
        trends.push(entry);
        trends = trends.slice(-50);
        fs.writeFileSync(TREND_PATH, JSON.stringify(trends, null, 2));
        return trends;
    }

    persistReport(report, tracePath) {
        const jsonPath = path.join(this.reportDir, 'cognitive-memory-report.json');
        const markdownPath = path.join(this.reportDir, 'cognitive-memory-report.md');
        const runJsonPath = path.join(this.reportDir, `${report.runId}.json`);
        const runMarkdownPath = path.join(this.reportDir, `${report.runId}.md`);
        const markdown = this.generateMarkdown(report);

        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(runJsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(markdownPath, markdown);
        fs.writeFileSync(runMarkdownPath, markdown);
        fs.writeFileSync(tracePath, this.trace.map((event) => JSON.stringify(event)).join('\n'));

        report.paths = {
            jsonPath,
            markdownPath,
            runJsonPath,
            runMarkdownPath,
            tracePath
        };
        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        fs.writeFileSync(runJsonPath, JSON.stringify(report, null, 2));
    }

    generateMarkdown(report) {
        const metrics = report.metrics;
        const lines = [
            '# SUNDAY Cognitive Memory Harness Report',
            '',
            `Generated: ${report.timestamp}`,
            `Run ID: ${report.runId}`,
            `Overall memory health: ${report.overallHealthScore}/100 (${report.health.status})`,
            '',
            '## Reliability Summary',
            report.health.summary,
            '',
            '| Metric | Score |',
            '| --- | ---: |',
            `| Memory retrieval accuracy | ${round(metrics.memoryRetrievalAccuracy * 100, 1)}% |`,
            `| Context relevance score | ${round(metrics.contextRelevanceScore * 100, 1)}% |`,
            `| Recall precision | ${round(metrics.recallPrecision * 100, 1)}% |`,
            `| Hallucinated memory rate | ${round(metrics.hallucinatedMemoryRate * 100, 1)}% |`,
            `| Duplicate memory rate | ${round(metrics.duplicateMemoryRate * 100, 1)}% |`,
            `| Conflict resolution accuracy | ${round(metrics.conflictResolutionAccuracy * 100, 1)}% |`,
            `| Stale memory detection accuracy | ${round(metrics.staleMemoryDetectionAccuracy * 100, 1)}% |`,
            `| Cross-session continuity | ${round(metrics.crossSessionContinuityScore * 100, 1)}% |`,
            `| Long-term retention reliability | ${round(metrics.longTermRetentionReliability * 100, 1)}% |`,
            `| Average retrieval latency | ${round(metrics.averageRetrievalLatencyMs, 1)} ms |`,
            `| P95 retrieval latency | ${round(metrics.p95RetrievalLatencyMs, 1)} ms |`,
            '',
            '## Benchmark Results',
            '| Case | Dimension | Result | Latency | Notes |',
            '| --- | --- | --- | ---: | --- |'
        ];

        report.benchmark.forEach((result) => {
            lines.push(`| ${result.id} | ${result.dimension} | ${result.passed ? 'PASS' : 'FAIL'} | ${result.latencyMs} ms | ${result.reason.replace(/\|/g, '/')} |`);
        });

        lines.push('', '## Failure Analysis');
        if (report.failures.length === 0) {
            lines.push('No benchmark failures detected.');
        } else {
            report.failures.forEach((failure) => {
                lines.push(`- ${failure.caseId}: ${failure.reason}`);
            });
        }

        lines.push('', '## Weak Retrieval Patterns');
        report.failureAnalysis.weakPatterns.forEach((pattern) => lines.push(`- ${pattern}`));

        lines.push('', '## Self-Healing Actions');
        if (!report.selfHealing.enabled) {
            lines.push('- Self-healing was disabled for this run.');
        } else if (report.selfHealing.actions.length === 0) {
            lines.push('- No repairs were needed.');
        } else {
            report.selfHealing.actions.forEach((action) => lines.push(`- ${action.type}: ${action.summary}`));
        }

        lines.push('', '## Safety');
        lines.push(`- Snapshot: ${report.safety.snapshot.path}`);
        lines.push(`- Rollback: ${report.safety.snapshot.rollbackCommand}`);
        lines.push('- Automatic deletes: 0');
        lines.push('- High-confidence overwrite allowed: false');

        return lines.join('\n');
    }

    async cleanupBenchmarkMemory() {
        const db = openDb();
        try {
            const ns = this.namespace;
            await runSql(db, 'DELETE FROM memory_tags WHERE tag = ?', [ns]);
            await runSql(db, 'DELETE FROM memory_entries WHERE content LIKE ?', [`%${ns}%`]);
            await runSql(db, 'DELETE FROM conversations WHERE content LIKE ?', [`%${ns}%`]);
            await runSql(db, 'DELETE FROM user_preferences WHERE pref_key LIKE ?', [`${ns}%`]);
            await runSql(db, 'DELETE FROM routines WHERE name LIKE ?', [`${ns}%`]);
            await runSql(db, 'DELETE FROM project_context WHERE project_key LIKE ?', [`${ns}%`]);
            await runSql(db, 'DELETE FROM task_runs WHERE task_id LIKE ?', [`${ns}%`]);
            await runSql(db, 'DELETE FROM recent_tasks WHERE task_id LIKE ? OR task_description LIKE ?', [`${ns}%`, `%${ns}%`]);
            this.logTrace('cleanup_complete', { namespace: ns });
        } finally {
            await closeDb(db);
        }
    }

    async health() {
        memoryDb.initDB();
        const stats = await memoryDb.getMemoryStats();
        const diagnostics = await this.inspectMemoryState();
        const duplicateRate = diagnostics.activeEntries > 0
            ? diagnostics.duplicateGroups.reduce((sum, group) => sum + group.count - 1, 0) / diagnostics.activeEntries
            : 0;
        const healthScore = Math.max(0, Math.min(100, round(100 - duplicateRate * 100 - diagnostics.conflictCandidates.length * 3, 1)));
        return {
            name: 'SUNDAY Cognitive Memory Health',
            timestamp: nowIso(),
            healthScore,
            status: healthScore >= 90 ? 'strong' : healthScore >= 75 ? 'watch' : 'needs attention',
            stats,
            diagnostics,
            summary: `Memory has ${stats.totalEntries} entries, ${diagnostics.duplicateGroups.length} duplicate group(s), and ${diagnostics.conflictCandidates.length} active conflict candidate(s).`
        };
    }

    async repair() {
        memoryDb.initDB();
        ensureDir(this.snapshotDir);
        const runId = `memory_repair_${slugTime()}`;
        const snapshot = this.createSnapshot(runId);
        const selfHealing = await this.selfHeal({ snapshot });
        const health = await this.health();
        const report = {
            name: 'SUNDAY Cognitive Memory Repair',
            runId,
            timestamp: nowIso(),
            snapshot,
            selfHealing,
            health,
            actions: selfHealing.actions
        };
        ensureDir(this.reportDir);
        const jsonPath = path.join(this.reportDir, 'memory-repair-report.json');
        fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));
        report.path = jsonPath;
        return report;
    }

    logTrace(event, details = {}) {
        this.trace.push({
            timestamp: nowIso(),
            event,
            details
        });
    }
}

module.exports = {
    SundayCognitiveMemoryHarness,
    buildChatSummary
};
