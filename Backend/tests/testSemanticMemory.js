const assert = require('assert');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const memoryDb = require('../memory/db');
const ollamaClient = require('../ollamaClient');

function buildSemanticVector(text = '') {
    const normalized = String(text || '').toLowerCase();
    const vector = [0, 0, 0, 0];

    if (/(coffee|latte|espresso|cardamom)/.test(normalized)) {
        vector[0] += 1;
    }
    if (/(ritual|routine|habit|planning)/.test(normalized)) {
        vector[1] += 1;
    }
    if (/(calendar|schedule|meeting)/.test(normalized)) {
        vector[2] += 1;
    }
    if (/(teal|blue|green|color)/.test(normalized)) {
        vector[3] += 1;
    }

    return vector;
}

function cleanupSemanticMarkers() {
    return new Promise((resolve, reject) => {
        const dbPath = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
        const db = new sqlite3.Database(dbPath);
        db.serialize(() => {
            db.run(`DELETE FROM memory_entries WHERE content LIKE '%Semantic marker%' OR content LIKE '%Semantic distractor%'`);
            db.run(`DELETE FROM conversations WHERE content LIKE '%Semantic marker conversation%'`);
        });
        db.close((error) => error ? reject(error) : resolve());
    });
}

async function run() {
    const originalGenerateEmbeddings = ollamaClient.generateEmbeddings;
    const originalCheckOllamaRunning = ollamaClient.checkOllamaRunning;

    try {
        memoryDb.initDB();

        ollamaClient.checkOllamaRunning = async () => true;
        ollamaClient.generateEmbeddings = async (_model, input) => {
            const inputs = Array.isArray(input) ? input : [input];
            return {
                success: true,
                model: 'stub-embed-model',
                embeddings: inputs.map(buildSemanticVector)
            };
        };

        const memoryMarker = 'Semantic marker memory: Orion keeps a coffee ritual before planning sessions';
        const conversationMarker = 'Semantic marker conversation: Orion described a latte habit before planning';
        const distractorMemory = 'Semantic distractor: weekly meeting schedule and calendar prep';

        await memoryDb.addMemoryEntry(memoryMarker, 'preference', 92, ['semantic-test']);
        await memoryDb.addMemoryEntry(distractorMemory, 'task', 60, ['semantic-test']);
        await memoryDb.addConversationEntry('user', conversationMarker);

        const memoryResults = await memoryDb.searchMemorySemantically('latte routine for planning', 5);
        const conversationResults = await memoryDb.searchConversationsSemantically('espresso habit planning', 5);
        const smartResults = await memoryDb.searchMemory('coffee planning routine', 5);

        assert.ok(
            memoryResults.some((row) => row.content === memoryMarker),
            'Semantic memory search should retrieve the coffee ritual memory'
        );
        assert.ok(
            conversationResults.some((row) => row.content === conversationMarker),
            'Semantic conversation search should retrieve the latte habit conversation'
        );
        assert.ok(
            smartResults.some((row) => row.content === memoryMarker),
            'Smart memory search should prefer semantic retrieval when embeddings are available'
        );

        console.log('Semantic memory tests passed.');
    } finally {
        await cleanupSemanticMarkers();
        ollamaClient.generateEmbeddings = originalGenerateEmbeddings;
        ollamaClient.checkOllamaRunning = originalCheckOllamaRunning;
    }
}

run().catch((error) => {
    console.error('Semantic memory tests failed:', error);
    process.exit(1);
});
