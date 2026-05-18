const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const ollamaClient = require('../ollamaClient');

const DB_PATH = path.join(__dirname, 'jarvis_memory.sqlite');
const EMBEDDING_MODEL = process.env.SUNDAY_EMBED_MODEL || ollamaClient.DEFAULT_EMBED_MODEL || 'nomic-embed-text';
const EMBEDDING_AVAILABILITY_TTL_MS = 30000;
let embeddingRuntimeAvailable = true;
let lastEmbeddingAvailabilityCheckAt = 0;
let memoryMetadataSchemaReady = null;

const db = new sqlite3.Database(DB_PATH, (err) => {
    if (err) {
        console.error('Could not connect to memory database', err);
    } else {
        console.log('Connected to Jarvis SQLite Memory Core.');
    }
});

function runAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) {
                reject(err);
            } else {
                resolve({
                    lastID: this.lastID,
                    changes: this.changes
                });
            }
        });
    });
}

function getAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) {
                reject(err);
            } else {
                resolve(row || null);
            }
        });
    });
}

function allAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
            } else {
                resolve(rows || []);
            }
        });
    });
}

async function ensureColumn(tableName, columnName, columnDefinition) {
    const columns = await allAsync(`PRAGMA table_info(${tableName})`);
    if (!columns.some(column => column.name === columnName)) {
        await runAsync(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition}`);
    }
}

function ensureMemoryMetadataSchema() {
    if (!memoryMetadataSchemaReady) {
        memoryMetadataSchemaReady = Promise.all([
            ensureColumn('recent_tasks', 'task_id', 'TEXT'),
            ensureColumn('recent_tasks', 'status', 'TEXT DEFAULT "completed"'),
            ensureColumn('recent_tasks', 'category', 'TEXT DEFAULT "general"'),
            ensureColumn('conversations', 'summary', 'INTEGER DEFAULT 0'),
            ensureColumn('memory_entries', 'memory_key', 'TEXT'),
            ensureColumn('memory_entries', 'pinned', 'INTEGER DEFAULT 0'),
            ensureColumn('memory_entries', 'confidence', 'REAL DEFAULT 0.75'),
            ensureColumn('memory_entries', 'stale', 'INTEGER DEFAULT 0'),
            ensureColumn('memory_entries', 'superseded_by', 'INTEGER')
        ]).catch(err => {
            memoryMetadataSchemaReady = null;
            throw err;
        });
    }

    return memoryMetadataSchemaReady;
}

function initDB() {
    db.serialize(() => {
        db.run(`CREATE TABLE IF NOT EXISTS facts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fact_text TEXT UNIQUE
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS routines (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT UNIQUE,
            sequence TEXT
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS app_mappings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            app_name TEXT UNIQUE,
            run_count INTEGER DEFAULT 1,
            last_used DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS recent_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_description TEXT,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS memory_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content TEXT NOT NULL,
            category TEXT DEFAULT 'general',
            importance INTEGER DEFAULT 50,
            access_count INTEGER DEFAULT 0,
            last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            embedding BLOB
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS memory_tags (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            memory_id INTEGER,
            tag TEXT,
            FOREIGN KEY (memory_id) REFERENCES memory_entries(id) ON DELETE CASCADE
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
            embedding BLOB
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS user_preferences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            pref_key TEXT UNIQUE NOT NULL,
            pref_value TEXT NOT NULL,
            source TEXT DEFAULT 'system',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS project_context (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_key TEXT UNIQUE NOT NULL,
            content TEXT NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS task_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id TEXT UNIQUE NOT NULL,
            agent TEXT NOT NULL,
            description TEXT NOT NULL,
            status TEXT DEFAULT 'queued',
            plan_json TEXT,
            steps_json TEXT,
            results_json TEXT,
            metadata_json TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            completed_at DATETIME
        )`);

        db.run(`CREATE TABLE IF NOT EXISTS latency_metrics (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            operation TEXT NOT NULL,
            provider TEXT,
            latency_ms INTEGER NOT NULL,
            success INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`);

        db.run(`CREATE INDEX IF NOT EXISTS idx_memory_category ON memory_entries(category)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_memory_importance ON memory_entries(importance)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_memory_created ON memory_entries(created_at)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_conversations_timestamp ON conversations(timestamp)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_task_runs_status ON task_runs(status)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_task_runs_updated ON task_runs(updated_at)`);
        db.run(`CREATE INDEX IF NOT EXISTS idx_latency_operation ON latency_metrics(operation)`);
    });

    ensureMemoryMetadataSchema().catch(err => {
        console.error('Failed to apply memory schema updates', err);
    });
}

async function getMemory() {
    const [factsRows, routinesRows, appRows, taskRows, preferenceRows, conversationRows, activeTaskRows, projectRows] = await Promise.all([
        allAsync('SELECT fact_text FROM facts'),
        allAsync('SELECT name, sequence FROM routines'),
        allAsync('SELECT app_name, run_count FROM app_mappings ORDER BY run_count DESC LIMIT 5'),
        allAsync('SELECT task_description, task_id, status, category, timestamp FROM recent_tasks ORDER BY id DESC LIMIT 10'),
        allAsync('SELECT pref_key, pref_value, source, updated_at FROM user_preferences ORDER BY updated_at DESC LIMIT 20'),
        allAsync('SELECT role, content, timestamp FROM conversations ORDER BY timestamp DESC LIMIT 10'),
        allAsync(`SELECT task_id, agent, description, status, updated_at
                  FROM task_runs
                  WHERE status IN ('queued', 'in_progress')
                  ORDER BY updated_at DESC
                  LIMIT 10`),
        allAsync('SELECT project_key, content, updated_at FROM project_context ORDER BY updated_at DESC LIMIT 10')
    ]);

    const memory = {
        facts: factsRows.map(row => row.fact_text),
        routines: {},
        favoriteApps: {},
        recentTasks: taskRows.map(row => ({
            description: row.task_description,
            taskId: row.task_id || null,
            status: row.status || 'completed',
            category: row.category || 'general',
            timestamp: row.timestamp
        })),
        preferences: {},
        recentConversations: conversationRows,
        activeTasks: activeTaskRows.map(row => ({
            taskId: row.task_id,
            agent: row.agent,
            description: row.description,
            status: row.status,
            updatedAt: row.updated_at
        })),
        projectContexts: projectRows.map(row => ({
            key: row.project_key,
            content: row.content,
            updatedAt: row.updated_at
        }))
    };

    routinesRows.forEach(row => {
        memory.routines[row.name] = row.sequence;
    });

    appRows.forEach(row => {
        memory.favoriteApps[row.app_name] = row.run_count;
    });

    preferenceRows.forEach(row => {
        memory.preferences[row.pref_key] = {
            value: row.pref_value,
            source: row.source,
            updatedAt: row.updated_at
        };
    });

    return memory;
}

function addFact(text) {
    return runAsync('INSERT OR IGNORE INTO facts (fact_text) VALUES (?)', [text]);
}

function addRoutine(name, sequence) {
    return runAsync('INSERT OR REPLACE INTO routines (name, sequence) VALUES (?, ?)', [name, sequence]);
}

function deleteRoutine(name) {
    return runAsync('DELETE FROM routines WHERE name = ?', [name]);
}

function trackApp(appName) {
    return runAsync(
        `INSERT INTO app_mappings (app_name, run_count) VALUES (?, 1)
         ON CONFLICT(app_name) DO UPDATE SET run_count = run_count + 1, last_used = CURRENT_TIMESTAMP`,
        [appName]
    );
}

async function addRecentTask(description, options = {}) {
    const taskId = options.taskId || null;
    const status = options.status || 'completed';
    const category = options.category || 'general';
    await runAsync(
        'INSERT INTO recent_tasks (task_description, task_id, status, category) VALUES (?, ?, ?, ?)',
        [description, taskId, status, category]
    );
}

function clearRecentTasks() {
    return runAsync('DELETE FROM recent_tasks');
}

async function addMemoryEntry(content, category = 'general', importance = 50, tags = []) {
    await ensureMemoryMetadataSchema();
    const cleanedContent = String(content || '').replace(/\s+/g, ' ').trim();
    if (!cleanedContent || cleanedContent.length < 4) {
        return { id: null, content: cleanedContent, category, importance, skipped: true };
    }

    const memoryKey = buildMemoryKey(cleanedContent, category);
    const existing = await getAsync(
        `SELECT id, content, category, importance FROM memory_entries
         WHERE lower(content) = lower(?) OR (memory_key IS NOT NULL AND memory_key = ? AND COALESCE(stale, 0) = 0)
         ORDER BY COALESCE(pinned, 0) DESC, importance DESC, id DESC
         LIMIT 1`,
        [cleanedContent, memoryKey]
    );
    if (existing) {
        const nextImportance = Math.max(Number(existing.importance) || 0, Number(importance) || 0);
        await runAsync(
            `UPDATE memory_entries
             SET content = ?, category = ?, memory_key = ?, importance = ?, confidence = MAX(COALESCE(confidence, 0.75), ?),
                 stale = 0, access_count = access_count + 1, last_accessed = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [cleanedContent, category, memoryKey, nextImportance, category === 'identity' ? 0.95 : 0.82, existing.id]
        );
        return {
            id: existing.id,
            content: cleanedContent,
            category,
            importance: nextImportance,
            deduped: true
        };
    }

    const result = await runAsync(
        'INSERT INTO memory_entries (content, category, importance, memory_key, confidence, stale, pinned) VALUES (?, ?, ?, ?, ?, 0, ?)',
        [cleanedContent, category, importance, memoryKey, category === 'identity' ? 0.95 : 0.78, importance >= 95 ? 1 : 0]
    );
    const memoryId = result.lastID;

    for (const tag of tags) {
        await runAsync('INSERT INTO memory_tags (memory_id, tag) VALUES (?, ?)', [memoryId, tag]);
    }

    generateSingleEmbedding(cleanedContent)
        .then((embedding) => embedding ? updateMemoryEmbedding(memoryId, embedding) : null)
        .catch(() => null);

    return { id: memoryId, content: cleanedContent, category, importance };
}

function serializeEmbedding(vector) {
    if (!Array.isArray(vector) || vector.length === 0) {
        return null;
    }

    return JSON.stringify(vector);
}

function parseEmbedding(rawValue) {
    if (!rawValue) {
        return null;
    }

    try {
        const text = Buffer.isBuffer(rawValue) ? rawValue.toString('utf8') : String(rawValue);
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed) || parsed.length === 0) {
            return null;
        }

        return parsed.map((value) => Number(value) || 0);
    } catch (error) {
        return null;
    }
}

async function getMemoryEntries(category = null, limit = 50, options = {}) {
    await ensureMemoryMetadataSchema();
    const includeStale = Boolean(options.includeStale);
    if (category) {
        return allAsync(
            `SELECT * FROM memory_entries
             WHERE category = ? ${includeStale ? '' : 'AND COALESCE(stale, 0) = 0'}
             ORDER BY COALESCE(pinned, 0) DESC, importance DESC, last_accessed DESC
             LIMIT ?`,
            [category, limit]
        );
    }

    return allAsync(
        `SELECT * FROM memory_entries
         WHERE ${includeStale ? '1 = 1' : 'COALESCE(stale, 0) = 0'}
         ORDER BY COALESCE(pinned, 0) DESC, importance DESC, last_accessed DESC
         LIMIT ?`,
        [limit]
    );
}

function updateMemoryAccess(memoryId) {
    return runAsync(
        'UPDATE memory_entries SET access_count = access_count + 1, last_accessed = CURRENT_TIMESTAMP WHERE id = ?',
        [memoryId]
    );
}

function normalizeSearchText(text = '') {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanMemoryText(value = '', limit = 240) {
    const cleaned = String(value || '').replace(/\s+/g, ' ').trim();
    return cleaned.length <= limit ? cleaned : `${cleaned.slice(0, limit - 3)}...`;
}

function buildMemoryKey(content = '', category = 'general') {
    const normalizedCategory = normalizeSearchText(category) || 'general';
    const text = normalizeSearchText(content);
    if (!text) {
        return `${normalizedCategory}:empty`;
    }

    if (/\b(user name is|my name is|name)\b/.test(text)) {
        return 'identity:name';
    }

    if (/\b(created sunday|created me|made sunday|built sunday|made me|built me)\b/.test(text)) {
        return 'identity:creator';
    }

    const favoriteMatch = text.match(/\bfavorite\s+([a-z0-9 ]{2,50})\s+(?:is|:)\b/);
    if (favoriteMatch) {
        return `preference:favorite_${normalizeSearchText(favoriteMatch[1]).replace(/\s+/g, '_') || 'thing'}`;
    }

    const keyValueMatch = String(content || '').trim().match(/^([a-z][a-z0-9_ -]{1,50})\s*:\s*(.+)$/i);
    if (keyValueMatch) {
        return `${normalizedCategory}:${normalizeSearchText(keyValueMatch[1]).replace(/\s+/g, '_') || 'detail'}`;
    }

    return `${normalizedCategory}:${text.slice(0, 120)}`;
}

function tokenizeSearchTerms(text = '') {
    return normalizeSearchText(text)
        .split(' ')
        .map(token => token.trim())
        .filter(token => token.length >= 2);
}

function scoreSearchCandidate(text = '', query = '', terms = [], metadata = {}) {
    const normalizedText = normalizeSearchText(text);
    const normalizedQuery = normalizeSearchText(query);

    if (!normalizedText || !normalizedQuery) {
        return 0;
    }

    let score = 0;
    if (normalizedText === normalizedQuery) {
        score += 200;
    } else if (normalizedText.includes(normalizedQuery)) {
        score += 120;
    }

    let matchedTerms = 0;
    for (const term of terms) {
        if (!term) {
            continue;
        }

        if (normalizedText.includes(term)) {
            matchedTerms += 1;
            score += 18;
        }
    }

    if (terms.length > 1 && matchedTerms === terms.length) {
        score += 50;
    }

    if (matchedTerms > 0) {
        score += matchedTerms * 4;
    }

    score += Math.min(Number(metadata.importance) || 0, 100) / 20;
    score += Math.min(Number(metadata.accessCount) || 0, 10);

    return score;
}

function mergeUniqueRows(rows = []) {
    const seen = new Set();
    const merged = [];

    for (const row of rows) {
        if (!row) {
            continue;
        }

        const key = row.id != null
            ? `id:${row.id}`
            : `text:${row.role || row.category || 'row'}:${row.content || ''}`;
        if (seen.has(key)) {
            continue;
        }

        seen.add(key);
        merged.push(row);
    }

    return merged;
}

function uniqueStrings(values = []) {
    return [...new Set(values.filter(Boolean))];
}

async function searchMemoryByKeyword(keyword, limit = 20) {
    const normalizedQuery = normalizeSearchText(keyword);
    const terms = tokenizeSearchTerms(keyword);
    if (!normalizedQuery) {
        return [];
    }

    const candidateLimit = Math.max(limit * 5, 40);
    const likeTerms = uniqueStrings(terms.length > 0 ? terms : [normalizedQuery])
        .slice(0, 6);

    const dynamicMatches = likeTerms.length > 0
        ? await allAsync(
            `SELECT * FROM memory_entries
             WHERE COALESCE(stale, 0) = 0
             AND (${likeTerms.map(() => 'content LIKE ?').join(' OR ')})
             ORDER BY importance DESC, last_accessed DESC
             LIMIT ?`,
            [...likeTerms.map(term => `%${term}%`), candidateLimit]
        )
        : [];
    const fallbackMatches = await allAsync(
        `SELECT * FROM memory_entries
         WHERE COALESCE(stale, 0) = 0
         ORDER BY importance DESC, last_accessed DESC
         LIMIT ?`,
        [candidateLimit]
    );

    return mergeUniqueRows([...dynamicMatches, ...fallbackMatches])
        .map((row) => ({
            ...row,
            _searchScore: scoreSearchCandidate(row.content, normalizedQuery, terms, {
                importance: row.importance,
                accessCount: row.access_count
            })
        }))
        .filter((row) => row._searchScore > 0)
        .sort((a, b) => {
            if (b._searchScore !== a._searchScore) {
                return b._searchScore - a._searchScore;
            }
            if ((b.importance || 0) !== (a.importance || 0)) {
                return (b.importance || 0) - (a.importance || 0);
            }
            return String(b.last_accessed || '').localeCompare(String(a.last_accessed || ''));
        })
        .slice(0, limit)
        .map(({ _searchScore, ...row }) => row);
}

function cosineSimilarity(vectorA, vectorB) {
    if (!Array.isArray(vectorA) || !Array.isArray(vectorB) || vectorA.length === 0 || vectorB.length === 0) {
        return 0;
    }

    const length = Math.min(vectorA.length, vectorB.length);
    let dot = 0;
    let normA = 0;
    let normB = 0;

    for (let index = 0; index < length; index++) {
        const a = Number(vectorA[index]) || 0;
        const b = Number(vectorB[index]) || 0;
        dot += a * b;
        normA += a * a;
        normB += b * b;
    }

    if (normA === 0 || normB === 0) {
        return 0;
    }

    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function isEmbeddingRuntimeAvailable() {
    const now = Date.now();
    if (now - lastEmbeddingAvailabilityCheckAt < EMBEDDING_AVAILABILITY_TTL_MS) {
        return embeddingRuntimeAvailable;
    }

    lastEmbeddingAvailabilityCheckAt = now;
    embeddingRuntimeAvailable = await ollamaClient.checkOllamaRunning();
    return embeddingRuntimeAvailable;
}

async function embedTexts(texts = []) {
    const cleanedTexts = texts
        .map((text) => String(text || '').trim())
        .filter(Boolean);

    if (cleanedTexts.length === 0) {
        return [];
    }

    if (!(await isEmbeddingRuntimeAvailable())) {
        return [];
    }

    try {
        const response = await ollamaClient.generateEmbeddings(EMBEDDING_MODEL, cleanedTexts, {
            keep_alive: '30m'
        });
        embeddingRuntimeAvailable = true;
        return Array.isArray(response.embeddings) ? response.embeddings : [];
    } catch (error) {
        embeddingRuntimeAvailable = false;
        return [];
    }
}

async function generateSingleEmbedding(text = '') {
    const embeddings = await embedTexts([text]);
    return embeddings[0] || null;
}

async function updateMemoryEmbedding(memoryId, embedding) {
    await runAsync(
        'UPDATE memory_entries SET embedding = ? WHERE id = ?',
        [serializeEmbedding(embedding), memoryId]
    );
}

async function ensureMemoryRowEmbedding(row) {
    if (!row) {
        return null;
    }

    const existing = parseEmbedding(row.embedding);
    if (existing && existing.length > 0) {
        return existing;
    }

    if (!row.content) {
        return null;
    }

    const generated = await generateSingleEmbedding(row.content);
    if (!generated) {
        return null;
    }

    await updateMemoryEmbedding(row.id, generated);
    row.embedding = serializeEmbedding(generated);
    return generated;
}

async function searchMemorySemantically(keyword, limit = 20) {
    const normalizedQuery = normalizeSearchText(keyword);
    const terms = tokenizeSearchTerms(keyword);
    if (!normalizedQuery) {
        return [];
    }

    try {
        const queryEmbedding = await generateSingleEmbedding(normalizedQuery);
        if (!queryEmbedding) {
            return [];
        }

        const candidateLimit = Math.max(limit * 6, 40);
        const candidates = mergeUniqueRows([
            ...(await searchMemoryByKeyword(keyword, candidateLimit)),
            ...(await allAsync(
                `SELECT * FROM memory_entries
                 WHERE COALESCE(stale, 0) = 0
                 ORDER BY importance DESC, last_accessed DESC
                 LIMIT ?`,
                [candidateLimit]
            ))
        ]);

        const scored = [];
        for (const row of candidates) {
            const embedding = await ensureMemoryRowEmbedding(row);
            if (!embedding) {
                continue;
            }

            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            const lexicalBoost = scoreSearchCandidate(row.content, normalizedQuery, terms, {
                importance: row.importance,
                accessCount: row.access_count
            }) / 500;

            scored.push({
                ...row,
                _semanticScore: semanticScore + lexicalBoost
            });
        }

        return scored
            .filter((row) => row._semanticScore > 0.15)
            .sort((a, b) => {
                if (b._semanticScore !== a._semanticScore) {
                    return b._semanticScore - a._semanticScore;
                }
                if ((b.importance || 0) !== (a.importance || 0)) {
                    return (b.importance || 0) - (a.importance || 0);
                }
                return String(b.last_accessed || '').localeCompare(String(a.last_accessed || ''));
            })
            .slice(0, limit)
            .map(({ _semanticScore, ...row }) => row);
    } catch (error) {
        return [];
    }
}

async function searchMemory(keyword, limit = 20) {
    const semanticMatches = await searchMemorySemantically(keyword, limit);
    if (semanticMatches.length > 0) {
        return semanticMatches;
    }

    return searchMemoryByKeyword(keyword, limit);
}

function addConversationEntry(role, content, options = {}) {
    return new Promise((resolve, reject) => {
        db.run(
            'INSERT INTO conversations (role, content, summary) VALUES (?, ?, ?)',
            [role, content, options.summary ? 1 : 0],
            function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve({ id: this.lastID, role, content, summary: Boolean(options.summary) });
                }
            }
        );
    });
}

function getRecentConversations(limit = 10) {
    return allAsync(
        'SELECT * FROM conversations ORDER BY timestamp DESC LIMIT ?',
        [limit]
    );
}

async function searchConversationsByKeyword(keyword, limit = 20) {
    const normalizedQuery = normalizeSearchText(keyword);
    const terms = tokenizeSearchTerms(keyword);
    if (!normalizedQuery) {
        return [];
    }

    const candidateLimit = Math.max(limit * 6, 40);
    const likeTerms = uniqueStrings(terms.length > 0 ? terms : [normalizedQuery])
        .slice(0, 6);

    const dynamicMatches = likeTerms.length > 0
        ? await allAsync(
            `SELECT * FROM conversations
             WHERE ${likeTerms.map(() => 'content LIKE ?').join(' OR ')}
             ORDER BY timestamp DESC
             LIMIT ?`,
            [...likeTerms.map(term => `%${term}%`), candidateLimit]
        )
        : [];
    const fallbackMatches = await allAsync(
        'SELECT * FROM conversations ORDER BY timestamp DESC LIMIT ?',
        [candidateLimit]
    );

    return mergeUniqueRows([...dynamicMatches, ...fallbackMatches])
        .map((row) => ({
            ...row,
            _searchScore: scoreSearchCandidate(row.content, normalizedQuery, terms)
        }))
        .filter((row) => row._searchScore > 0)
        .sort((a, b) => {
            if (b._searchScore !== a._searchScore) {
                return b._searchScore - a._searchScore;
            }
            return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
        })
        .slice(0, limit)
        .map(({ _searchScore, ...row }) => row);
}

async function updateConversationEmbedding(conversationId, embedding) {
    await runAsync(
        'UPDATE conversations SET embedding = ? WHERE id = ?',
        [serializeEmbedding(embedding), conversationId]
    );
}

async function ensureConversationRowEmbedding(row) {
    if (!row) {
        return null;
    }

    const existing = parseEmbedding(row.embedding);
    if (existing && existing.length > 0) {
        return existing;
    }

    if (!row.content) {
        return null;
    }

    const generated = await generateSingleEmbedding(row.content);
    if (!generated) {
        return null;
    }

    await updateConversationEmbedding(row.id, generated);
    row.embedding = serializeEmbedding(generated);
    return generated;
}

async function searchConversationsSemantically(keyword, limit = 20) {
    const normalizedQuery = normalizeSearchText(keyword);
    const terms = tokenizeSearchTerms(keyword);
    if (!normalizedQuery) {
        return [];
    }

    try {
        const queryEmbedding = await generateSingleEmbedding(normalizedQuery);
        if (!queryEmbedding) {
            return [];
        }

        const candidateLimit = Math.max(limit * 6, 40);
        const candidates = mergeUniqueRows([
            ...(await searchConversationsByKeyword(keyword, candidateLimit)),
            ...(await allAsync(
                'SELECT * FROM conversations ORDER BY timestamp DESC LIMIT ?',
                [candidateLimit]
            ))
        ]);

        const scored = [];
        for (const row of candidates) {
            const embedding = await ensureConversationRowEmbedding(row);
            if (!embedding) {
                continue;
            }

            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            const lexicalBoost = scoreSearchCandidate(row.content, normalizedQuery, terms) / 500;

            scored.push({
                ...row,
                _semanticScore: semanticScore + lexicalBoost
            });
        }

        return scored
            .filter((row) => row._semanticScore > 0.12)
            .sort((a, b) => {
                if (b._semanticScore !== a._semanticScore) {
                    return b._semanticScore - a._semanticScore;
                }
                return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
            })
            .slice(0, limit)
            .map(({ _semanticScore, ...row }) => row);
    } catch (error) {
        return [];
    }
}

async function searchConversations(keyword, limit = 20) {
    const semanticMatches = await searchConversationsSemantically(keyword, limit);
    if (semanticMatches.length > 0) {
        return semanticMatches;
    }

    return searchConversationsByKeyword(keyword, limit);
}

function getMemoryByTags(tags, limit = 20) {
    const placeholders = tags.map(() => '?').join(',');
    return allAsync(
        `SELECT DISTINCT m.*
         FROM memory_entries m
         INNER JOIN memory_tags t ON m.id = t.memory_id
         WHERE t.tag IN (${placeholders})
         ORDER BY m.importance DESC, m.last_accessed DESC
         LIMIT ?`,
        [...tags, limit]
    );
}

function deleteMemoryEntry(memoryId) {
    return runAsync('DELETE FROM memory_entries WHERE id = ?', [memoryId]).then(() => ({
        success: true,
        deletedId: memoryId
    }));
}

function updateMemoryImportance(memoryId, importance) {
    return runAsync('UPDATE memory_entries SET importance = ? WHERE id = ?', [importance, memoryId]).then(() => ({
        success: true,
        memoryId,
        importance
    }));
}

async function updateMemoryEntry(memoryId, updates = {}) {
    await ensureMemoryMetadataSchema();
    const existing = await getAsync('SELECT * FROM memory_entries WHERE id = ?', [memoryId]);
    if (!existing) {
        return { success: false, error: 'Memory entry not found.' };
    }

    const nextContent = updates.content !== undefined ? cleanMemoryText(updates.content, 900) : existing.content;
    const nextCategory = updates.category !== undefined ? cleanMemoryText(updates.category, 80) : existing.category;
    const nextImportance = updates.importance !== undefined ? Math.max(0, Math.min(100, Number(updates.importance) || 0)) : existing.importance;
    const nextPinned = updates.pinned !== undefined ? (updates.pinned ? 1 : 0) : (existing.pinned || 0);
    const nextStale = updates.stale !== undefined ? (updates.stale ? 1 : 0) : (existing.stale || 0);
    const nextConfidence = updates.confidence !== undefined
        ? Math.max(0, Math.min(1, Number(updates.confidence) || 0))
        : (existing.confidence == null ? 0.75 : existing.confidence);
    const nextKey = buildMemoryKey(nextContent, nextCategory);

    await runAsync(
        `UPDATE memory_entries
         SET content = ?, category = ?, importance = ?, pinned = ?, stale = ?, confidence = ?, memory_key = ?,
             last_accessed = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [nextContent, nextCategory, nextImportance, nextPinned, nextStale, nextConfidence, nextKey, memoryId]
    );

    return {
        success: true,
        memoryId,
        entry: await getAsync('SELECT * FROM memory_entries WHERE id = ?', [memoryId])
    };
}

function pinMemoryEntry(memoryId, pinned = true) {
    return ensureMemoryMetadataSchema().then(() =>
        runAsync('UPDATE memory_entries SET pinned = ? WHERE id = ?', [pinned ? 1 : 0, memoryId])
    ).then(() => ({
        success: true,
        memoryId,
        pinned: Boolean(pinned)
    }));
}

function markMemoryStale(memoryId, stale = true, supersededBy = null) {
    return ensureMemoryMetadataSchema().then(() =>
        runAsync(
            'UPDATE memory_entries SET stale = ?, superseded_by = ? WHERE id = ?',
            [stale ? 1 : 0, supersededBy, memoryId]
        )
    ).then(() => ({
        success: true,
        memoryId,
        stale: Boolean(stale),
        supersededBy
    }));
}

async function mergeMemoryEntries(targetId, sourceIds = []) {
    await ensureMemoryMetadataSchema();
    const target = await getAsync('SELECT * FROM memory_entries WHERE id = ?', [targetId]);
    if (!target) {
        return { success: false, error: 'Target memory entry not found.' };
    }

    const safeSourceIds = sourceIds
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0 && id !== Number(targetId));
    if (safeSourceIds.length === 0) {
        return { success: true, targetId, merged: 0 };
    }

    const placeholders = safeSourceIds.map(() => '?').join(',');
    const sources = await allAsync(`SELECT * FROM memory_entries WHERE id IN (${placeholders})`, safeSourceIds);
    const mergedContent = [target.content, ...sources.map((row) => row.content)]
        .map((value) => cleanMemoryText(value, 240))
        .filter(Boolean)
        .filter((value, index, arr) => arr.findIndex((candidate) => candidate.toLowerCase() === value.toLowerCase()) === index)
        .join(' ');
    const mergedImportance = Math.max(Number(target.importance) || 0, ...sources.map((row) => Number(row.importance) || 0));
    const mergedPinned = Boolean(target.pinned || sources.some((row) => row.pinned));
    const mergedConfidence = Math.max(Number(target.confidence) || 0.75, ...sources.map((row) => Number(row.confidence) || 0.75));

    await updateMemoryEntry(targetId, {
        content: mergedContent,
        importance: mergedImportance,
        pinned: mergedPinned,
        confidence: mergedConfidence
    });
    await runAsync(`UPDATE memory_entries SET stale = 1, superseded_by = ? WHERE id IN (${placeholders})`, [targetId, ...safeSourceIds]);

    return {
        success: true,
        targetId,
        merged: safeSourceIds.length
    };
}

async function setUserPreference(key, value, source = 'system') {
    const normalizedKey = String(key || '').trim();
    const normalizedValue = String(value || '').replace(/\s+/g, ' ').trim();
    await runAsync(
        `INSERT INTO user_preferences (pref_key, pref_value, source, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(pref_key) DO UPDATE SET
            pref_value = excluded.pref_value,
            source = excluded.source,
            updated_at = CURRENT_TIMESTAMP`,
        [normalizedKey, normalizedValue, source]
    );

    if (normalizedKey && normalizedValue) {
        const readableKey = normalizedKey.replace(/_/g, ' ');
        let memoryContent = `User preference ${readableKey} is ${normalizedValue}.`;
        let category = 'preference';
        let importance = 86;

        if (normalizedKey === 'name') {
            memoryContent = `User name is ${normalizedValue}.`;
            category = 'identity';
            importance = 96;
        } else if (normalizedKey === 'creator') {
            memoryContent = `${normalizedValue} created SUNDAY.`;
            category = 'identity';
            importance = 96;
        } else if (normalizedKey.startsWith('favorite_')) {
            memoryContent = `User favorite ${readableKey.replace(/^favorite\s+/, '')} is ${normalizedValue}.`;
            importance = 90;
        }

        await addMemoryEntry(memoryContent, category, importance, ['profile', 'preference', normalizedKey]);
    }

    return {
        success: true,
        key: normalizedKey,
        value: normalizedValue,
        source
    };
}

function getUserPreferences(limit = 50) {
    return allAsync(
        'SELECT pref_key, pref_value, source, updated_at FROM user_preferences ORDER BY updated_at DESC LIMIT ?',
        [limit]
    );
}

async function saveProjectContext(projectKey, content) {
    await runAsync(
        `INSERT INTO project_context (project_key, content, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(project_key) DO UPDATE SET
            content = excluded.content,
            updated_at = CURRENT_TIMESTAMP`,
        [projectKey, content]
    );

    return {
        success: true,
        projectKey,
        content
    };
}

function getProjectContexts(limit = 20) {
    return allAsync(
        'SELECT project_key, content, updated_at FROM project_context ORDER BY updated_at DESC LIMIT ?',
        [limit]
    );
}

function serializeOrNull(value) {
    return value == null ? null : JSON.stringify(value);
}

async function upsertTaskRun(task) {
    await runAsync(
        `INSERT INTO task_runs (
            task_id, agent, description, status, plan_json, steps_json, results_json, metadata_json, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?)
        ON CONFLICT(task_id) DO UPDATE SET
            agent = excluded.agent,
            description = excluded.description,
            status = excluded.status,
            plan_json = excluded.plan_json,
            steps_json = excluded.steps_json,
            results_json = excluded.results_json,
            metadata_json = excluded.metadata_json,
            updated_at = CURRENT_TIMESTAMP,
            completed_at = excluded.completed_at`,
        [
            task.taskId,
            task.agent || 'unknown',
            task.description || '',
            task.status || 'queued',
            serializeOrNull(task.plan),
            serializeOrNull(task.steps),
            serializeOrNull(task.results),
            serializeOrNull(task.metadata),
            task.completedAt || null
        ]
    );

    return { success: true, taskId: task.taskId };
}

async function updateTaskRun(taskId, updates = {}) {
    const existing = await getTaskRun(taskId);
    const merged = {
        taskId,
        agent: updates.agent || existing?.agent || 'unknown',
        description: updates.description || existing?.description || '',
        status: updates.status || existing?.status || 'queued',
        plan: updates.plan !== undefined ? updates.plan : existing?.plan,
        steps: updates.steps !== undefined ? updates.steps : existing?.steps,
        results: updates.results !== undefined ? updates.results : existing?.results,
        metadata: updates.metadata !== undefined ? updates.metadata : existing?.metadata,
        completedAt: updates.completedAt !== undefined ? updates.completedAt : existing?.completedAt
    };

    return upsertTaskRun(merged);
}

async function addTaskSnapshot(taskId, description, status = 'completed', options = {}) {
    await addRecentTask(description, {
        taskId,
        status,
        category: options.category || 'task'
    });
}

function parseTaskRow(row) {
    if (!row) {
        return null;
    }

    return {
        taskId: row.task_id,
        agent: row.agent,
        description: row.description,
        status: row.status,
        plan: row.plan_json ? JSON.parse(row.plan_json) : null,
        steps: row.steps_json ? JSON.parse(row.steps_json) : [],
        results: row.results_json ? JSON.parse(row.results_json) : [],
        metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at
    };
}

async function getTaskRun(taskId) {
    const row = await getAsync('SELECT * FROM task_runs WHERE task_id = ?', [taskId]);
    return parseTaskRow(row);
}

async function getRecentTaskRuns(limit = 20) {
    const rows = await allAsync(
        'SELECT * FROM task_runs ORDER BY updated_at DESC LIMIT ?',
        [limit]
    );
    return rows.map(parseTaskRow);
}

async function getActiveTaskRuns(limit = 20) {
    const rows = await allAsync(
        `SELECT * FROM task_runs
         WHERE status IN ('queued', 'in_progress')
         ORDER BY updated_at DESC
         LIMIT ?`,
        [limit]
    );
    return rows.map(parseTaskRow);
}

function recordLatencyMetric(operation, latencyMs, success = true, provider = null) {
    return runAsync(
        'INSERT INTO latency_metrics (operation, provider, latency_ms, success) VALUES (?, ?, ?, ?)',
        [operation, provider, latencyMs, success ? 1 : 0]
    );
}

async function getMemoryStats() {
    const [
        totalEntries,
        preferences,
        facts,
        conversations,
        avgImportance,
        taskRuns,
        activeTaskRuns,
        projectContexts
    ] = await Promise.all([
        getAsync('SELECT COUNT(*) as count FROM memory_entries'),
        getAsync(`SELECT COUNT(*) as count FROM memory_entries WHERE category = 'preference'`),
        getAsync(`SELECT COUNT(*) as count FROM memory_entries WHERE category = 'fact'`),
        getAsync('SELECT COUNT(*) as count FROM conversations'),
        getAsync('SELECT AVG(importance) as avg_importance FROM memory_entries'),
        getAsync('SELECT COUNT(*) as count FROM task_runs'),
        getAsync(`SELECT COUNT(*) as count FROM task_runs WHERE status IN ('queued', 'in_progress')`),
        getAsync('SELECT COUNT(*) as count FROM project_context')
    ]);

    return {
        totalEntries: totalEntries ? totalEntries.count : 0,
        preferences: preferences ? preferences.count : 0,
        facts: facts ? facts.count : 0,
        conversations: conversations ? conversations.count : 0,
        avgImportance: avgImportance && avgImportance.avg_importance ? avgImportance.avg_importance : 0,
        taskRuns: taskRuns ? taskRuns.count : 0,
        activeTaskRuns: activeTaskRuns ? activeTaskRuns.count : 0,
        projectContexts: projectContexts ? projectContexts.count : 0
    };
}

function prefValue(preferences = {}, key) {
    const pref = preferences[key];
    if (!pref) {
        return null;
    }
    return pref && typeof pref === 'object' ? pref.value : pref;
}

async function getPersonalizationProfile() {
    await ensureMemoryMetadataSchema();
    const [memory, pinnedRows, detailRows] = await Promise.all([
        getMemory(),
        getMemoryEntries(null, 20, { includeStale: false }),
        allAsync(
            `SELECT * FROM memory_entries
             WHERE COALESCE(stale, 0) = 0
             ORDER BY COALESCE(pinned, 0) DESC, importance DESC, last_accessed DESC
             LIMIT 80`
        )
    ]);

    const preferences = memory.preferences || {};
    const favorites = {};
    const responseStyle = {};
    const apps = {};
    const routines = memory.routines || {};
    const profilePrefValue = (key) => {
        const pref = preferences[key];
        if (pref && typeof pref === 'object' && pref.source === 'test') {
            return null;
        }
        return prefValue(preferences, key);
    };

    Object.entries(preferences).forEach(([key, pref]) => {
        const value = pref && typeof pref === 'object' ? pref.value : pref;
        const source = pref && typeof pref === 'object' ? pref.source : null;
        if (!value) {
            return;
        }
        if (source === 'test') {
            return;
        }

        if (key.startsWith('favorite_')) {
            favorites[key.replace(/^favorite_/, '').replace(/_/g, ' ')] = value;
            return;
        }

        if (key.startsWith('response_') || key === 'tone' || key === 'verbosity') {
            responseStyle[key] = value;
            return;
        }

        if (key.startsWith('app_') || key.includes('app')) {
            apps[key] = value;
        }
    });

    const identity = {
        name: profilePrefValue('name'),
        creator: profilePrefValue('creator'),
        preferredLanguage: profilePrefValue('preferred_language') || profilePrefValue('coding_language'),
        favoriteCodingLanguage: profilePrefValue('favorite_coding_language') || profilePrefValue('coding_language')
    };

    const pinnedMemories = pinnedRows
        .filter((row) => row.pinned || row.importance >= 90)
        .slice(0, 12)
        .map((row) => ({
            id: row.id,
            content: row.content,
            category: row.category,
            importance: row.importance,
            confidence: row.confidence,
            pinned: Boolean(row.pinned)
        }));

    return {
        identity,
        favorites,
        responseStyle,
        apps,
        routines,
        goals: memory.projectContexts || [],
        activeTasks: memory.activeTasks || [],
        pinnedMemories,
        memories: detailRows.map((row) => ({
            id: row.id,
            content: row.content,
            category: row.category,
            importance: row.importance,
            confidence: row.confidence,
            pinned: Boolean(row.pinned),
            stale: Boolean(row.stale),
            createdAt: row.created_at,
            lastAccessed: row.last_accessed
        }))
    };
}

async function runMemoryHygiene() {
    await ensureMemoryMetadataSchema();
    const rows = await allAsync('SELECT * FROM memory_entries ORDER BY COALESCE(pinned, 0) DESC, importance DESC, id DESC');
    const byKey = new Map();
    let deduped = 0;
    let refreshed = 0;
    let retiredAliases = 0;

    for (const row of rows) {
        const key = row.memory_key || buildMemoryKey(row.content, row.category);
        if (!row.memory_key) {
            await runAsync('UPDATE memory_entries SET memory_key = ? WHERE id = ?', [key, row.id]);
            refreshed += 1;
        }

        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, row);
            continue;
        }

        const winner = chooseMemoryWinner(existing, row);
        const loser = winner.id === existing.id ? row : existing;
        byKey.set(key, winner);
        await markMemoryStale(loser.id, true, winner.id);
        deduped += 1;
    }

    const rawPreferenceRows = await allAsync(
        `SELECT * FROM memory_entries
         WHERE COALESCE(stale, 0) = 0
         AND category = 'preference'
         AND content GLOB '*:*'
         ORDER BY id DESC`
    );
    for (const row of rawPreferenceRows) {
        const key = row.memory_key || buildMemoryKey(row.content, row.category);
        const canonical = await getAsync(
            `SELECT id FROM memory_entries
             WHERE id != ?
             AND COALESCE(stale, 0) = 0
             AND memory_key = ?
             AND content NOT GLOB '*:*'
             ORDER BY COALESCE(pinned, 0) DESC, importance DESC, id DESC
             LIMIT 1`,
            [row.id, key]
        );
        if (canonical) {
            await markMemoryStale(row.id, true, canonical.id);
            deduped += 1;
        }
    }

    retiredAliases += await retireContradictedPreferenceAliases();

    return {
        success: true,
        scanned: rows.length,
        refreshed,
        deduped,
        retiredAliases
    };
}

function chooseMemoryWinner(existing, row) {
    const existingRaw = isRawPreferenceContent(existing.content);
    const rowRaw = isRawPreferenceContent(row.content);
    if (existingRaw !== rowRaw) {
        return existingRaw ? row : existing;
    }

    return existing.pinned && !row.pinned
            ? existing
            : row.pinned && !existing.pinned
                ? row
                : (Number(existing.importance) || 0) >= (Number(row.importance) || 0)
                    ? existing
                    : row;
}

function isRawPreferenceContent(content = '') {
    return /^[a-z][a-z0-9_ -]{1,50}\s*:\s*.+$/i.test(String(content || '').trim());
}

async function retireContradictedPreferenceAliases() {
    const codingLanguage = await getAsync(
        `SELECT pref_value FROM user_preferences WHERE pref_key = 'favorite_coding_language' LIMIT 1`
    );
    const favoriteLanguage = await getAsync(
        `SELECT pref_value FROM user_preferences WHERE pref_key = 'favorite_language' LIMIT 1`
    );
    if (!codingLanguage || !favoriteLanguage) {
        return 0;
    }

    const aliasValue = String(favoriteLanguage.pref_value || '').trim();
    const canonicalValue = String(codingLanguage.pref_value || '').trim();
    if (!aliasValue || aliasValue.toLowerCase() === canonicalValue.toLowerCase()) {
        return 0;
    }

    const programmingLanguages = new Set([
        'javascript',
        'typescript',
        'python',
        'java',
        'c',
        'c++',
        'c#',
        'go',
        'golang',
        'rust',
        'swift',
        'kotlin',
        'php',
        'ruby'
    ]);
    if (!programmingLanguages.has(aliasValue.toLowerCase())) {
        return 0;
    }

    await runAsync(`DELETE FROM user_preferences WHERE pref_key = 'favorite_language'`);
    await runAsync(
        `UPDATE memory_entries
         SET stale = 1, superseded_by = (
             SELECT id FROM memory_entries
             WHERE memory_key = 'preference:favorite_coding_language'
             AND COALESCE(stale, 0) = 0
             ORDER BY COALESCE(pinned, 0) DESC, importance DESC, id DESC
             LIMIT 1
         )
         WHERE memory_key = 'preference:favorite_language'
         OR lower(content) LIKE ?`,
        [`%favorite language is ${aliasValue.toLowerCase()}%`]
    );

    return 1;
}

async function resetPersonalMemory(scope = 'personal') {
    if (scope === 'all') {
        await Promise.all([
            runAsync('DELETE FROM memory_entries'),
            runAsync('DELETE FROM memory_tags'),
            runAsync('DELETE FROM facts'),
            runAsync('DELETE FROM user_preferences'),
            runAsync('DELETE FROM conversations'),
            runAsync('DELETE FROM recent_tasks'),
            runAsync('DELETE FROM project_context')
        ]);
        return { success: true, scope };
    }

    await Promise.all([
        runAsync(`DELETE FROM memory_entries WHERE category IN ('identity', 'preference', 'fact', 'personal')`),
        runAsync('DELETE FROM facts'),
        runAsync('DELETE FROM user_preferences')
    ]);
    return { success: true, scope };
}

module.exports = {
    initDB,
    getMemory,
    addFact,
    addRoutine,
    deleteRoutine,
    trackApp,
    addRecentTask,
    addTaskSnapshot,
    clearRecentTasks,
    addMemoryEntry,
    getMemoryEntries,
    updateMemoryAccess,
    searchMemory,
    searchMemoryByKeyword,
    searchMemorySemantically,
    addConversationEntry,
    getRecentConversations,
    searchConversations,
    searchConversationsByKeyword,
    searchConversationsSemantically,
    getMemoryByTags,
    deleteMemoryEntry,
    updateMemoryImportance,
    updateMemoryEntry,
    pinMemoryEntry,
    markMemoryStale,
    mergeMemoryEntries,
    setUserPreference,
    getUserPreferences,
    getPersonalizationProfile,
    runMemoryHygiene,
    resetPersonalMemory,
    saveProjectContext,
    getProjectContexts,
    upsertTaskRun,
    updateTaskRun,
    getTaskRun,
    getRecentTaskRuns,
    getActiveTaskRuns,
    recordLatencyMetric,
    getMemoryStats
};
