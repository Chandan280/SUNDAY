const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { queryCache } = require('./cacheManager');
const memoryDb = require('../memory/db');

const execFileAsync = promisify(execFile);
const KNOWLEDGE_DIR = process.env.SUNDAY_KNOWLEDGE_DIR || path.join(__dirname, '..', 'knowledge');
const INDEX_PATH = path.join(KNOWLEDGE_DIR, 'index.json');
const MAX_TEXT_CHARS = 250000;
const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 180;
const SUPPORTED_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.json', '.csv', '.js', '.ts', '.html', '.css']);

function ensureKnowledgeDir() {
    fs.mkdirSync(KNOWLEDGE_DIR, { recursive: true });
}

function readIndex() {
    ensureKnowledgeDir();
    try {
        if (!fs.existsSync(INDEX_PATH)) {
            return [];
        }
        const parsed = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
        return Array.isArray(parsed.documents) ? parsed.documents : [];
    } catch (error) {
        return [];
    }
}

function writeIndex(documents) {
    ensureKnowledgeDir();
    fs.writeFileSync(INDEX_PATH, JSON.stringify({ documents }, null, 2));
}

function normalizeText(value = '') {
    return String(value || '')
        .replace(/\r/g, '\n')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function tokenize(value = '') {
    return normalizeText(value)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(token => token.length > 2);
}

function chunkText(text = '') {
    const chunks = [];
    const source = normalizeText(text);
    if (!source) {
        return chunks;
    }

    for (let start = 0; start < source.length; start += CHUNK_SIZE - CHUNK_OVERLAP) {
        const chunk = source.slice(start, start + CHUNK_SIZE).trim();
        if (chunk) {
            chunks.push({
                index: chunks.length,
                charStart: start,
                text: chunk
            });
        }
        if (start + CHUNK_SIZE >= source.length) {
            break;
        }
    }

    return chunks;
}

function getDocumentChunks(document = {}) {
    if (Array.isArray(document.chunks) && document.chunks.length > 0) {
        return document.chunks;
    }

    return chunkText(document.text || '');
}

function scoreText(queryTokens, text = '', title = '') {
    const haystack = `${title} ${text}`.toLowerCase();
    let score = 0;
    for (const token of queryTokens) {
        if (haystack.includes(token)) {
            score += 1;
        }
    }

    if (queryTokens.length > 1 && queryTokens.every(token => haystack.includes(token))) {
        score += queryTokens.length;
    }

    return score;
}

async function readPdfText(filePath) {
    try {
        const { stdout } = await execFileAsync('pdftotext', [filePath, '-'], { timeout: 10000 });
        return stdout;
    } catch (error) {
        return '';
    }
}

async function readFileText(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.pdf') {
        const pdfText = await readPdfText(filePath);
        if (pdfText.trim()) {
            return pdfText;
        }
        throw new Error('PDF text extraction needs pdftotext installed or text content supplied directly.');
    }

    if (!SUPPORTED_EXTENSIONS.has(extension)) {
        throw new Error(`Unsupported knowledge file type: ${extension || 'unknown'}`);
    }

    return fs.readFileSync(filePath, 'utf8');
}

class KnowledgeBase {
    findImportableFiles(folderPath, limit = 80) {
        const root = path.resolve(folderPath);
        const files = [];
        const visit = (currentPath) => {
            if (files.length >= limit) {
                return;
            }

            const stat = fs.statSync(currentPath);
            if (stat.isDirectory()) {
                for (const child of fs.readdirSync(currentPath)) {
                    if (child.startsWith('.') || child === 'node_modules') {
                        continue;
                    }
                    visit(path.join(currentPath, child));
                    if (files.length >= limit) {
                        break;
                    }
                }
                return;
            }

            const extension = path.extname(currentPath).toLowerCase();
            if (SUPPORTED_EXTENSIONS.has(extension) || extension === '.pdf') {
                files.push(currentPath);
            }
        };

        visit(root);
        return files;
    }

    async importDocument({ filePath, text, title, sourceType = 'local_file', tags = [] } = {}) {
        let sourcePath = filePath ? path.resolve(filePath) : null;
        let content = text;

        if (!content && sourcePath) {
            content = await readFileText(sourcePath);
        }

        content = normalizeText(content || '').slice(0, MAX_TEXT_CHARS);
        if (!content) {
            return {
                success: false,
                error: 'No text content found to import.'
            };
        }

        const documents = readIndex();
        const id = `kb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const document = {
            id,
            title: title || (sourcePath ? path.basename(sourcePath) : 'Untitled knowledge note'),
            sourcePath,
            sourceType,
            tags: Array.isArray(tags) ? tags.map(String) : [],
            text: content,
            chunks: chunkText(content),
            charCount: content.length,
            createdAt: new Date().toISOString()
        };

        documents.unshift(document);
        writeIndex(documents.slice(0, 500));
        queryCache.clear();
        await memoryDb.addMemoryEntry(`Knowledge source imported: ${document.title}`, 'knowledge', 70, ['knowledge']).catch(() => null);

        return {
            success: true,
            document: {
                ...document,
                text: undefined
            }
        };
    }

    async importFolder({ folderPath, tags = [], limit = 80 } = {}) {
        if (!folderPath) {
            return {
                success: false,
                error: 'folderPath is required.'
            };
        }

        const sourceFolder = path.resolve(folderPath);
        if (!fs.existsSync(sourceFolder) || !fs.statSync(sourceFolder).isDirectory()) {
            return {
                success: false,
                error: 'Folder does not exist or is not a directory.'
            };
        }

        const files = this.findImportableFiles(sourceFolder, Math.max(1, Math.min(Number(limit) || 80, 200)));
        const imported = [];
        const failed = [];
        for (const filePath of files) {
            try {
                const result = await this.importDocument({
                    filePath,
                    title: path.relative(sourceFolder, filePath),
                    sourceType: 'local_folder',
                    tags: ['folder', ...tags]
                });
                if (result.success) {
                    imported.push(result.document);
                } else {
                    failed.push({ filePath, error: result.error });
                }
            } catch (error) {
                failed.push({ filePath, error: error.message });
            }
        }

        return {
            success: imported.length > 0,
            folderPath: sourceFolder,
            imported,
            failed,
            count: imported.length
        };
    }

    query({ query, limit = 5 } = {}) {
        const normalizedQuery = normalizeText(query || '');
        if (!normalizedQuery) {
            return {
                success: false,
                error: 'Query is required.'
            };
        }

        const cacheKey = `knowledge:${normalizedQuery}:${limit}`;
        const cached = queryCache.get(cacheKey);
        if (cached) {
            return {
                ...cached,
                cached: true
            };
        }

        const queryTokens = tokenize(normalizedQuery);
        const results = readIndex()
            .flatMap(document => getDocumentChunks(document).map(chunk => ({
                document,
                chunk,
                score: scoreText(queryTokens, chunk.text, document.title)
            })))
            .filter(entry => entry.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, Math.max(1, Math.min(Number(limit) || 5, 10)))
            .map(({ document, chunk, score }) => {
                const lowerText = chunk.text.toLowerCase();
                const firstHit = queryTokens
                    .map(token => lowerText.indexOf(token))
                    .filter(index => index >= 0)
                    .sort((a, b) => a - b)[0] || 0;
                const start = Math.max(0, firstHit - 180);
                const excerpt = chunk.text.slice(start, start + 700).trim();
                return {
                    id: document.id,
                    title: document.title,
                    sourcePath: document.sourcePath,
                    sourceType: document.sourceType,
                    chunkIndex: chunk.index,
                    charStart: chunk.charStart,
                    score,
                    excerpt
                };
            });

        const answer = results.length > 0
            ? `I found this in ${results[0].title}: ${results[0].excerpt.slice(0, 260)}${results[0].excerpt.length > 260 ? '...' : ''}`
            : 'I could not find that in the local knowledge base yet.';

        const payload = {
            success: true,
            query: normalizedQuery,
            answer,
            sources: results,
            cached: false
        };
        queryCache.set(cacheKey, payload, 120000);
        return payload;
    }

    getStats() {
        const documents = readIndex();
        return {
            documents: documents.length,
            totalChars: documents.reduce((sum, document) => sum + (document.charCount || 0), 0),
            directory: KNOWLEDGE_DIR
        };
    }
}

module.exports = new KnowledgeBase();
