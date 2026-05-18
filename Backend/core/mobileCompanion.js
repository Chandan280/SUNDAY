const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const sqlite3 = require('sqlite3').verbose();

const actionLogger = require('../logs/actionLogger');
const agentRoutes = require('../routes/agentRoutes');
const ollamaClient = require('../ollamaClient');
const macTool = require('../tools/macTool');
const permissionSystem = require('./permissionSystem');
const progressStream = require('./progressStream');
const unifiedAI = require('./unifiedAI');

const DB_PATH = path.join(__dirname, '..', 'memory', 'jarvis_memory.sqlite');
const MOBILE_WORKSPACE_DIR = process.env.SUNDAY_MOBILE_WORKSPACE_DIR
    || path.join(os.homedir(), 'Desktop', 'Sunday Workspace');
const MOBILE_OUTPUT_DIR = path.join(MOBILE_WORKSPACE_DIR, 'Mobile Outputs');
const MOBILE_UPLOAD_DIR = path.join(MOBILE_WORKSPACE_DIR, 'Mobile Uploads');
const PAIRING_TTL_MS = 10 * 60 * 1000;
const AUTH_HEADER_RE = /^Bearer\s+(.+)$/i;
const PERMANENT_MOBILE_CODE = String(process.env.SUNDAY_MOBILE_PERMANENT_CODE || '2126').trim();
const AUTOSTART_LABEL = 'com.sunday.desktop.backend';
const AUTOSTART_PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${AUTOSTART_LABEL}.plist`);
const REMOTE_ACCESS_DEFAULT = {
    enabled: false,
    mode: 'disabled',
    relayUrl: null,
    enabledAt: null
};

function listExternalIpv4Addresses() {
    const interfaces = os.networkInterfaces();
    return Object.values(interfaces)
        .flat()
        .filter((item) => item && item.family === 'IPv4' && !item.internal)
        .map((item) => item.address);
}

function isTailscaleAddress(address = '') {
    const parts = String(address || '').split('.').map((part) => Number(part));
    return parts.length === 4
        && parts[0] === 100
        && parts[1] >= 64
        && parts[1] <= 127
        && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
}

function isPrivateLanAddress(address = '') {
    return /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(String(address || ''));
}

function getTailscaleAddress() {
    return listExternalIpv4Addresses().find(isTailscaleAddress) || null;
}

function getLanAddress() {
    const candidates = [];
    listExternalIpv4Addresses().forEach((address) => {
        if (isPrivateLanAddress(address)) {
            candidates.push(address);
        }
    });
    return candidates[0] || null;
}

function uniqueValues(values = []) {
    return Array.from(new Set(values.filter(Boolean)));
}

function buildMobileServerUrls(req = null) {
    const protocol = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http').split(',')[0].trim() || 'http';
    const requestedHost = String(req?.headers?.host || '').trim();
    const hostName = requestedHost.split(':')[0];
    const port = requestedHost.split(':')[1] || process.env.PORT || '3001';
    const unusableHost = !hostName
        || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1|\[::1\]|192\.0\.0\.2)$/i.test(hostName);
    const tailscaleAddress = getTailscaleAddress();
    const lanAddress = getLanAddress();
    const tailscaleUrl = tailscaleAddress ? `http://${tailscaleAddress}:${port}` : null;
    const lanUrl = lanAddress ? `http://${lanAddress}:${port}` : null;
    const requestedUrl = !unusableHost && requestedHost ? `${protocol}://${requestedHost}` : null;
    const localUrl = `${protocol}://localhost:${port}`;

    return {
        preferred: tailscaleUrl || requestedUrl || lanUrl || localUrl,
        mode: tailscaleUrl ? 'tailscale' : requestedUrl ? 'requested' : lanUrl ? 'lan' : 'local',
        tailscale: tailscaleUrl,
        remote: tailscaleUrl,
        lan: lanUrl,
        requested: requestedUrl,
        local: localUrl,
        all: uniqueValues([tailscaleUrl, requestedUrl, lanUrl, localUrl]),
        tailscaleAddress,
        lanAddress
    };
}

function buildMobileServerUrl(req = null) {
    return buildMobileServerUrls(req).preferred;
}

const SAFE_LOCATION_DEFINITIONS = () => {
    const homeDir = os.homedir();
    return [
        {
            id: 'desktop',
            label: 'Desktop',
            path: path.join(homeDir, 'Desktop'),
            aliases: ['desktop', 'desktoo', 'desktoop', 'desk top', 'my desktop']
        },
        {
            id: 'downloads',
            label: 'Downloads',
            path: path.join(homeDir, 'Downloads'),
            aliases: ['downloads', 'download', 'download folder', 'my downloads']
        },
        {
            id: 'documents',
            label: 'Documents',
            path: path.join(homeDir, 'Documents'),
            aliases: ['documents', 'document', 'docs', 'my documents']
        },
        {
            id: 'sunday_workspace',
            label: 'Sunday Workspace',
            path: MOBILE_WORKSPACE_DIR,
            aliases: ['sunday workspace', 'workspace', 'sunday folder']
        },
        {
            id: 'mobile_outputs',
            label: 'Mobile Outputs',
            path: MOBILE_OUTPUT_DIR,
            aliases: ['mobile outputs', 'mobile output', 'outputs', 'default']
        }
    ];
};

const PROTECTED_SAVE_PREFIXES = [
    '/System',
    '/Library',
    '/bin',
    '/sbin',
    '/usr',
    '/etc',
    '/var',
    '/private/etc',
    '/private/var'
];

const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function runAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) {
                reject(err);
                return;
            }
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function getAsync(sql, params = []) {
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

function allAsync(sql, params = []) {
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

async function columnExists(tableName, columnName) {
    const rows = await allAsync(`PRAGMA table_info(${tableName})`);
    return rows.some((row) => row.name === columnName);
}

function nowIso() {
    return new Date().toISOString();
}

function randomId(prefix) {
    return `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
}

function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

function expandHomePath(value = '') {
    const text = String(value || '').trim();
    if (text === '~') return os.homedir();
    if (text.startsWith('~/')) return path.join(os.homedir(), text.slice(2));
    return text;
}

function normalizePathForCompare(targetPath = '') {
    return path.resolve(expandHomePath(targetPath)).replace(/\/+$/, '');
}

function isProtectedSavePath(targetPath = '') {
    const resolved = normalizePathForCompare(targetPath);
    return PROTECTED_SAVE_PREFIXES.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`));
}

function getSafeLocationByPath(targetPath = '') {
    const resolved = normalizePathForCompare(targetPath);
    return SAFE_LOCATION_DEFINITIONS().find((location) => {
        const safePath = normalizePathForCompare(location.path);
        return resolved === safePath || resolved.startsWith(`${safePath}/`);
    }) || null;
}

function getSafeLocationByAlias(value = '') {
    const normalized = normalizeLooseTextForMobile(value);
    return SAFE_LOCATION_DEFINITIONS().find((location) => location.aliases.some((alias) => normalized.includes(normalizeLooseTextForMobile(alias)))) || null;
}

function normalizeLooseTextForMobile(value = '') {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function slugify(value, fallback = 'sunday-output') {
    const slug = String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 70);
    return slug || fallback;
}

function safeJsonParse(value, fallback = null) {
    if (!value) {
        return fallback;
    }
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

function normalizeCommandInput(input) {
    return String(input || '').trim();
}

function isLongTaskInput(input) {
    const text = normalizeCommandInput(input).toLowerCase();
    return /\b(write|create|generate|summarize|summary|report|essay|pdf|assignment|save|open|close|quit|launch|start|visit|browse|search|play|pause|resume|next|skip|previous)\b/.test(text)
        || text.length > 180;
}

function wantsSavedOutput(input) {
    return /\b(save|report|essay|document|notes?|summary)\b/i.test(normalizeCommandInput(input));
}

function wantsOpenOnly(input) {
    return /^\s*(open|show|bring up)\b/i.test(normalizeCommandInput(input))
        && !/\b(summarize|summary|report|extract|read)\b/i.test(input);
}

function isCompositionSaveRequest(input) {
    const text = normalizeCommandInput(input);
    const hasFileTarget = Boolean(extractFileName(text));
    if (hasFileTarget && /\b(from|summarize|summary|extract|read|open)\b/i.test(text)) {
        return false;
    }
    return /\b(write|compose|draft|create|generate)\b/i.test(text)
        && /\b(essay|report|document|note|notes|paragraph|article|letter|story|poem|code|file)\b/i.test(text);
}

function extractTopic(input) {
    const text = normalizeCommandInput(input);
    const match = text.match(/\b(?:on|about|for)\s+(.+?)(?:\s+and\s+save|\s+save\s+it|\.|$)/i);
    return (match?.[1] || text.replace(/\b(write|create|generate|essay|report|save|it|please|sunday)\b/gi, ' '))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90) || 'requested topic';
}

function extractWordTarget(input) {
    const text = normalizeCommandInput(input);
    const match = text.match(/\b(\d{2,5})\s*(?:word|words)\b/i);
    if (!match) {
        return /\b(detailed|very detailed|full|long)\b/i.test(text) ? 800 : 450;
    }
    return Math.max(150, Math.min(parseInt(match[1], 10), 2500));
}

function countWords(value) {
    return String(value || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
}

function titleFromTopic(topic) {
    return String(topic || 'Requested Topic')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function htmlEscape(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function rtfEscape(value) {
    return String(value || '')
        .replace(/\\/g, '\\\\')
        .replace(/{/g, '\\{')
        .replace(/}/g, '\\}')
        .replace(/\n/g, '\\par\n');
}

function markdownToPlainText(markdown) {
    return String(markdown || '')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();
}

function markdownToHtml(markdown, title = 'SUNDAY Document') {
    const lines = String(markdown || '').split('\n');
    const body = lines.map((line) => {
        if (/^#\s+/.test(line)) return `<h1>${htmlEscape(line.replace(/^#\s+/, ''))}</h1>`;
        if (/^##\s+/.test(line)) return `<h2>${htmlEscape(line.replace(/^##\s+/, ''))}</h2>`;
        if (/^###\s+/.test(line)) return `<h3>${htmlEscape(line.replace(/^###\s+/, ''))}</h3>`;
        if (/^\s*[-*]\s+/.test(line)) return `<p class="bullet">• ${htmlEscape(line.replace(/^\s*[-*]\s+/, ''))}</p>`;
        if (!line.trim()) return '';
        return `<p>${htmlEscape(line)}</p>`;
    }).join('\n');

    return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${htmlEscape(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; line-height: 1.55; max-width: 760px; margin: 48px auto; color: #111; }
    h1 { font-size: 32px; line-height: 1.15; margin-bottom: 24px; }
    h2 { font-size: 22px; margin-top: 28px; }
    p { font-size: 15px; margin: 10px 0; }
    .bullet { margin-left: 16px; }
  </style>
</head>
<body>
${body}
</body>
</html>`;
}

function markdownToRtf(markdown) {
    return `{\\rtf1\\ansi\\deff0
{\\fonttbl{\\f0 Helvetica;}}
\\fs28 ${rtfEscape(markdownToPlainText(markdown))}
}`;
}

function wrapTextForPdf(text, maxChars = 88) {
    const words = markdownToPlainText(text).split(/\s+/).filter(Boolean);
    const lines = [];
    let current = '';
    for (const word of words) {
        if ((current + ' ' + word).trim().length > maxChars) {
            lines.push(current);
            current = word;
        } else {
            current = `${current} ${word}`.trim();
        }
    }
    if (current) lines.push(current);
    return lines;
}

function pdfEscape(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildSimplePdfBuffer(markdown) {
    const pageLines = wrapTextForPdf(markdown);
    const pages = [];
    const linesPerPage = 42;
    for (let index = 0; index < pageLines.length; index += linesPerPage) {
        pages.push(pageLines.slice(index, index + linesPerPage));
    }
    if (pages.length === 0) pages.push(['']);

    const objects = [];
    const addObject = (content) => {
        objects.push(content);
        return objects.length;
    };
    const catalogId = addObject('');
    const pagesId = addObject('');
    const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const pageIds = [];

    for (const lines of pages) {
        const stream = [
            'BT',
            '/F1 11 Tf',
            '50 780 Td',
            '14 TL',
            ...lines.map((line, index) => `${index === 0 ? '' : 'T* '}(${pdfEscape(line)}) Tj`),
            'ET'
        ].join('\n');
        const contentId = addObject(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`);
        const pageId = addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
        pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    const chunks = ['%PDF-1.4\n'];
    const offsets = [0];
    for (let index = 0; index < objects.length; index += 1) {
        offsets.push(Buffer.byteLength(chunks.join(''), 'utf8'));
        chunks.push(`${index + 1} 0 obj\n${objects[index]}\nendobj\n`);
    }
    const xrefOffset = Buffer.byteLength(chunks.join(''), 'utf8');
    chunks.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
    for (let index = 1; index < offsets.length; index += 1) {
        chunks.push(`${String(offsets[index]).padStart(10, '0')} 00000 n \n`);
    }
    chunks.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
    return Buffer.from(chunks.join(''), 'utf8');
}

function extractRequestedOutput(input) {
    const text = normalizeCommandInput(input);
    if (/\b(?:apple\s+)?notes?\b/i.test(text) && /\b(open|write|create|put|add)\b/i.test(text)) {
        return { kind: 'notes', extension: 'notes', mimeType: 'application/x-apple-notes', label: 'Apple Notes' };
    }

    const explicit = text.match(/\.(pdf|txt|md|markdown|html|rtf|docx)\b/i)
        || text.match(/\b(?:as|in|into|to)\s+(?:a\s+)?(?:\.?\s*)?(pdf|txt|text|md|markdown|html|webpage|rtf|docx|word)\b/i)
        || text.match(/\b(pdf|txt|text|markdown|html|rtf|docx|word)\s+(?:format|file|form)\b/i);
    const requested = (explicit?.[1] || 'md').toLowerCase();
    const normalized = {
        markdown: 'md',
        text: 'txt',
        webpage: 'html',
        word: 'docx'
    }[requested] || requested;
    const mimeTypes = {
        md: 'text/markdown',
        txt: 'text/plain',
        html: 'text/html',
        rtf: 'application/rtf',
        pdf: 'application/pdf',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
    return {
        kind: 'file',
        extension: normalized,
        mimeType: mimeTypes[normalized] || 'text/plain',
        label: normalized.toUpperCase()
    };
}

function extractRequestedSaveLocation(input) {
    const text = normalizeCommandInput(input);
    const defaultLocation = SAFE_LOCATION_DEFINITIONS().find((location) => location.id === 'mobile_outputs');
    const pathMatch = text.match(/\b(?:save|store|put|export)\s+(?:it|this|the file|the document)?\s*(?:to|in|inside|at)\s+((?:~\/|\/)[^\n,]+)$/i);
    if (pathMatch) {
        const requestedPath = normalizePathForCompare(pathMatch[1].trim().replace(/[.]+$/g, ''));
        const safeLocation = getSafeLocationByPath(requestedPath);
        if (isProtectedSavePath(requestedPath)) {
            return {
                allowed: false,
                requiresApproval: false,
                blocked: true,
                reason: 'Protected system path',
                requestedPath,
                location: null
            };
        }
        if (!safeLocation) {
            return {
                allowed: false,
                requiresApproval: true,
                blocked: false,
                reason: 'Custom save path requires mobile approval',
                requestedPath,
                location: {
                    id: 'custom',
                    label: 'Custom Location',
                    path: requestedPath
                }
            };
        }
        return {
            allowed: true,
            requiresApproval: false,
            blocked: false,
            requestedPath,
            location: {
                id: safeLocation.id,
                label: safeLocation.label,
                path: requestedPath
            }
        };
    }

    const locationPhrase = text.match(/\b(?:save|store|put|export)\s+(?:it|this|the file|the document)?\s*(?:to|in|inside|at)\s+([a-z ]{3,40})/i)
        || text.match(/\b(?:on|to|in|inside)\s+(desktop|desktoo|downloads?|documents?|docs|sunday workspace|mobile outputs)\b/i);
    const aliasLocation = getSafeLocationByAlias(locationPhrase?.[1] || text);
    const location = aliasLocation || defaultLocation;
    return {
        allowed: true,
        requiresApproval: false,
        blocked: false,
        requestedPath: location.path,
        location: {
            id: location.id,
            label: location.label,
            path: location.path
        }
    };
}

function enrichOutputMetadata(output = {}, location = null, format = null) {
    const filePath = output.filePath || output.file_path || '';
    const extension = path.extname(filePath).replace(/^\./, '').toLowerCase();
    const folder = path.dirname(filePath || '');
    const mimeType = output.mimeType || output.mime_type || '';
    return {
        ...output,
        folder,
        format: format || extension || null,
        openableOnMac: Boolean(filePath),
        previewAvailable: /^text\//.test(mimeType) || ['md', 'txt', 'html', 'rtf'].includes(extension),
        location: location ? {
            id: location.id,
            label: location.label,
            path: location.path
        } : null
    };
}

function getMobileTaskResult(task = {}) {
    const completeEvent = [...(task.events || [])].reverse().find((event) => event.type === 'task_complete');
    return completeEvent?.details || null;
}

function decorateMobileTask(task = {}) {
    const result = getMobileTaskResult(task);
    return {
        ...task,
        result,
        output: result?.output || null
    };
}

function extractFileName(input) {
    const text = normalizeCommandInput(input);
    const absolutePath = text.match(/(\/[^\n"']+\.(?:pdf|txt|md|docx?))/i);
    if (absolutePath) {
        return absolutePath[1].trim();
    }
    const quoted = text.match(/["']([^"']+\.(?:pdf|txt|md|docx?))["']/i);
    if (quoted) {
        return quoted[1].trim();
    }
    const extensionMatch = text.match(/([a-z0-9][a-z0-9 _().-]+\.(?:pdf|txt|md|docx?))/i);
    if (extensionMatch) {
        return extensionMatch[1].trim();
    }
    return null;
}

function responseTextFromAgentResult(result) {
    if (!result) {
        return '';
    }
    return result.response
        || result.content
        || result.message
        || result.answer
        || result.finalResponse
        || result.result?.finalResponse
        || result.result?.response
        || result.result?.content
        || result.result?.message
        || '';
}

function formatAgentResponse(result) {
    const response = responseTextFromAgentResult(result);
    return {
        text: response,
        agent: result?.agent || result?.route?.agent || null,
        model: result?.model || result?.route?.model || null,
        route: result?.route || null,
        raw: result
    };
}

function parseRenameChatIntent(input) {
    const text = normalizeCommandInput(input);
    const match = text.match(/^\s*(?:rename|name)\s+(?:this\s+)?(?:chat|thread|conversation)\s+(?:to|as)\s+["“”']?(.+?)["“”']?\.?\s*$/i);
    if (!match) return null;
    return match[1].replace(/^["“”']|["“”']$/g, '').trim().slice(0, 80);
}

function shouldAutoTitle(chat = {}) {
    const title = String(chat.title || '').trim();
    const context = chat.context || {};
    if (context.manualTitle) return false;
    if (!title) return true;
    return /^(new sunday thread|sunday command|new thread|untitled|mobile qa test)$/i.test(title)
        || Boolean(context.autoTitle);
}

function buildAutomaticChatTitle(input) {
    const text = normalizeCommandInput(input)
        .replace(/^(?:please|hey sunday|sunday|can you|could you)\s+/i, '')
        .replace(/[?.!]+$/g, '')
        .trim();
    if (/\bworkout\b/i.test(text)) return 'Workout Plan';
    if (/\bmobile outputs?\b/i.test(text)) return 'Mobile Output';
    if (/\bapproval\b/i.test(text)) return 'Approval Request';
    if (/\bstatus check|active tasks|what you are doing\b/i.test(text)) return 'Mobile Status';
    if (/\bremember\b/i.test(text)) return 'Memory Test';
    if (/\batlas|website|landing page\b/i.test(text)) return 'Atlas Website';
    if (/\bprism|deck|presentation|slides?\b/i.test(text)) return 'Prism Deck';
    return summarizeForTitle(text).replace(/\.$/, '');
}

function parseRememberIntent(input) {
    const text = normalizeCommandInput(input);
    if (/\bwhat\b.+\bremember\b|\bremember\b.+\bearlier\b|\bphrase\b.+\bremember/i.test(text)) return null;
    const match = text.match(/\bremember\s+(?:this\s+)?(?:mobile\s+test\s+phrase\s*:?\s*)?["“”']?(.+?)["“”']?\.?\s*$/i);
    if (!match) return null;
    const value = match[1].replace(/^["“”']|["“”']$/g, '').trim();
    return value ? value.slice(0, 240) : null;
}

function isRememberRecallIntent(input) {
    const text = normalizeCommandInput(input);
    return /\bwhat\b.+\b(?:phrase|thing|detail)\b.+\bremember\b/i.test(text)
        || /\bwhat\b.+\bremember\b.+\bearlier\b/i.test(text);
}

function parseCreatorCorrectionIntent(input) {
    const text = normalizeCommandInput(input);
    const patterns = [
        /\b(?:you|sunday)\s+(?:are|were|was|is)\s+(?:created|made|built|developed)\s+by\s+(.+?)\.?\s*$/i,
        /\b(?:created|made|built|developed)\s+by\s+(.+?)\.?\s*$/i
    ];
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (!match) continue;
        const creator = match[1]
            .replace(/^(?:no[, ]+|actually[, ]+|the\s+)?/i, '')
            .replace(/\b(?:from now on|remember that|please)\b/ig, '')
            .replace(/[.?!]+$/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        if (creator && creator.length <= 120 && !/\b(gemma|google|deepmind|openai|anthropic)\b/i.test(creator)) {
            return creator;
        }
    }
    return null;
}

function isCreatorQuestion(input) {
    const text = normalizeCommandInput(input);
    return /\bwho\s+(?:created|made|built|developed)\s+(?:you|sunday)\b/i.test(text)
        || /\bwho\s+(?:is|are)\s+your\s+(?:creator|creators|maker|makers|developer|developers)\b/i.test(text);
}

function isMobileStatusIntent(input) {
    return /\b(status check|connection state|what you are doing|show me what you are doing|current mobile connection|active tasks)\b/i.test(normalizeCommandInput(input));
}

function isMobileScreenAwareInput(input = '') {
    return /\b(screen|mac(?:'s)? screen|what am i looking at|what is happening here|what's happening here|what is going on|what's going on|fix this error|fix this|debug this|summarize this page|click that|press that)\b/i.test(normalizeCommandInput(input));
}

function isObservableDemoTaskIntent(input) {
    return /\b(small task|few steps|watch progress|watch the progress|takes a few steps)\b/i.test(normalizeCommandInput(input));
}

function isApprovalPreparationIntent(input) {
    const text = normalizeCommandInput(input);
    return /\b(request|ask)\s+approval\b/i.test(text)
        || /\bapproval\b.+\bbefore\s+(?:writing|creating|saving|doing)\b/i.test(text)
        || /\bprepare\s+to\b.+\bapproval\b/i.test(text);
}

function parseChatApprovalDecision(input = '') {
    const text = normalizeCommandInput(input).toLowerCase();
    if (/^(approve|approved|yes|yep|yeah|confirm|confirmed|allow|go ahead|do it|continue|proceed)\b/.test(text)) {
        return 'approve';
    }
    if (/^(deny|denied|no|nope|cancel|reject|stop|do not|don't|dont)\b/.test(text)) {
        return 'deny';
    }
    return null;
}

function isMobileOutputSaveRequest(input) {
    return /\bmobile outputs?\b/i.test(normalizeCommandInput(input));
}

function shouldForceConversationalAgent(input) {
    const text = normalizeCommandInput(input);
    if (wantsSavedOutput(text) || isCompositionSaveRequest(text)) return false;
    if (isMobileScreenAwareInput(text)) return false;
    if (isMobileDesktopControlInput(text)) return false;
    if (/\b(atlas|prism|dex)\b/i.test(text)) return false;
    return true;
}

function isMobileDesktopControlInput(input = '') {
    const text = normalizeCommandInput(input);
    return /^\s*(?:open|launch|show|find|search|click|type|move|delete|install|run|execute|close|quit|play|pause|resume|continue|next|skip|previous|download|get|visit|browse)\b/i.test(text)
        || /\b(?:music|song|track|apple music|player|app store|chat\s*gpt|chatgpt|safari|chrome|browser|finder|terminal|volume|brightness|screen)\b/i.test(text);
}

function buildFallbackEssay(input) {
    const topic = extractTopic(input);
    const title = titleFromTopic(topic);
    return `# ${title}\n\n${title} is an important subject because it affects daily life, future planning, and the choices people make as a society. A strong understanding of ${topic} helps us notice both the problems and the practical solutions around us.\n\nIn simple terms, ${topic} can be explained by looking at its causes, its impact, and the steps people can take to improve the situation. Awareness, responsible habits, and consistent action are usually the most effective starting points.\n\nTo conclude, ${topic} matters because small decisions can create a larger positive change over time. With clear thinking and steady effort, people can understand the issue better and work toward better outcomes.`;
}

function buildSavedDocumentPrompt(input) {
    const topic = extractTopic(input);
    const wordTarget = extractWordTarget(input);
    const artifact = /\bessay\b/i.test(input) ? 'essay' : /\bnotes?\b/i.test(input) ? 'notes' : 'report';
    return [
        `Write a complete ${artifact} on: ${topic}.`,
        `Target length: about ${wordTarget} words.`,
        'Return only the final document in Markdown.',
        'No acknowledgements, tool messages, or follow-up questions.',
        'Use a strong title, clear sections, specific explanations, and a useful conclusion.',
        'This is a document-writing task.'
    ].join('\n');
}

function isLowValueSavedContent(content, input) {
    const text = String(content || '').trim();
    const wordTarget = extractWordTarget(input);
    const minimumWords = Math.max(90, Math.min(420, Math.floor(wordTarget * 0.35)));
    if (countWords(text) < minimumWords) {
        return true;
    }
    if (/^(?:#\s*)?[a-z0-9 ._-]{1,40}$/i.test(text)) {
        return true;
    }
    return /\b(nora saved|saved that to memory|i(?:'|’)ll remember|i have stored|memory saved)\b/i.test(text);
}

function buildFallbackReport(input) {
    const topic = extractTopic(input);
    const title = titleFromTopic(topic);
    const wordTarget = extractWordTarget(input);
    const lowerTopic = topic.toLowerCase();
    const isAi = /\b(ai|artificial intelligence)\b/i.test(topic);
    const displayTopic = isAi ? 'artificial intelligence' : lowerTopic;
    const paragraphs = [
        `# Detailed Report on ${title}`,
        '',
        '## Executive Summary',
        `${title} is one of the most important subjects in the modern world because it affects how people learn, work, communicate, solve problems, and make decisions. A strong report on ${displayTopic} must look beyond simple definitions and explain the practical value, the risks, the responsibilities, and the future direction of the field. The main idea is that ${displayTopic} is not useful only because it is advanced, but because it can help people complete real tasks faster, understand information more clearly, and build better systems when it is used carefully.`,
        '',
        '## Meaning And Background',
        isAi
            ? 'Artificial intelligence means the ability of computer systems to perform tasks that usually require human intelligence, such as understanding language, recognizing patterns, making predictions, planning actions, and learning from data. Earlier computer programs followed fixed instructions, but modern AI systems can analyze large amounts of information and produce flexible responses. This shift has made AI useful in education, healthcare, business, coding, design, research, transportation, security, and personal productivity.'
            : `${title} can be understood by studying its background, current use, and long-term effect on people and institutions. Every major subject develops because society has a need, technology creates new possibilities, and people search for better ways to solve old problems. In that sense, ${displayTopic} is important because it connects practical needs with changing tools, habits, and expectations.`,
        '',
        '## Current Importance',
        `${title} matters today because speed and information quality have become major advantages. People are surrounded by data, documents, messages, choices, and responsibilities. A useful system related to ${displayTopic} should reduce confusion, organize information, and help people act with more confidence. In schools, it can support learning and revision. In offices, it can improve planning and documentation. In personal life, it can help people manage time, remember important details, and complete routine tasks with less effort.`,
        '',
        '## Benefits',
        `The first major benefit of ${displayTopic} is productivity. When repetitive work is handled automatically, people can spend more attention on judgment, creativity, and strategy. The second benefit is accessibility. Good tools can explain difficult ideas in simple language, translate information, summarize long material, and help users who need extra support. The third benefit is consistency. Systems can follow checklists, maintain records, and reduce the chance of forgetting important steps. These benefits are especially powerful when technology supports the user instead of replacing the user completely.`,
        '',
        '## Risks And Limitations',
        `At the same time, ${displayTopic} has limitations that must be taken seriously. Any system can make mistakes, misunderstand context, or produce incomplete information. If users trust results blindly, small errors can become serious problems. Privacy is another major concern because personal data, files, and conversations must be protected. There is also a risk of dependency, where people stop practicing their own thinking because a tool gives quick answers. Responsible use means checking important results, keeping sensitive data safe, and understanding when human judgment is still necessary.`,
        '',
        '## Responsible Use',
        `Responsible use of ${displayTopic} requires clear rules. The user should know what the system can do, what it cannot do, and when it needs permission. Safe systems should ask before destructive actions, explain failures clearly, and keep logs for important decisions. They should also respect local control where possible, especially when working with personal files or private tasks. The best version of ${displayTopic} is not the loudest or most complex version, but the one that is reliable, transparent, and helpful in everyday life.`,
        '',
        '## Impact On Work And Education',
        `In work, ${displayTopic} can change how people create documents, write code, prepare presentations, search information, and manage projects. It can act like a strong assistant that drafts first versions, checks details, and keeps progress visible. In education, it can help students understand topics, practice questions, and create summaries from textbooks or PDFs. However, the goal should be learning with support, not copying without understanding. When used properly, it can make learning more personal and make work more efficient.`,
        '',
        '## Future Outlook',
        `The future of ${displayTopic} will likely focus on personalization, reliability, and better integration with daily tools. People will expect systems that remember preferences, understand context, work across devices, and complete tasks without constant manual setup. The most successful systems will be calm, fast, secure, and easy to interrupt. They will not simply answer questions; they will help users move from intention to finished output, whether that means writing a report, summarizing a file, opening an app, or preparing a project folder.`,
        '',
        '## Conclusion',
        `${title} is powerful because it can turn complex work into manageable steps. Its value depends on how carefully it is designed and how responsibly it is used. The best approach is balanced: use the technology to save time and improve understanding, but keep human judgment, privacy, and verification at the center. If these principles are followed, ${displayTopic} can become a practical partner for learning, working, creating, and solving real problems.`
    ];

    const extensionParagraphs = [
        `Another important point is trust. A useful ${displayTopic} system should not hide uncertainty. If it cannot find a file, complete a task, or verify a fact, it should say so clearly and offer the next best option. This makes the system feel dependable because the user knows what happened and what can be done next.`,
        `Personalization also matters. A general tool can answer questions, but a personal assistant becomes more useful when it understands the user’s goals, preferred style, common files, repeated tasks, and important context. This kind of memory must be handled carefully, with controls to view, edit, delete, and correct stored information.`,
        `Finally, the quality of output matters more than the appearance of intelligence. A short answer is useful when the user asks a simple question, but a saved report should be complete, structured, and worth opening later. Good systems must adapt their depth to the task instead of using the same response style every time.`
    ];

    let document = paragraphs.join('\n');
    let index = 0;
    while (countWords(document) < Math.floor(wordTarget * 0.85) && index < 9) {
        document += `\n\n${extensionParagraphs[index % extensionParagraphs.length]}`;
        index += 1;
    }
    return document;
}

function buildExtractiveSummary(sourceName, sourcePath, content) {
    const clean = String(content || '').replace(/\s+/g, ' ').trim();
    const sentences = clean
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => sentence.trim())
        .filter(Boolean);
    const summarySentences = sentences.slice(0, 6);
    const summary = summarySentences.join(' ') || clean.slice(0, 1200) || 'No readable text was extracted from this file.';
    const wordCount = clean ? clean.split(/\s+/).length : 0;
    return [
        `# Summary Report: ${sourceName}`,
        '',
        `Source: ${sourcePath}`,
        `Created: ${nowIso()}`,
        '',
        '## Brief Summary',
        summary,
        '',
        '## File Notes',
        `- Extracted word count: ${wordCount}`,
        '- Summary mode: local extractive summary',
        '- Saved by: SUNDAY Mobile Companion'
    ].join('\n');
}

function execFileAsync(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        execFile(command, args, options, (error, stdout, stderr) => {
            if (error) {
                reject(Object.assign(error, { stderr }));
                return;
            }
            resolve({ stdout, stderr });
        });
    });
}

async function extractPdfText(filePath) {
    try {
        const result = await execFileAsync('pdftotext', [filePath, '-'], {
            timeout: 12000,
            maxBuffer: 10 * 1024 * 1024
        });
        return {
            success: true,
            text: result.stdout
        };
    } catch (err) {
        return {
            success: false,
            error: 'PDF text extraction needs pdftotext/poppler on this Mac, or a selectable-text PDF reader fallback.',
            details: err.message
        };
    }
}

function classifyUpload({ fileName = '', mimeType = '' } = {}) {
    const extension = path.extname(fileName || '').toLowerCase();
    const type = String(mimeType || '').toLowerCase();
    if (type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(extension)) {
        return 'image';
    }
    if (type === 'application/pdf' || extension === '.pdf') {
        return 'pdf';
    }
    if (type.startsWith('text/') || ['.txt', '.md', '.csv', '.json'].includes(extension)) {
        return 'text';
    }
    return 'file';
}

function clampAttachmentText(text = '', limit = 12000) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    return clean.length > limit ? `${clean.slice(0, limit)}...` : clean;
}

function buildAttachmentSummary({ fileName, kind, text = '', vision = '' } = {}) {
    if (kind === 'image') {
        const description = String(vision || '').trim();
        return description
            ? `I can see this image: ${description}`
            : `I received ${fileName}. I saved it in this chat, but I could not get a reliable visual summary from the local vision model yet. You can still ask me to open it on the Mac or describe what you want checked.`;
    }

    if (text) {
        const summary = buildExtractiveSummary(fileName, fileName, text)
            .split('\n')
            .filter((line) => !/^# |^Source:|^Created:|^## File Notes|^- /.test(line))
            .join('\n')
            .replace(/## Brief Summary/i, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
        return `I read ${fileName}.\n\n${summary}\n\nYou can ask follow-up questions about it, or say "teach me these questions properly" and I will use ChatGPT on your Mac for a full teaching mode answer.`;
    }

    return `I saved ${fileName} in this chat, but I could not extract readable text from it yet.`;
}

function wantsAttachmentFollowUp(input = '') {
    return /\b(this|that|these|those|it|image|photo|picture|pdf|document|file|question|questions|summari[sz]e|explain|teach|solve|answer|what is in|what's in)\b/i.test(normalizeCommandInput(input));
}

function wantsTeachingMode(input = '') {
    return /\b(teach|teaching|explain properly|explain fully|solve|step by step|maths?|questions?|answers?|practice)\b/i.test(normalizeCommandInput(input));
}

function buildAttachmentPrompt(input, attachment = {}) {
    const text = clampAttachmentText(attachment.extractedText || attachment.summary || '', 14000);
    return [
        `The user is asking about an uploaded ${attachment.kind || 'file'} named "${attachment.fileName}".`,
        attachment.summary ? `Known summary: ${attachment.summary}` : '',
        text ? `Extracted content:\n${text}` : '',
        `User question: ${input}`,
        'Answer using only the uploaded file/image context when possible. If something is not visible or not present, say so clearly.'
    ].filter(Boolean).join('\n\n');
}

function buildChatGptTeachingPrompt(input, attachment = {}) {
    const text = clampAttachmentText(attachment.extractedText || attachment.summary || '', 15000);
    return [
        'You are teaching from the uploaded study material. Give a clear, step-by-step teaching answer.',
        'For maths questions: identify each question, explain the concept, solve carefully, show steps, and add a short check or tip.',
        `Uploaded file: ${attachment.fileName}`,
        text ? `Material:\n${text}` : `Available summary:\n${attachment.summary || 'No readable text was extracted.'}`,
        `Student request: ${input}`
    ].join('\n\n');
}

async function selectInstalledVisionModel() {
    try {
        const models = await ollamaClient.listModels();
        const names = models.map((model) => model.name || model.model).filter(Boolean);
        return names.find((name) => /^gemma3(?::|$)/i.test(name))
            || names.find((name) => /llava|bakllava|moondream|minicpm-v/i.test(name))
            || 'gemma3:4b';
    } catch {
        return 'gemma3:4b';
    }
}

async function readTextLikeFile(filePath) {
    const extension = path.extname(filePath).toLowerCase();
    if (extension === '.pdf') {
        return extractPdfText(filePath);
    }

    if (!['.txt', '.md', '.csv', '.json', '.js', '.ts', '.jsx', '.tsx', '.html', '.css'].includes(extension)) {
        return {
            success: false,
            error: `I can find ${path.basename(filePath)}, but V3 can only extract text directly from PDF/text-like files right now.`
        };
    }

    try {
        return {
            success: true,
            text: fs.readFileSync(filePath, 'utf8')
        };
    } catch (err) {
        return {
            success: false,
            error: err.message
        };
    }
}

function summarizeForTitle(input = '') {
    const clean = normalizeCommandInput(input).replace(/\s+/g, ' ');
    if (!clean) {
        return 'New SUNDAY thread';
    }
    const trimmed = clean.replace(/[.?!]+$/g, '').slice(0, 48);
    return trimmed.length < clean.length ? `${trimmed}...` : trimmed;
}

function normalizeChatStatus(value = 'active') {
    return ['active', 'archived', 'deleted'].includes(value) ? value : 'active';
}

function parseJsonColumn(value, fallback = null) {
    return safeJsonParse(value, fallback);
}

function decorateConversation(row = {}) {
    return {
        chatId: row.chat_id,
        deviceId: row.device_id,
        title: row.title,
        summary: row.summary,
        status: normalizeChatStatus(row.status),
        pinned: Boolean(row.pinned),
        archived: row.status === 'archived',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastMessageAt: row.last_message_at,
        context: parseJsonColumn(row.context_json, {})
    };
}

function decorateMessage(row = {}) {
    return {
        messageId: row.message_id,
        chatId: row.chat_id,
        role: row.role,
        content: row.content,
        status: row.status,
        taskId: row.task_id,
        metadata: parseJsonColumn(row.metadata_json, {}),
        createdAt: row.created_at
    };
}

function decorateLiveEvent(row = {}) {
    return {
        sequence: row.sequence,
        type: row.type,
        chatId: row.chat_id,
        messageId: row.message_id,
        taskId: row.task_id,
        agent: row.agent,
        workflow: row.workflow,
        phase: row.phase,
        status: row.status,
        content: row.content,
        payload: parseJsonColumn(row.payload_json, {}),
        createdAt: row.created_at
    };
}

function decorateArtifact(row = {}) {
    return {
        artifactId: row.artifact_id,
        chatId: row.chat_id,
        taskId: row.task_id,
        workflow: row.workflow,
        kind: row.kind,
        fileName: row.file_name,
        filePath: row.file_path,
        mimeType: row.mime_type,
        previewPath: row.preview_path,
        metadata: parseJsonColumn(row.metadata_json, {}),
        createdAt: row.created_at,
        previewAvailable: Boolean(row.preview_path || row.file_path)
    };
}

function inferAgentName(details = {}, task = {}) {
    return String(details.agent || details.route?.agent || details.result?.agent || task.metadata?.agent || '').toLowerCase() || null;
}

function inferWorkflowName(details = {}, task = {}) {
    return String(details.workflow || details.result?.workflow || details.project?.workflow || task.metadata?.workflow || '').toLowerCase() || null;
}

function inferPhase(details = {}, event = {}) {
    return details.phase || details.state || event.type || null;
}

class MobileCompanion {
    constructor() {
        this.schemaReady = null;
        this.liveSubscribers = new Set();
        this.progressUnsubscribe = typeof progressStream.subscribe === 'function'
            ? progressStream.subscribe((record) => {
                this.recordProgressEvent(record).catch((err) => {
                    actionLogger.logError(err, { source: 'mobileCompanion.recordProgressEvent' });
                });
            })
            : null;
    }

    async ensureSchema() {
        if (this.schemaReady) {
            return this.schemaReady;
        }

        this.schemaReady = (async () => {
            ensureDir(MOBILE_OUTPUT_DIR);
            ensureDir(MOBILE_UPLOAD_DIR);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_pairing_codes (
                code TEXT PRIMARY KEY,
                expires_at TEXT NOT NULL,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                used_at TEXT
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_devices (
                device_id TEXT PRIMARY KEY,
                name TEXT,
                user_name TEXT,
                platform TEXT,
                token_hash TEXT NOT NULL,
                paired_at TEXT DEFAULT CURRENT_TIMESTAMP,
                last_seen_at TEXT,
                revoked_at TEXT
            )`);
            if (!(await columnExists('mobile_devices', 'user_name'))) {
                await runAsync('ALTER TABLE mobile_devices ADD COLUMN user_name TEXT');
            }
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_commands (
                command_id TEXT PRIMARY KEY,
                device_id TEXT,
                input TEXT NOT NULL,
                status TEXT NOT NULL,
                task_id TEXT,
                response_json TEXT,
                output_id TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                completed_at TEXT
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_outputs (
                output_id TEXT PRIMARY KEY,
                command_id TEXT,
                file_name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                mime_type TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_approvals (
                approval_id TEXT PRIMARY KEY,
                device_id TEXT,
                action TEXT NOT NULL,
                risk_level TEXT DEFAULT 'ask_first',
                target TEXT,
                agent TEXT,
                details_json TEXT,
                status TEXT DEFAULT 'pending',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                decided_at TEXT
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_uploads (
                upload_id TEXT PRIMARY KEY,
                device_id TEXT,
                chat_id TEXT,
                file_name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                mime_type TEXT,
                kind TEXT,
                summary TEXT,
                extracted_text TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            if (!(await columnExists('mobile_uploads', 'chat_id'))) {
                await runAsync('ALTER TABLE mobile_uploads ADD COLUMN chat_id TEXT');
            }
            if (!(await columnExists('mobile_uploads', 'kind'))) {
                await runAsync('ALTER TABLE mobile_uploads ADD COLUMN kind TEXT');
            }
            if (!(await columnExists('mobile_uploads', 'summary'))) {
                await runAsync('ALTER TABLE mobile_uploads ADD COLUMN summary TEXT');
            }
            if (!(await columnExists('mobile_uploads', 'extracted_text'))) {
                await runAsync('ALTER TABLE mobile_uploads ADD COLUMN extracted_text TEXT');
            }
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_inbox (
                inbox_id TEXT PRIMARY KEY,
                device_id TEXT,
                input TEXT NOT NULL,
                status TEXT DEFAULT 'queued',
                task_id TEXT,
                result_json TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                synced_at TEXT,
                completed_at TEXT
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_conversations (
                chat_id TEXT PRIMARY KEY,
                device_id TEXT,
                title TEXT NOT NULL,
                summary TEXT,
                status TEXT DEFAULT 'active',
                pinned INTEGER DEFAULT 0,
                context_json TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                last_message_at TEXT
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_messages (
                message_id TEXT PRIMARY KEY,
                chat_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                status TEXT DEFAULT 'sent',
                task_id TEXT,
                metadata_json TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_live_events (
                sequence INTEGER PRIMARY KEY AUTOINCREMENT,
                type TEXT NOT NULL,
                chat_id TEXT,
                message_id TEXT,
                task_id TEXT,
                agent TEXT,
                workflow TEXT,
                phase TEXT,
                status TEXT,
                content TEXT,
                payload_json TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_workflow_artifacts (
                artifact_id TEXT PRIMARY KEY,
                chat_id TEXT,
                task_id TEXT,
                workflow TEXT,
                kind TEXT,
                file_name TEXT,
                file_path TEXT,
                mime_type TEXT,
                preview_path TEXT,
                metadata_json TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            )`);
            await runAsync(`CREATE TABLE IF NOT EXISTS mobile_suggestions (
                suggestion_id TEXT PRIMARY KEY,
                device_id TEXT,
                chat_id TEXT,
                label TEXT NOT NULL,
                command TEXT NOT NULL,
                reason TEXT,
                rank INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                dismissed_at TEXT
            )`);
            await runAsync('CREATE INDEX IF NOT EXISTS idx_mobile_conversations_status ON mobile_conversations(status, pinned, updated_at)');
            await runAsync('CREATE INDEX IF NOT EXISTS idx_mobile_messages_chat ON mobile_messages(chat_id, created_at)');
            await runAsync('CREATE INDEX IF NOT EXISTS idx_mobile_live_events_sequence ON mobile_live_events(sequence)');
            await runAsync('CREATE INDEX IF NOT EXISTS idx_mobile_live_events_task ON mobile_live_events(task_id)');
            await runAsync('CREATE INDEX IF NOT EXISTS idx_mobile_artifacts_chat ON mobile_workflow_artifacts(chat_id, created_at)');
        })();

        return this.schemaReady;
    }

    async createPairingCode(req = null) {
        await this.ensureSchema();
        const code = String(crypto.randomInt(100000, 999999));
        const expiresAt = new Date(Date.now() + PAIRING_TTL_MS).toISOString();
        await runAsync(
            'INSERT OR REPLACE INTO mobile_pairing_codes (code, expires_at, created_at, used_at) VALUES (?, ?, ?, NULL)',
            [code, expiresAt, nowIso()]
        );

        const serverUrls = buildMobileServerUrls(req);
        const serverUrl = serverUrls.preferred;
        return {
            success: true,
            code,
            expiresAt,
            ttlSeconds: Math.floor(PAIRING_TTL_MS / 1000),
            serverUrl,
            serverUrls,
            remoteReady: Boolean(serverUrls.tailscale),
            pairingUrl: `sunday://pair?server=${encodeURIComponent(serverUrl)}&code=${code}`,
            qrPayload: `sunday://pair?server=${encodeURIComponent(serverUrl)}&code=${code}`
        };
    }

    async pairDevice({ code, name = 'Mobile Device', userName = null, platform = 'unknown' }) {
        await this.ensureSchema();
        const requestedCode = String(code || '').trim();
        const isPermanentCode = Boolean(PERMANENT_MOBILE_CODE) && requestedCode === PERMANENT_MOBILE_CODE;
        const pairing = isPermanentCode
            ? null
            : await getAsync(
                'SELECT * FROM mobile_pairing_codes WHERE code = ?',
                [requestedCode]
            );

        if (!isPermanentCode && (!pairing || pairing.used_at)) {
            return { success: false, error: 'Pairing code is invalid or already used.' };
        }

        if (!isPermanentCode && new Date(pairing.expires_at).getTime() < Date.now()) {
            return { success: false, error: 'Pairing code expired. Generate a new code on the desktop.' };
        }

        const deviceId = randomId('mobile_device');
        const token = crypto.randomBytes(32).toString('hex');
        const pairedAt = nowIso();
        await runAsync(
            `INSERT INTO mobile_devices (device_id, name, user_name, platform, token_hash, paired_at, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [deviceId, name, userName, platform, sha256(token), pairedAt, pairedAt]
        );
        if (!isPermanentCode) {
            await runAsync('UPDATE mobile_pairing_codes SET used_at = ? WHERE code = ?', [pairedAt, pairing.code]);
        }

        actionLogger.logAction('mobile_device_paired', { deviceId, name, userName, platform, permanentCode: isPermanentCode }, 'success');
        return {
            success: true,
            deviceId,
            token,
            name,
            userName,
            platform,
            pairedAt,
            codeType: isPermanentCode ? 'permanent' : 'temporary',
            authHeader: `Bearer ${deviceId}:${token}`
        };
    }

    extractAuth(req) {
        const authorization = String(req.headers.authorization || '');
        const headerMatch = authorization.match(AUTH_HEADER_RE);
        const bearer = headerMatch ? headerMatch[1] : '';
        const [bearerDeviceId, bearerToken] = bearer.includes(':') ? bearer.split(':') : [];
        return {
            deviceId: req.headers['x-mobile-device-id'] || bearerDeviceId,
            token: req.headers['x-mobile-token'] || bearerToken
        };
    }

    async authenticateRequest(req) {
        await this.ensureSchema();
        const { deviceId, token } = this.extractAuth(req);
        if (!deviceId || !token) {
            return { success: false, status: 401, error: 'Mobile device token is required.' };
        }

        const device = await getAsync('SELECT * FROM mobile_devices WHERE device_id = ?', [deviceId]);
        if (!device || device.revoked_at) {
            return { success: false, status: 403, error: 'Mobile device is not trusted or was revoked.' };
        }

        if (device.token_hash !== sha256(token)) {
            return { success: false, status: 403, error: 'Mobile token did not match this device.' };
        }

        await runAsync('UPDATE mobile_devices SET last_seen_at = ? WHERE device_id = ?', [nowIso(), deviceId]);
        return {
            success: true,
            device: {
                deviceId: device.device_id,
                name: device.name,
                userName: device.user_name,
                platform: device.platform,
                pairedAt: device.paired_at,
                lastSeenAt: nowIso()
            }
        };
    }

    async listDevices() {
        await this.ensureSchema();
        const remoteAccess = await this.getRemoteAccessStatus();
        const devices = await allAsync(
            `SELECT device_id, name, user_name, platform, paired_at, last_seen_at, revoked_at
             FROM mobile_devices
             ORDER BY paired_at DESC`
        );
        return {
            success: true,
            devices: devices.map((device) => ({
                deviceId: device.device_id,
                name: device.name,
                userName: device.user_name,
                platform: device.platform,
                pairedAt: device.paired_at,
                lastSeenAt: device.last_seen_at,
                revokedAt: device.revoked_at,
                trusted: !device.revoked_at,
                remoteAccessEnabled: Boolean(remoteAccess.enabled && !device.revoked_at)
            }))
        };
    }

    async revokeDevice(deviceId) {
        await this.ensureSchema();
        const result = await runAsync(
            'UPDATE mobile_devices SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL',
            [nowIso(), deviceId]
        );
        return {
            success: result.changes > 0,
            revoked: result.changes > 0,
            message: result.changes > 0 ? 'Device revoked.' : 'Device was not found or already revoked.'
        };
    }

    async renameDevice(deviceId, { name, userName } = {}) {
        await this.ensureSchema();
        const fields = [];
        const params = [];
        if (name) {
            fields.push('name = ?');
            params.push(name);
        }
        if (userName) {
            fields.push('user_name = ?');
            params.push(userName);
        }
        if (fields.length === 0) {
            return { success: false, error: 'No device name fields provided.' };
        }
        params.push(deviceId);
        const result = await runAsync(`UPDATE mobile_devices SET ${fields.join(', ')} WHERE device_id = ?`, params);
        return { success: result.changes > 0, renamed: result.changes > 0 };
    }

    async createCommand(deviceId, input, status = 'received') {
        await this.ensureSchema();
        const commandId = randomId('mobile_command');
        await runAsync(
            `INSERT INTO mobile_commands (command_id, device_id, input, status, created_at)
             VALUES (?, ?, ?, ?, ?)`,
            [commandId, deviceId, normalizeCommandInput(input), status, nowIso()]
        );
        return commandId;
    }

    async updateCommand(commandId, fields = {}) {
        const allowed = ['status', 'task_id', 'response_json', 'output_id', 'completed_at'];
        const entries = Object.entries(fields).filter(([key, value]) => allowed.includes(key) && value !== undefined);
        if (entries.length === 0) {
            return { success: true };
        }

        const setClause = entries.map(([key]) => `${key} = ?`).join(', ');
        const params = entries.map(([, value]) => typeof value === 'object' ? JSON.stringify(value) : value);
        params.push(commandId);
        await runAsync(`UPDATE mobile_commands SET ${setClause} WHERE command_id = ?`, params);
        return { success: true };
    }

    async createConversation({ deviceId = null, title = 'New SUNDAY thread', context = {} } = {}) {
        await this.ensureSchema();
        const chatId = randomId('mobile_chat');
        const createdAt = nowIso();
        await runAsync(
            `INSERT INTO mobile_conversations (chat_id, device_id, title, status, pinned, context_json, created_at, updated_at, last_message_at)
             VALUES (?, ?, ?, 'active', 0, ?, ?, ?, ?)`,
            [chatId, deviceId, title, JSON.stringify(context || {}), createdAt, createdAt, createdAt]
        );
        const chat = await this.getConversation(chatId);
        await this.createLiveEvent({
            type: 'chat.created',
            chatId,
            status: 'active',
            content: title,
            payload: { chat }
        });
        return { success: true, chat };
    }

    async getConversation(chatId) {
        await this.ensureSchema();
        const row = await getAsync('SELECT * FROM mobile_conversations WHERE chat_id = ?', [chatId]);
        return row ? decorateConversation(row) : null;
    }

    async listConversations({ deviceId = null, includeArchived = false, limit = 40 } = {}) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT * FROM mobile_conversations
             WHERE status != 'deleted'
               AND (? = 1 OR status != 'archived')
               AND (? IS NULL OR device_id IS NULL OR device_id = ?)
             ORDER BY pinned DESC, COALESCE(last_message_at, updated_at, created_at) DESC
             LIMIT ?`,
            [includeArchived ? 1 : 0, deviceId, deviceId, Math.max(1, Math.min(Number(limit) || 40, 100))]
        );
        return { success: true, chats: rows.map(decorateConversation) };
    }

    async updateConversation(chatId, fields = {}) {
        await this.ensureSchema();
        const allowed = ['title', 'summary', 'status', 'pinned', 'context_json', 'last_message_at'];
        const entries = Object.entries(fields)
            .map(([key, value]) => [key === 'context' ? 'context_json' : key, value])
            .filter(([key, value]) => allowed.includes(key) && value !== undefined);
        if (entries.length === 0) {
            return { success: true, chat: await this.getConversation(chatId) };
        }
        entries.push(['updated_at', nowIso()]);
        const params = entries.map(([key, value]) => {
            if (key === 'context_json' && typeof value !== 'string') {
                return JSON.stringify(value || {});
            }
            if (key === 'pinned') {
                return value ? 1 : 0;
            }
            if (key === 'status') {
                return normalizeChatStatus(value);
            }
            return value;
        });
        params.push(chatId);
        await runAsync(
            `UPDATE mobile_conversations SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE chat_id = ?`,
            params
        );
        const chat = await this.getConversation(chatId);
        await this.createLiveEvent({
            type: 'chat.updated',
            chatId,
            status: chat?.status || null,
            content: chat?.title || '',
            payload: { chat }
        });
        return { success: true, chat };
    }

    async archiveConversation(chatId) {
        return this.updateConversation(chatId, { status: 'archived' });
    }

    async pinConversation(chatId, pinned = true) {
        return this.updateConversation(chatId, { pinned: Boolean(pinned) });
    }

    async deleteConversation(chatId) {
        return this.updateConversation(chatId, { status: 'deleted' });
    }

    async addMessage({ chatId, role, content, status = 'sent', taskId = null, metadata = {} }) {
        await this.ensureSchema();
        const messageId = randomId('mobile_message');
        const createdAt = nowIso();
        await runAsync(
            `INSERT INTO mobile_messages (message_id, chat_id, role, content, status, task_id, metadata_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [messageId, chatId, role, String(content || ''), status, taskId, JSON.stringify(metadata || {}), createdAt]
        );
        await this.updateConversation(chatId, { last_message_at: createdAt });
        const message = await this.getMessage(messageId);
        await this.createLiveEvent({
            type: `message.${role}`,
            chatId,
            messageId,
            taskId,
            status,
            content,
            payload: { message }
        });
        return { success: true, message };
    }

    async getMessage(messageId) {
        await this.ensureSchema();
        const row = await getAsync('SELECT * FROM mobile_messages WHERE message_id = ?', [messageId]);
        return row ? decorateMessage(row) : null;
    }

    async updateMessage(messageId, fields = {}) {
        await this.ensureSchema();
        const allowed = ['content', 'status', 'task_id', 'metadata_json'];
        const entries = Object.entries(fields)
            .map(([key, value]) => [key === 'metadata' ? 'metadata_json' : key, value])
            .filter(([key, value]) => allowed.includes(key) && value !== undefined);
        if (entries.length === 0) {
            return { success: true, message: await this.getMessage(messageId) };
        }
        const params = entries.map(([key, value]) => {
            if (key === 'metadata_json' && typeof value !== 'string') {
                return JSON.stringify(value || {});
            }
            return value;
        });
        params.push(messageId);
        await runAsync(`UPDATE mobile_messages SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE message_id = ?`, params);
        const message = await this.getMessage(messageId);
        if (message?.chatId) {
            await this.createLiveEvent({
                type: 'message.updated',
                chatId: message.chatId,
                messageId,
                taskId: message.taskId,
                status: message.status,
                content: message.content,
                payload: { message }
            });
        }
        return { success: true, message };
    }

    async listMessages(chatId, { limit = 80 } = {}) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT * FROM mobile_messages
             WHERE chat_id = ?
             ORDER BY created_at ASC
             LIMIT ?`,
            [chatId, Math.max(1, Math.min(Number(limit) || 80, 200))]
        );
        return { success: true, messages: rows.map(decorateMessage) };
    }

    async findLatestRememberedValue(chatId) {
        const messages = await this.listMessages(chatId, { limit: 200 });
        const remembered = [...messages.messages]
            .reverse()
            .filter((message) => message.role === 'user')
            .map((message) => parseRememberIntent(message.content))
            .find(Boolean);
        return remembered || null;
    }

    async completeNativeChatIntent({ device, chat, userMessage, content, metadata = {}, eventType = 'mobile.intent.completed' }) {
        const assistantMessage = (await this.addMessage({
            chatId: chat.chatId,
            role: 'assistant',
            content,
            status: 'completed',
            metadata: {
                source: 'mobile_native',
                ...metadata
            }
        })).message;
        await this.createLiveEvent({
            type: eventType,
            chatId: chat.chatId,
            messageId: assistantMessage.messageId,
            agent: 'mobile',
            status: 'completed',
            content,
            payload: {
                chat: await this.getConversation(chat.chatId),
                userMessage,
                assistantMessage,
                deviceId: device?.deviceId || null
            }
        });
        return {
            success: true,
            chat: await this.getConversation(chat.chatId),
            userMessage,
            assistantMessage,
            command: {
                success: true,
                accepted: false,
                status: 'completed',
                response: { text: content, agent: 'mobile' },
                native: true
            }
        };
    }

    async handleNativeChatIntent({ device, chat, userMessage, input }) {
        const approvalDecision = parseChatApprovalDecision(input);
        if (approvalDecision) {
            const approval = await this.findLatestPendingChatApproval({
                deviceId: device.deviceId,
                chatId: chat.chatId
            });
            if (approval) {
                const decided = await this.decideApproval(approval.approvalId, approvalDecision);
                const statusText = approvalDecision === 'approve' ? 'Approved' : 'Denied';
                const target = approval.target || approval.action || 'that action';
                return this.completeNativeChatIntent({
                    device,
                    chat,
                    userMessage,
                    content: decided.success
                        ? `${statusText}. I handled the approval for: ${target}.`
                        : `I tried to ${approvalDecision} that approval, but it was already gone or unavailable.`,
                    metadata: {
                        intent: 'chat_approval_decision',
                        approvalId: approval.approvalId,
                        decision: approvalDecision,
                        result: decided
                    },
                    eventType: 'approval.decided'
                });
            }
        }

        const creatorCorrection = parseCreatorCorrectionIntent(input);
        if (creatorCorrection) {
            await this.setSetting('identity.creator', creatorCorrection);
            const nextContext = {
                ...(chat.context || {}),
                mobileIdentity: {
                    ...((chat.context || {}).mobileIdentity || {}),
                    creator: creatorCorrection,
                    updatedAt: nowIso(),
                    sourceMessageId: userMessage.messageId
                }
            };
            const updated = await this.updateConversation(chat.chatId, { context: nextContext });
            return this.completeNativeChatIntent({
                device,
                chat: updated.chat || chat,
                userMessage,
                content: `Got it. SUNDAY was created by ${creatorCorrection}. I will use that as my identity from now on.`,
                metadata: { intent: 'identity_creator_saved', creator: creatorCorrection },
                eventType: 'identity.updated'
            });
        }

        if (isCreatorQuestion(input)) {
            const creator = await this.getSetting('identity.creator', 'Chandan and Lavanya');
            return this.completeNativeChatIntent({
                device,
                chat,
                userMessage,
                content: `I was created by ${creator}.`,
                metadata: { intent: 'identity_creator_recalled', creator },
                eventType: 'identity.recalled'
            });
        }

        const renameTitle = parseRenameChatIntent(input);
        if (renameTitle) {
            const updated = await this.updateConversation(chat.chatId, {
                title: renameTitle,
                context: {
                    ...(chat.context || {}),
                    manualTitle: true,
                    autoTitle: false
                }
            });
            return this.completeNativeChatIntent({
                device,
                chat: updated.chat || chat,
                userMessage,
                content: `Renamed this chat to "${renameTitle}".`,
                metadata: { intent: 'rename_chat', title: renameTitle },
                eventType: 'chat.renamed'
            });
        }

        const remembered = parseRememberIntent(input);
        if (remembered) {
            const nextContext = {
                ...(chat.context || {}),
                mobileMemory: {
                    value: remembered,
                    updatedAt: nowIso(),
                    sourceMessageId: userMessage.messageId
                }
            };
            const updated = await this.updateConversation(chat.chatId, { context: nextContext });
            return this.completeNativeChatIntent({
                device,
                chat: updated.chat || chat,
                userMessage,
                content: `Saved that in this mobile thread: "${remembered}".`,
                metadata: { intent: 'remember_in_chat', remembered },
                eventType: 'memory.saved'
            });
        }

        if (isRememberRecallIntent(input)) {
            const value = chat.context?.mobileMemory?.value || await this.findLatestRememberedValue(chat.chatId);
            const content = value
                ? `You asked me to remember: "${value}". Persistent chat is useful here because the phone can continue the same SUNDAY workflow without losing the thread, task links, approvals, and project context.`
                : 'I do not see a remembered phrase in this mobile thread yet.';
            return this.completeNativeChatIntent({
                device,
                chat,
                userMessage,
                content,
                metadata: { intent: 'recall_chat_memory', remembered: value },
                eventType: 'memory.recalled'
            });
        }

        if (isMobileStatusIntent(input)) {
            const [tasks, approvals, outputs, desktopAutomation] = await Promise.all([
                this.listTasks({ limit: 8 }),
                this.listApprovals(device.deviceId),
                this.listOutputs(5),
                macTool.checkDesktopAutomationReadiness().catch((error) => ({
                    ready: false,
                    level: 'error',
                    guidance: error.message
                }))
            ]);
            const activeCount = (tasks.active || []).length;
            const approvalCount = (approvals.approvals || []).length;
            const latestOutput = outputs.outputs?.[0]?.fileName || 'none yet';
            const automationLine = desktopAutomation.ready
                ? `- Mac automation: ready (${desktopAutomation.level})`
                : `- Mac automation: needs setup (${desktopAutomation.level || 'blocked'})`;
            const content = [
                'Mobile status check:',
                `- Live backend: online`,
                automationLine,
                `- Active mobile tasks: ${activeCount}`,
                `- Pending approvals: ${approvalCount}`,
                `- Latest output: ${latestOutput}`,
                `- Current chat: ${chat.title}`,
                !desktopAutomation.ready && desktopAutomation.guidance
                    ? `- Setup: ${desktopAutomation.guidance}`
                    : null,
                approvalCount > 0
                    ? 'Approval decisions now happen in chat. Reply approve or deny when I ask.'
                    : 'I am keeping chat visible while Live Ops tracks active work and outputs.'
            ].filter(Boolean).join('\n');
            return this.completeNativeChatIntent({
                device,
                chat,
                userMessage,
                content,
                metadata: { intent: 'mobile_status_check', activeCount, approvalCount, desktopAutomation },
                eventType: 'mobile.status'
            });
        }

        if (isApprovalPreparationIntent(input)) {
            const approval = await this.createApproval({
                deviceId: device.deviceId,
                action: 'mobile_requested_approval',
                riskLevel: 'ask_first',
                target: input,
                agent: 'mobileCompanion',
                details: {
                    chatId: chat.chatId,
                    userMessageId: userMessage.messageId,
                    requestedAction: input,
                    note: 'User explicitly requested approval before execution. No file/action has been performed yet.'
                }
            });
            return this.completeNativeChatIntent({
                device,
                chat,
                userMessage,
                content: `I paused before doing that. Reply approve to allow it, or deny to cancel it. I will keep the decision inside this chat.`,
                metadata: { intent: 'request_approval', approvalId: approval.approvalId },
                eventType: 'approval.requested'
            });
        }

        if (isObservableDemoTaskIntent(input)) {
            const commandId = await this.createCommand(device.deviceId, input);
            const taskId = randomId('mobile_task');
            await this.updateCommand(commandId, { status: 'in_progress', task_id: taskId });
            const assistantMessage = (await this.addMessage({
                chatId: chat.chatId,
                role: 'assistant',
                content: 'Started a visible task. Open Live Ops now; it will run through a few clear phases.',
                status: 'working',
                taskId,
                metadata: { source: 'mobile_native', intent: 'observable_demo_task', commandId, taskId }
            })).message;

            progressStream.createTask(taskId, 'Mobile observable task', {
                source: 'mobile',
                deviceId: device.deviceId,
                commandId,
                chatId: chat.chatId,
                assistantMessageId: assistantMessage.messageId
            });
            await this.createLiveEvent({
                type: 'task.progress',
                chatId: chat.chatId,
                messageId: assistantMessage.messageId,
                taskId,
                agent: 'mobile',
                phase: 'started',
                status: 'in_progress',
                content: 'Visible task started. Live Ops should show this immediately.',
                payload: { commandId, taskId }
            });
            const steps = [
                ['planning', 'Planning the visible task steps'],
                ['checking', 'Checking Live Ops event delivery'],
                ['summarizing', 'Summarizing the observed progress'],
                ['finishing', 'Finishing the visible task']
            ];
            steps.forEach(([phase, label], index) => {
                setTimeout(async () => {
                    try {
                        if (!progressStream.getStream(taskId)) return;
                        progressStream.pushEvent(taskId, 'task_progress', label, { state: phase, chatId: chat.chatId, messageId: assistantMessage.messageId });
                        await this.createLiveEvent({
                            type: 'task.progress',
                            chatId: chat.chatId,
                            messageId: assistantMessage.messageId,
                            taskId,
                            agent: 'mobile',
                            phase,
                            status: 'in_progress',
                            content: label,
                            payload: { commandId, taskId, phase }
                        });
                    } catch {}
                }, 1200 + index * 1800);
            });
            setTimeout(async () => {
                const response = {
                    success: true,
                    text: 'Visible task complete. Live Ops received the started, planning, checking, summarizing, and finishing phases.'
                };
                try {
                    if (!progressStream.getStream(taskId)) {
                        return;
                    }
                    await this.updateCommand(commandId, {
                        status: 'completed',
                        response_json: response,
                        completed_at: nowIso()
                    });
                    await this.updateMessage(assistantMessage.messageId, {
                        status: 'completed',
                        content: response.text,
                        task_id: taskId,
                        metadata: { source: 'mobile_native', intent: 'observable_demo_task', commandId, taskId, response }
                    });
                    await this.createLiveEvent({
                        type: 'task.complete',
                        chatId: chat.chatId,
                        messageId: assistantMessage.messageId,
                        taskId,
                        agent: 'mobile',
                        phase: 'completed',
                        status: 'completed',
                        content: response.text,
                        payload: { commandId, taskId, response }
                    });
                    progressStream.completeTask(taskId, 'completed', response);
                } catch (err) {
                    actionLogger.logError(err, { taskId, commandId, source: 'observableDemoTask' });
                }
            }, 9200);

            return {
                success: true,
                chat: await this.getConversation(chat.chatId),
                userMessage,
                assistantMessage,
                command: {
                    success: true,
                    accepted: true,
                    commandId,
                    taskId,
                    status: 'in_progress',
                    native: true
                }
            };
        }

        return null;
    }

    subscribeLive(listener) {
        if (typeof listener !== 'function') {
            return () => {};
        }
        this.liveSubscribers.add(listener);
        return () => this.liveSubscribers.delete(listener);
    }

    broadcastLive(event) {
        for (const listener of this.liveSubscribers) {
            try {
                listener(event);
            } catch (err) {
                actionLogger.logError(err, { source: 'mobileCompanion.broadcastLive' });
            }
        }
    }

    async createLiveEvent({ type, chatId = null, messageId = null, taskId = null, agent = null, workflow = null, phase = null, status = null, content = '', payload = {} }) {
        await this.ensureSchema();
        const createdAt = nowIso();
        const result = await runAsync(
            `INSERT INTO mobile_live_events (type, chat_id, message_id, task_id, agent, workflow, phase, status, content, payload_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                type,
                chatId,
                messageId,
                taskId,
                agent,
                workflow,
                phase,
                status,
                String(content || ''),
                JSON.stringify(payload || {}),
                createdAt
            ]
        );
        const event = {
            sequence: result.lastID,
            type,
            chatId,
            messageId,
            taskId,
            agent,
            workflow,
            phase,
            status,
            content: String(content || ''),
            payload: payload || {},
            createdAt
        };
        this.broadcastLive(event);
        return event;
    }

    async getLiveSnapshot({ after = 0, limit = 100 } = {}) {
        await this.ensureSchema();
        const normalizedAfter = Number(after) || 0;
        const normalizedLimit = Math.max(1, Math.min(Number(limit) || 100, 500));
        const rows = normalizedAfter > 0
            ? await allAsync(
                `SELECT * FROM mobile_live_events
                 WHERE sequence > ?
                 ORDER BY sequence ASC
                 LIMIT ?`,
                [normalizedAfter, normalizedLimit]
            )
            : (await allAsync(
                `SELECT * FROM mobile_live_events
                 ORDER BY sequence DESC
                 LIMIT ?`,
                [normalizedLimit]
            )).reverse();
        const [tasks, approvals, outputs, desktopAutomation] = await Promise.all([
            this.listTasks({ limit: 20 }),
            this.listApprovals(null),
            this.listOutputs(12),
            macTool.checkDesktopAutomationReadiness().catch((error) => ({
                success: false,
                ready: false,
                level: 'error',
                guidance: error.message
            }))
        ]);
        return {
            success: true,
            events: rows.map(decorateLiveEvent),
            latestSequence: rows.length ? rows[rows.length - 1].sequence : normalizedAfter,
            activeTasks: tasks.active,
            recentTasks: tasks.recent,
            pendingApprovals: approvals.approvals,
            recentOutputs: outputs.outputs,
            desktopAutomation
        };
    }

    async submitChatMessage({ device, chatId = null, input }) {
        await this.ensureSchema();
        const normalizedInput = normalizeCommandInput(input);
        if (!normalizedInput) {
            return { success: false, error: 'Message input is required.' };
        }

        let chat = chatId ? await this.getConversation(chatId) : null;
        if (!chat) {
            const created = await this.createConversation({
                deviceId: device.deviceId,
                title: summarizeForTitle(normalizedInput),
                context: { source: 'mobile_chat' }
            });
            chat = created.chat;
        }

        const userMessage = (await this.addMessage({
            chatId: chat.chatId,
            role: 'user',
            content: normalizedInput,
            status: 'sent',
            metadata: { source: 'mobile' }
        })).message;

        if (shouldAutoTitle(chat)) {
            const currentContext = chat.context || {};
            const updated = await this.updateConversation(chat.chatId, {
                title: buildAutomaticChatTitle(normalizedInput),
                context: {
                    ...currentContext,
                    autoTitle: true,
                    autoTitleUpdatedAt: nowIso()
                }
            });
            chat = updated.chat || chat;
        }

        const nativeIntent = await this.handleNativeChatIntent({
            device,
            chat: await this.getConversation(chat.chatId),
            userMessage,
            input: normalizedInput
        });
        if (nativeIntent) {
            return nativeIntent;
        }

        const attachmentIntent = await this.handleAttachmentChatIntent({
            device,
            chat: await this.getConversation(chat.chatId),
            userMessage,
            input: normalizedInput
        });
        if (attachmentIntent) {
            return attachmentIntent;
        }

        const ack = "I'm with you. Sending this to the desktop now.";
        const assistantMessage = (await this.addMessage({
            chatId: chat.chatId,
            role: 'assistant',
            content: ack,
            status: 'thinking',
            metadata: { source: 'mobile_ack' }
        })).message;

        const command = await this.submitCommand({
            device,
            input: normalizedInput,
            chatId: chat.chatId,
            assistantMessageId: assistantMessage.messageId
        });

        if (!command.success) {
            await this.updateMessage(assistantMessage.messageId, {
                status: 'failed',
                content: command.error || 'SUNDAY could not start that request.',
                metadata: { command }
            });
            return { success: false, chat: await this.getConversation(chat.chatId), userMessage, assistantMessage: await this.getMessage(assistantMessage.messageId), command };
        }

        if (command.accepted) {
            await this.updateMessage(assistantMessage.messageId, {
                status: 'working',
                task_id: command.taskId,
                content: `${command.message} Task: ${command.taskId}`,
                metadata: { commandId: command.commandId, taskId: command.taskId }
            });
        } else {
            const responseText = command.response?.text || command.text || command.message || 'SUNDAY replied.';
            await this.updateMessage(assistantMessage.messageId, {
                status: 'completed',
                content: responseText,
                metadata: { commandId: command.commandId, response: command.response }
            });
            await this.createLiveEvent({
                type: 'task.complete',
                chatId: chat.chatId,
                messageId: assistantMessage.messageId,
                agent: command.response?.agent || null,
                status: 'completed',
                content: responseText,
                payload: { command }
            });
        }

        return {
            success: true,
            chat: await this.getConversation(chat.chatId),
            userMessage,
            assistantMessage: await this.getMessage(assistantMessage.messageId),
            command
        };
    }

    async listSuggestions(deviceId = null, chatId = null) {
        const [tasks, approvals, outputs, chats] = await Promise.all([
            this.listTasks({ limit: 5 }),
            this.listApprovals(deviceId),
            this.listOutputs(5),
            this.listConversations({ deviceId, includeArchived: false, limit: 5 })
        ]);
        const suggestions = [];
        if ((tasks.active || []).length > 0) {
            suggestions.push({ label: 'Show active work', command: 'What is SUNDAY working on right now?', reason: 'Active workflow is running', rank: 95 });
        }
        if ((outputs.outputs || []).length > 0) {
            suggestions.push({ label: 'Open latest output', command: 'Show my latest SUNDAY output.', reason: 'Recent artifact is available', rank: 75 });
        }
        const pinned = (chats.chats || []).find((chat) => chat.pinned);
        if (pinned) {
            suggestions.push({ label: `Continue ${pinned.title}`, command: `Continue the work in ${pinned.title}.`, reason: 'Pinned chat', rank: 70, chatId: pinned.chatId });
        }
        suggestions.push(
            { label: 'Read my screen', command: 'What is happening on my screen right now?', reason: 'Screen-aware desktop help', rank: 65 },
            { label: 'Play music', command: 'Play music on Apple Music.', reason: 'Desktop media control', rank: 62 },
            { label: 'Ask ChatGPT', command: 'Ask ChatGPT this question: ', reason: 'Second opinion on hard tasks', rank: 58 },
            { label: 'Build a website', command: 'Build a premium website for my idea.', reason: 'Atlas mobile mode', rank: 50 },
            { label: 'Create a deck', command: 'Create a presentation deck for my topic.', reason: 'Prism mobile mode', rank: 45 }
        );
        return { success: true, suggestions: suggestions.slice(0, 8), chatId };
    }

    async listArtifacts({ chatId = null, taskId = null, limit = 30 } = {}) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT * FROM mobile_workflow_artifacts
             WHERE (? IS NULL OR chat_id = ?)
               AND (? IS NULL OR task_id = ?)
             ORDER BY created_at DESC
             LIMIT ?`,
            [chatId, chatId, taskId, taskId, Math.max(1, Math.min(Number(limit) || 30, 100))]
        );
        return { success: true, artifacts: rows.map(decorateArtifact) };
    }

    async getArtifact(artifactId) {
        await this.ensureSchema();
        const row = await getAsync('SELECT * FROM mobile_workflow_artifacts WHERE artifact_id = ?', [artifactId]);
        if (!row) {
            return { success: false, error: 'Artifact not found.' };
        }
        return { success: true, artifact: decorateArtifact(row) };
    }

    async saveArtifact({ chatId = null, taskId = null, workflow = null, kind = 'output', fileName = null, filePath = null, mimeType = null, previewPath = null, metadata = {} }) {
        await this.ensureSchema();
        if (!filePath && !previewPath) {
            return null;
        }
        const artifactId = randomId('mobile_artifact');
        const safeFileName = fileName || path.basename(filePath || previewPath || artifactId);
        await runAsync(
            `INSERT INTO mobile_workflow_artifacts (artifact_id, chat_id, task_id, workflow, kind, file_name, file_path, mime_type, preview_path, metadata_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [artifactId, chatId, taskId, workflow, kind, safeFileName, filePath, mimeType, previewPath, JSON.stringify(metadata || {}), nowIso()]
        );
        const artifact = (await this.getArtifact(artifactId)).artifact;
        await this.createLiveEvent({
            type: 'artifact.ready',
            chatId,
            taskId,
            workflow,
            status: 'ready',
            content: safeFileName,
            payload: { artifact }
        });
        return artifact;
    }

    async recordArtifactFromResult({ chatId = null, taskId = null, result = {}, workflow = null }) {
        const payload = result?.result || result || {};
        const output = payload.output || payload.result?.output;
        if (output?.filePath) {
            await this.saveArtifact({
                chatId,
                taskId,
                workflow: workflow || payload.workflow || null,
                kind: 'output',
                fileName: output.fileName,
                filePath: output.filePath,
                mimeType: output.mimeType,
                metadata: output
            });
        }

        const project = payload.project || payload.result?.project;
        if (project?.path) {
            const indexPath = path.join(project.path, 'index.html');
            const filePath = fs.existsSync(indexPath) ? indexPath : project.path;
            await this.saveArtifact({
                chatId,
                taskId,
                workflow: workflow || payload.workflow || null,
                kind: payload.workflow === 'prism' || workflow === 'prism' ? 'deck' : 'website',
                fileName: project.name || path.basename(project.path),
                filePath,
                mimeType: fs.existsSync(indexPath) ? 'text/html' : 'inode/directory',
                metadata: project
            });
        }
    }

    async recordProgressEvent(record = {}) {
        const stream = record.stream || {};
        const event = record.event || {};
        const details = event.details || {};
        const chatId = stream.metadata?.chatId || details.chatId || null;
        const messageId = stream.metadata?.assistantMessageId || details.messageId || null;
        const taskId = stream.taskId || stream.id || details.taskId || null;
        const agent = inferAgentName(details, stream);
        const workflow = inferWorkflowName(details, stream);
        const phase = inferPhase(details, event);
        const status = event.type === 'task_complete'
            ? 'completed'
            : event.type === 'task_error'
                ? 'failed'
                : stream.status || details.status || null;

        await this.createLiveEvent({
            type: event.type || record.kind || 'task_progress',
            chatId,
            messageId,
            taskId,
            agent,
            workflow,
            phase,
            status,
            content: event.content || stream.latestContent || stream.taskDescription || '',
            payload: {
                progressEventId: event.id,
                details,
                taskDescription: stream.taskDescription,
                metadata: stream.metadata || {}
            }
        });

        if (event.type === 'task_complete') {
            await this.recordArtifactFromResult({ chatId, taskId, result: details, workflow });
        }
    }

    async saveOutput({ commandId = null, title = 'Sunday output', content, extension = 'md', mimeType = 'text/markdown', targetDir = MOBILE_OUTPUT_DIR, location = null }) {
        await this.ensureSchema();
        ensureDir(targetDir);
        const outputId = randomId('mobile_output');
        const fileName = `${slugify(title)}-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension.replace(/^\./, '')}`;
        const filePath = path.join(targetDir, fileName);
        fs.writeFileSync(filePath, Buffer.isBuffer(content) ? content : String(content || ''), Buffer.isBuffer(content) ? undefined : 'utf8');
        await runAsync(
            `INSERT INTO mobile_outputs (output_id, command_id, file_name, file_path, mime_type, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [outputId, commandId, fileName, filePath, mimeType, nowIso()]
        );
        if (commandId) {
            await this.updateCommand(commandId, { output_id: outputId });
        }
        return {
            success: true,
            output: {
                outputId,
                commandId,
                fileName,
                filePath,
                mimeType,
                createdAt: nowIso(),
                ...enrichOutputMetadata({ filePath, mimeType }, location, extension)
            }
        };
    }

    async exportDocumentOutput({ commandId, title, markdown, requestedOutput, saveLocation }) {
        const output = requestedOutput || extractRequestedOutput('');
        const targetDir = saveLocation?.location?.path || MOBILE_OUTPUT_DIR;
        if (output.kind === 'notes') {
            return this.createAppleNote({ commandId, title, markdown });
        }

        if (output.extension === 'pdf') {
            return this.saveOutput({
                commandId,
                title,
                content: buildSimplePdfBuffer(markdown),
                extension: 'pdf',
                mimeType: output.mimeType,
                targetDir,
                location: saveLocation?.location
            });
        }

        if (output.extension === 'txt') {
            return this.saveOutput({
                commandId,
                title,
                content: markdownToPlainText(markdown),
                extension: 'txt',
                mimeType: output.mimeType,
                targetDir,
                location: saveLocation?.location
            });
        }

        if (output.extension === 'html') {
            return this.saveOutput({
                commandId,
                title,
                content: markdownToHtml(markdown, title),
                extension: 'html',
                mimeType: output.mimeType,
                targetDir,
                location: saveLocation?.location
            });
        }

        if (output.extension === 'rtf') {
            return this.saveOutput({
                commandId,
                title,
                content: markdownToRtf(markdown),
                extension: 'rtf',
                mimeType: output.mimeType,
                targetDir,
                location: saveLocation?.location
            });
        }

        if (output.extension === 'docx') {
            return this.saveDocxOutput({ commandId, title, markdown, targetDir, location: saveLocation?.location });
        }

        return this.saveOutput({
            commandId,
            title,
            content: markdown,
            extension: 'md',
            mimeType: 'text/markdown',
            targetDir,
            location: saveLocation?.location
        });
    }

    async saveDocxOutput({ commandId, title, markdown, targetDir = MOBILE_OUTPUT_DIR, location = null }) {
        await this.ensureSchema();
        ensureDir(targetDir);
        const outputId = randomId('mobile_output');
        const fileName = `${slugify(title)}-${new Date().toISOString().replace(/[:.]/g, '-')}.docx`;
        const filePath = path.join(targetDir, fileName);
        const tempHtmlPath = path.join(os.tmpdir(), `${outputId}.html`);
        fs.writeFileSync(tempHtmlPath, markdownToHtml(markdown, title), 'utf8');
        try {
            await execFileAsync('textutil', ['-convert', 'docx', tempHtmlPath, '-output', filePath], { timeout: 15000 });
        } catch (err) {
            const fallback = await this.saveOutput({
                commandId,
                title: `${title} docx fallback`,
                content: markdownToRtf(markdown),
                extension: 'rtf',
                mimeType: 'application/rtf',
                targetDir,
                location
            });
            return {
                ...fallback,
                warning: `DOCX export failed, saved RTF fallback instead: ${err.message}`
            };
        } finally {
            try {
                fs.rmSync(tempHtmlPath, { force: true });
            } catch {}
        }

        await runAsync(
            `INSERT INTO mobile_outputs (output_id, command_id, file_name, file_path, mime_type, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [outputId, commandId, fileName, filePath, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', nowIso()]
        );
        if (commandId) {
            await this.updateCommand(commandId, { output_id: outputId });
        }
        return {
            success: true,
            output: {
                outputId,
                commandId,
                fileName,
                filePath,
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                createdAt: nowIso(),
                ...enrichOutputMetadata({ filePath, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, location, 'docx')
            }
        };
    }

    async createAppleNote({ commandId, title, markdown }) {
        const noteTitle = titleFromTopic(title);
        const html = markdownToHtml(markdown, noteTitle)
            .replace(/`/g, '&#96;')
            .replace(/"/g, '&quot;');
        const script = `
tell application "Notes"
    activate
    set newNote to make new note with properties {name:"${macTool.escapeAppleScriptString(noteTitle)}", body:"${macTool.escapeAppleScriptString(html)}"}
    show newNote
end tell
`;
        await macTool.executeAppleScript(script);
        const saved = await this.saveOutput({
            commandId,
            title: `${noteTitle} notes backup`,
            content: markdown,
            extension: 'md',
            mimeType: 'text/markdown'
        });
        return {
            ...saved,
            destination: {
                type: 'apple_notes',
                title: noteTitle
            }
        };
    }

    async listOutputs(limit = 30) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT output_id, command_id, file_name, file_path, mime_type, created_at
             FROM mobile_outputs
             ORDER BY created_at DESC
             LIMIT ?`,
            [Math.max(1, Math.min(Number(limit) || 30, 100))]
        );
        return {
            success: true,
            outputs: rows.map((row) => ({
                ...enrichOutputMetadata({
                    outputId: row.output_id,
                    commandId: row.command_id,
                    fileName: row.file_name,
                    filePath: row.file_path,
                    mimeType: row.mime_type,
                    createdAt: row.created_at,
                    exists: fs.existsSync(row.file_path)
                })
            }))
        };
    }

    async getOutput(outputId) {
        await this.ensureSchema();
        const row = await getAsync(
            'SELECT * FROM mobile_outputs WHERE output_id = ?',
            [outputId]
        );
        if (!row) {
            return { success: false, error: 'Mobile output not found.' };
        }

        let content = null;
        if (fs.existsSync(row.file_path) && /^text\//.test(row.mime_type || '')) {
            content = fs.readFileSync(row.file_path, 'utf8');
        }

        return {
            success: true,
            output: {
                ...enrichOutputMetadata({
                    outputId: row.output_id,
                    commandId: row.command_id,
                    fileName: row.file_name,
                    filePath: row.file_path,
                    mimeType: row.mime_type,
                    createdAt: row.created_at,
                    content
                })
            }
        };
    }

    async openOutput(outputId) {
        await this.ensureSchema();
        const row = await getAsync('SELECT * FROM mobile_outputs WHERE output_id = ?', [outputId]);
        if (!row) {
            return { success: false, error: 'Mobile output not found.' };
        }
        if (!fs.existsSync(row.file_path)) {
            return { success: false, error: 'Saved file no longer exists on this Mac.' };
        }
        const opened = await macTool.openLocalItem(row.file_path);
        return {
            success: true,
            opened,
            output: enrichOutputMetadata({
                outputId: row.output_id,
                commandId: row.command_id,
                fileName: row.file_name,
                filePath: row.file_path,
                mimeType: row.mime_type,
                createdAt: row.created_at
            })
        };
    }

    async listLocations(limit = 8) {
        await this.ensureSchema();
        const safeLocations = SAFE_LOCATION_DEFINITIONS().map((location) => ({
            id: location.id,
            label: location.label,
            path: location.path,
            allowed: true,
            requiresApproval: false
        }));
        const recentRows = await allAsync(
            `SELECT DISTINCT file_path
             FROM mobile_outputs
             ORDER BY created_at DESC
             LIMIT ?`,
            [Math.max(1, Math.min(Number(limit) || 8, 30))]
        );
        const recentLocations = Array.from(new Map(recentRows.map((row) => {
            const folder = path.dirname(row.file_path || '');
            return [folder, {
                id: slugify(folder, 'recent-location'),
                label: path.basename(folder) || folder,
                path: folder,
                allowed: Boolean(getSafeLocationByPath(folder)),
                requiresApproval: !getSafeLocationByPath(folder)
            }];
        })).values());
        return {
            success: true,
            safeLocations,
            recentLocations,
            defaultLocation: safeLocations.find((location) => location.id === 'mobile_outputs')
        };
    }

    async getSetting(key, fallback = null) {
        await this.ensureSchema();
        const row = await getAsync('SELECT value_json FROM mobile_settings WHERE key = ?', [key]);
        return row ? safeJsonParse(row.value_json, fallback) : fallback;
    }

    async setSetting(key, value) {
        await this.ensureSchema();
        await runAsync(
            `INSERT INTO mobile_settings (key, value_json, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
            [key, JSON.stringify(value), nowIso()]
        );
        return { success: true, key, value };
    }

    buildAutostartPlist() {
        const backendDir = path.join(__dirname, '..');
        const logPath = path.join(os.homedir(), 'Library', 'Logs', 'sunday-backend.log');
        return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${AUTOSTART_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/zsh</string>
        <string>-lc</string>
        <string>cd "${htmlEscape(backendDir)}" &amp;&amp; npm start</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${htmlEscape(logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${htmlEscape(logPath)}</string>
</dict>
</plist>
`;
    }

    async getAutostartStatus() {
        const installed = fs.existsSync(AUTOSTART_PLIST_PATH);
        return {
            success: true,
            label: AUTOSTART_LABEL,
            installed,
            plistPath: AUTOSTART_PLIST_PATH,
            scope: 'mac_awake_login',
            status: installed ? 'installed' : 'not_installed'
        };
    }

    async installAutostart() {
        ensureDir(path.dirname(AUTOSTART_PLIST_PATH));
        fs.writeFileSync(AUTOSTART_PLIST_PATH, this.buildAutostartPlist(), 'utf8');
        return {
            ...(await this.getAutostartStatus()),
            message: 'SUNDAY backend autostart LaunchAgent installed. It will start after Mac login/restart.'
        };
    }

    async getRemoteAccessStatus() {
        const saved = await this.getSetting('remote_access', REMOTE_ACCESS_DEFAULT);
        const serverUrls = buildMobileServerUrls();
        return {
            ...saved,
            mode: saved?.enabled ? (saved.mode || 'tailscale') : 'tailscale_ready',
            tailscaleAvailable: Boolean(serverUrls.tailscale),
            tailscaleAddress: serverUrls.tailscaleAddress,
            tailscaleUrl: serverUrls.tailscale,
            recommendedServerUrl: serverUrls.tailscale || serverUrls.lan || serverUrls.local,
            note: serverUrls.tailscale
                ? 'Tailscale remote mode is ready. Use the 100.x.x.x SUNDAY URL from your phone.'
                : 'Install and connect Tailscale on this Mac to use SUNDAY from mobile data or another network.'
        };
    }

    async enableRemoteAccess({ deviceId, relayUrl = null, mode = 'tailscale' } = {}) {
        const serverUrls = buildMobileServerUrls();
        const value = {
            enabled: true,
            mode,
            relayUrl: relayUrl || serverUrls.tailscale || null,
            enabledAt: nowIso(),
            enabledByDeviceId: deviceId || null,
            note: serverUrls.tailscale
                ? 'Tailscale remote mode enabled. Keep Tailscale connected on Mac and iPhone.'
                : 'Remote mode enabled, but no Tailscale 100.x.x.x address is visible on this Mac yet.'
        };
        await this.setSetting('remote_access', value);
        return { success: true, remoteAccess: await this.getRemoteAccessStatus() };
    }

    async enqueueInboxCommand({ device, input, source = 'mobile', runNow = true }) {
        await this.ensureSchema();
        const inboxId = randomId('mobile_inbox');
        await runAsync(
            `INSERT INTO mobile_inbox (inbox_id, device_id, input, status, created_at)
             VALUES (?, ?, ?, 'queued', ?)`,
            [inboxId, device.deviceId, normalizeCommandInput(input), nowIso()]
        );
        if (!runNow) {
            return { success: true, inboxId, status: 'queued' };
        }
        const result = await this.submitCommand({ device, input });
        await runAsync(
            `UPDATE mobile_inbox SET status = ?, task_id = ?, result_json = ?, synced_at = ?
             WHERE inbox_id = ?`,
            [result.accepted ? 'synced' : 'completed', result.taskId || null, JSON.stringify(result), nowIso(), inboxId]
        );
        return { success: true, inboxId, status: result.accepted ? 'synced' : 'completed', command: result, source };
    }

    async listInbox(deviceId = null, limit = 30) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT * FROM mobile_inbox
             WHERE (? IS NULL OR device_id = ?)
             ORDER BY created_at DESC
             LIMIT ?`,
            [deviceId, deviceId, Math.max(1, Math.min(Number(limit) || 30, 100))]
        );
        return {
            success: true,
            inbox: rows.map((row) => ({
                inboxId: row.inbox_id,
                deviceId: row.device_id,
                input: row.input,
                status: row.status,
                taskId: row.task_id,
                result: safeJsonParse(row.result_json, null),
                createdAt: row.created_at,
                syncedAt: row.synced_at,
                completedAt: row.completed_at
            }))
        };
    }

    async processAgent(input, context = {}) {
        const { specifiedAgent, ...agentContext } = context;
        const creator = await this.getSetting('identity.creator', 'Chandan and Lavanya');
        const result = await agentRoutes.processAgentRequest({
            input,
            specifiedAgent,
            context: {
                ...agentContext,
                source: 'mobile',
                mobile: true,
                sundayIdentity: {
                    name: 'SUNDAY',
                    creator,
                    instruction: `SUNDAY was created by ${creator}. If asked about SUNDAY's creator, answer with that fact and never claim to be Gemma, Google DeepMind, OpenAI, or any model provider.`
                }
            }
        });
        return formatAgentResponse(result);
    }

    async submitCommand({ device, input, runInline = false, chatId = null, assistantMessageId = null }) {
        await this.ensureSchema();
        const normalizedInput = normalizeCommandInput(input);
        if (!normalizedInput) {
            return { success: false, error: 'Command input is required.' };
        }

        const commandId = await this.createCommand(device.deviceId, normalizedInput);
        const longTask = isLongTaskInput(normalizedInput);

        if (!longTask) {
            try {
                const response = await this.processAgent(normalizedInput, {
                    device,
                    specifiedAgent: shouldForceConversationalAgent(normalizedInput) ? 'nova' : undefined
                });
                await this.updateCommand(commandId, {
                    status: 'completed',
                    response_json: response,
                    completed_at: nowIso()
                });
                return {
                    success: true,
                    accepted: false,
                    commandId,
                    response,
                    status: 'completed'
                };
            } catch (err) {
                await this.updateCommand(commandId, {
                    status: 'failed',
                    response_json: { error: err.message },
                    completed_at: nowIso()
                });
                return { success: false, commandId, error: err.message };
            }
        }

        const taskId = randomId('mobile_task');
        await this.updateCommand(commandId, {
            status: 'queued',
            task_id: taskId
        });

        const runTask = () => this.runMobileTask({ taskId, commandId, device, input: normalizedInput, chatId, assistantMessageId });
        if (runInline) {
            await runTask();
        } else {
            setImmediate(() => {
                runTask().catch((err) => {
                    actionLogger.logError(err, { taskId, commandId, source: 'mobileCompanion' });
                });
            });
        }

        return {
            success: true,
            accepted: true,
            commandId,
            taskId,
            status: 'queued',
            message: 'SUNDAY accepted this from mobile and started working on the desktop.'
        };
    }

    async runMobileTask({ taskId, commandId, device, input, chatId = null, assistantMessageId = null }) {
        progressStream.createTask(taskId, input, {
            source: 'mobile',
            deviceId: device.deviceId,
            commandId,
            chatId,
            assistantMessageId
        });

        try {
            await this.updateCommand(commandId, { status: 'in_progress' });
            progressStream.pushEvent(taskId, 'task_progress', 'received', { state: 'received' });
            progressStream.pushEvent(taskId, 'task_progress', 'routing', { state: 'routing' });

            let response;
            if (extractFileName(input) && !isCompositionSaveRequest(input)) {
                response = await this.handleFileCommand({ taskId, commandId, input });
            } else if (wantsSavedOutput(input) || isCompositionSaveRequest(input)) {
                response = await this.handleSaveCommand({ taskId, commandId, device, input });
            } else {
                progressStream.pushEvent(taskId, 'task_progress', 'thinking', { state: 'thinking' });
                response = await this.processAgent(input, { device, taskId });
            }

            await this.updateCommand(commandId, {
                status: 'completed',
                response_json: response,
                output_id: response?.output?.outputId || null,
                completed_at: nowIso()
            });
            if (assistantMessageId) {
                await this.updateMessage(assistantMessageId, {
                    status: response?.success === false ? 'failed' : 'completed',
                    content: response?.text || response?.response?.text || response?.response || response?.message || 'SUNDAY finished that task.',
                    task_id: taskId,
                    metadata: {
                        commandId,
                        taskId,
                        response
                    }
                });
            }
            progressStream.completeTask(taskId, 'completed', response);
            return response;
        } catch (err) {
            const errorPayload = {
                success: false,
                error: err.message || String(err)
            };
            await this.updateCommand(commandId, {
                status: 'failed',
                response_json: errorPayload,
                completed_at: nowIso()
            });
            try {
                progressStream.failTask(taskId, errorPayload.error, errorPayload);
            } catch {}
            if (assistantMessageId) {
                await this.updateMessage(assistantMessageId, {
                    status: 'failed',
                    content: errorPayload.error,
                    task_id: taskId,
                    metadata: {
                        commandId,
                        taskId,
                        error: errorPayload
                    }
                });
            }
            return errorPayload;
        }
    }

    async handleSaveCommand({ taskId, commandId, device, input }) {
        progressStream.pushEvent(taskId, 'task_progress', 'thinking', { state: 'thinking' });
        let response;
        const generationPrompt = buildSavedDocumentPrompt(input);
        const saveLocation = extractRequestedSaveLocation(input);
        const detectedOutput = extractRequestedOutput(input);
        const requestedOutput = detectedOutput.kind === 'notes' && isMobileOutputSaveRequest(input)
            ? { kind: 'file', extension: 'md', mimeType: 'text/markdown', label: 'MD' }
            : detectedOutput;
        const title = extractTopic(input);
        if (saveLocation.blocked) {
            return {
                success: false,
                status: 'blocked',
                text: `I blocked that save location because it is protected: ${saveLocation.requestedPath}`,
                requestedOutput,
                saveLocation
            };
        }
        if (saveLocation.requiresApproval) {
            const approval = await this.createApproval({
                deviceId: device.deviceId,
                action: 'save_to_custom_path',
                riskLevel: 'ask_first',
                target: saveLocation.requestedPath,
                agent: 'mobileCompanion',
                details: {
                    input,
                    requestedOutput,
                    saveLocation
                }
            });
            return {
                success: false,
                status: 'approval_required',
                text: `Saving to ${saveLocation.requestedPath} needs approval before I write there. Reply approve to allow it, or deny to cancel it.`,
                approvalId: approval.approvalId,
                requestedOutput,
                saveLocation
            };
        }
        try {
            response = await this.processAgent(generationPrompt, { device, taskId, specifiedAgent: 'nova' });
        } catch (err) {
            response = {
                text: buildFallbackReport(input),
                agent: 'mobile-fallback',
                model: 'local-template',
                raw: { fallbackReason: err.message }
            };
        }

        let content = response.text || buildFallbackReport(input);
        if (isLowValueSavedContent(content, input)) {
            content = buildFallbackReport(input);
            response = {
                ...response,
                repaired: true,
                repairReason: 'Generated content was too short or looked like a memory acknowledgement.'
            };
        }
        if (!/^#\s/m.test(content) && /\b(essay|report|summary|notes?)\b/i.test(input)) {
            content = `# ${titleFromTopic(title)}\n\n${content}`;
        }

        progressStream.pushEvent(taskId, 'task_progress', requestedOutput.kind === 'notes' ? 'creating note' : `saving ${requestedOutput.label}`, {
            state: 'saving_file',
            requestedOutput
        });
        const saved = await this.exportDocumentOutput({
            commandId,
            title,
            markdown: content,
            requestedOutput,
            saveLocation
        });

        const destinationText = requestedOutput.kind === 'notes'
            ? `Saved to Apple Notes and backed it up here:\n${saved.output.filePath}`
            : `Saved to ${saveLocation.location.label}:\n${saved.output.filePath}`;

        return {
            success: true,
            text: saved.warning ? `${destinationText}. ${saved.warning}` : destinationText,
            response,
            requestedOutput,
            saveLocation,
            destination: saved.destination || null,
            warning: saved.warning || null,
            output: saved.output
        };
    }

    async handleFileCommand({ taskId, commandId, input }) {
        const fileName = extractFileName(input);
        progressStream.pushEvent(taskId, 'task_progress', 'searching files', {
            state: 'working',
            fileName
        });

        const resolved = macTool.resolveLocalItemTarget(fileName || input, { maxDepth: 5 });
        if (!resolved) {
            return {
                success: false,
                status: 'needs_input',
                text: `I could not find ${fileName || 'that file'} on this Mac yet.`,
                choices: ['search broader', 'upload from phone', 'cancel']
            };
        }

        if (wantsOpenOnly(input)) {
            progressStream.pushEvent(taskId, 'task_progress', 'opening file on desktop', { state: 'working', path: resolved.path });
            const opened = await macTool.openLocalItem(resolved.path);
            return {
                success: true,
                text: `I opened ${opened.name} on your computer.`,
                file: opened
            };
        }

        progressStream.pushEvent(taskId, 'task_progress', 'reading file', { state: 'working', path: resolved.path });
        const extraction = await readTextLikeFile(resolved.path);
        if (!extraction.success) {
            return {
                success: false,
                text: extraction.error,
                file: resolved,
                error: extraction.error
            };
        }

        progressStream.pushEvent(taskId, 'task_progress', 'creating report', { state: 'saving_file' });
        const report = buildExtractiveSummary(resolved.name, resolved.path, extraction.text);
        const saved = await this.saveOutput({
            commandId,
            title: `${resolved.name} summary`,
            content: report,
            extension: 'md',
            mimeType: 'text/markdown'
        });

        return {
            success: true,
            text: `I summarized ${resolved.name} and saved the report on your computer: ${saved.output.filePath}`,
            file: resolved,
            output: saved.output
        };
    }

    async listTasks({ limit = 20 } = {}) {
        const active = progressStream.getActiveStreams()
            .filter((task) => task.metadata?.source === 'mobile')
            .slice(0, limit)
            .map((task) => decorateMobileTask(task));
        const recent = progressStream.getStreamHistory(limit)
            .filter((task) => task.metadata?.source === 'mobile')
            .slice(-limit)
            .reverse()
            .map((task) => decorateMobileTask(task));
        return {
            success: true,
            active,
            recent
        };
    }

    async getTask(taskId) {
        const task = progressStream.getTask(taskId);
        if (!task) {
            return { success: false, error: 'Mobile task not found.' };
        }
        const decorated = decorateMobileTask(task);
        return {
            success: true,
            task: decorated,
            result: decorated.result,
            output: decorated.output
        };
    }

    async getTaskEvents(taskId, after = 0) {
        const task = progressStream.getTask(taskId);
        if (!task) {
            return { success: false, error: 'Mobile task not found.', events: [] };
        }
        return {
            success: true,
            task: {
                taskId: task.taskId,
                status: task.status,
                latestEventId: task.latestEventId,
                latestContent: task.latestContent,
                result: getMobileTaskResult(task),
                output: getMobileTaskResult(task)?.output || null
            },
            events: progressStream.getTaskEvents(taskId, Number(after) || 0)
        };
    }

    async markTask(taskId, status, eventName) {
        const task = progressStream.getTask(taskId);
        if (!task) {
            return { success: false, error: 'Mobile task not found.' };
        }

        if (status === 'cancelled' || status === 'failed') {
            try {
                progressStream.failTask(taskId, eventName || status, { status });
            } catch {}
        } else if (progressStream.getStream(taskId)) {
            progressStream.pushEvent(taskId, 'task_progress', eventName || status, { status });
        }

        const commandId = task.metadata?.commandId;
        if (commandId) {
            await this.updateCommand(commandId, {
                status,
                completed_at: ['cancelled', 'failed', 'completed'].includes(status) ? nowIso() : undefined
            });
        }

        return { success: true, taskId, status };
    }

    async listApprovals(deviceId = null) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT * FROM mobile_approvals
             WHERE status = 'pending' AND (? IS NULL OR device_id IS NULL OR device_id = ?)
             ORDER BY created_at DESC`,
            [deviceId, deviceId]
        );
        const localConfirmations = permissionSystem.getPendingConfirmations().map((confirmation) => ({
            approvalId: confirmation.id,
            source: 'desktop_permission_system',
            action: confirmation.toolName,
            riskLevel: 'ask_first',
            target: confirmation.details?.target || confirmation.details?.command || confirmation.details?.filePath || null,
            agent: confirmation.details?.agent || null,
            details: confirmation.details,
            status: confirmation.status,
            createdAt: confirmation.createdAt
        }));

        return {
            success: true,
            approvals: rows.map((row) => ({
                approvalId: row.approval_id,
                source: 'mobile',
                deviceId: row.device_id,
                action: row.action,
                riskLevel: row.risk_level,
                target: row.target,
                agent: row.agent,
                details: safeJsonParse(row.details_json, {}),
                status: row.status,
                createdAt: row.created_at
            })).concat(localConfirmations)
        };
    }

    async findLatestPendingChatApproval({ deviceId = null, chatId = null } = {}) {
        await this.ensureSchema();
        const approvals = await this.listApprovals(deviceId);
        const pending = approvals.approvals || [];
        if (chatId) {
            const chatMatch = pending.find((approval) => approval.details?.chatId === chatId);
            if (chatMatch) return chatMatch;
        }
        return pending[0] || null;
    }

    async createApproval({ deviceId = null, action, riskLevel = 'ask_first', target = null, agent = null, details = {} }) {
        await this.ensureSchema();
        const approvalId = randomId('mobile_approval');
        await runAsync(
            `INSERT INTO mobile_approvals (approval_id, device_id, action, risk_level, target, agent, details_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
            [approvalId, deviceId, action, riskLevel, target, agent, JSON.stringify(details), nowIso()]
        );
        return { success: true, approvalId };
    }

    async decideApproval(approvalId, decision) {
        await this.ensureSchema();
        const status = decision === 'approve' ? 'approved' : 'denied';
        const row = await getAsync('SELECT * FROM mobile_approvals WHERE approval_id = ?', [approvalId]);
        if (row) {
            await runAsync(
                'UPDATE mobile_approvals SET status = ?, decided_at = ? WHERE approval_id = ?',
                [status, nowIso(), approvalId]
            );
            return { success: true, approvalId, status };
        }

        const pending = permissionSystem.getPendingConfirmations().find((confirmation) => confirmation.id === approvalId);
        if (pending) {
            const result = decision === 'approve'
                ? permissionSystem.approveConfirmation(pending.toolName)
                : permissionSystem.denyConfirmation(pending.toolName);
            return { success: Boolean(result.success), approvalId, status, result };
        }

        return { success: false, error: 'Approval was not found.' };
    }

    async summarizeImageUpload(filePath, fileName) {
        try {
            const imageBase64 = fs.readFileSync(filePath).toString('base64');
            const visionModel = await selectInstalledVisionModel();
            const result = await unifiedAI.chatCompletion(visionModel, [
                {
                    role: 'user',
                    content: 'Describe this image clearly for a mobile Jarvis assistant. Mention visible objects, text, people, UI/error details, and what the user may want to know. Keep it concise but useful.',
                    images: [imageBase64]
                }
            ], {
                purpose: 'core_chat',
                localOnly: true,
                allowCloudFallback: false,
                num_predict: 500,
                temperature: 0.2
            });
            return responseTextFromAgentResult(result) || result?.message?.content || result?.response || '';
        } catch (err) {
            actionLogger.logAction('mobile_image_summary_unavailable', { fileName, error: err.message }, 'warning');
            return '';
        }
    }

    async analyzeUpload(upload = {}) {
        const kind = upload.kind || classifyUpload(upload);
        let extractedText = '';
        let vision = '';

        if (kind === 'pdf' || kind === 'text') {
            const extraction = await readTextLikeFile(upload.filePath);
            if (extraction.success) {
                extractedText = extraction.text || '';
            }
        } else if (kind === 'image') {
            vision = await this.summarizeImageUpload(upload.filePath, upload.fileName);
        }

        const summary = buildAttachmentSummary({
            fileName: upload.fileName,
            kind,
            text: extractedText,
            vision
        });

        return {
            kind,
            summary,
            extractedText: clampAttachmentText(extractedText, 50000)
        };
    }

    latestAttachmentFromChat(chat = {}) {
        const attachments = Array.isArray(chat.context?.attachments) ? chat.context.attachments : [];
        if (chat.context?.activeAttachment?.uploadId) {
            const active = attachments.find((attachment) => attachment.uploadId === chat.context.activeAttachment.uploadId);
            if (active) return active;
        }
        return attachments[attachments.length - 1] || null;
    }

    async attachUploadToChat({ device, chatId, upload, analysis }) {
        const chat = chatId ? await this.getConversation(chatId) : null;
        if (!chat) {
            return { chat: null, userMessage: null, assistantMessage: null };
        }

        const attachment = {
            uploadId: upload.uploadId,
            fileName: upload.fileName,
            filePath: upload.filePath,
            mimeType: upload.mimeType,
            kind: analysis.kind,
            summary: analysis.summary,
            extractedText: analysis.extractedText,
            createdAt: upload.createdAt
        };
        const existing = Array.isArray(chat.context?.attachments) ? chat.context.attachments : [];
        const nextAttachments = existing
            .filter((item) => item.uploadId !== upload.uploadId)
            .concat(attachment)
            .slice(-8);
        const updated = await this.updateConversation(chat.chatId, {
            context: {
                ...(chat.context || {}),
                attachments: nextAttachments,
                activeAttachment: {
                    uploadId: upload.uploadId,
                    fileName: upload.fileName,
                    kind: analysis.kind,
                    updatedAt: nowIso()
                }
            }
        });

        const icon = analysis.kind === 'image' ? 'image' : analysis.kind === 'pdf' ? 'pdf' : 'file';
        const userMessage = (await this.addMessage({
            chatId: chat.chatId,
            role: 'user',
            content: `Uploaded ${analysis.kind}: ${upload.fileName}`,
            status: 'sent',
            metadata: {
                source: 'mobile_upload',
                attachment: {
                    ...attachment,
                    extractedText: undefined
                },
                icon
            }
        })).message;
        const assistantMessage = (await this.addMessage({
            chatId: chat.chatId,
            role: 'assistant',
            content: analysis.summary,
            status: 'completed',
            metadata: {
                source: 'mobile_attachment_summary',
                attachmentId: upload.uploadId,
                kind: analysis.kind
            }
        })).message;

        await this.createLiveEvent({
            type: 'attachment.ready',
            chatId: chat.chatId,
            messageId: assistantMessage.messageId,
            agent: 'mobile',
            status: 'completed',
            content: analysis.summary,
            payload: {
                upload,
                userMessage,
                assistantMessage,
                chat: updated.chat || await this.getConversation(chat.chatId)
            }
        });

        return {
            chat: updated.chat || await this.getConversation(chat.chatId),
            userMessage,
            assistantMessage
        };
    }

    async handleAttachmentChatIntent({ device, chat, userMessage, input }) {
        const latestAttachment = this.latestAttachmentFromChat(chat);
        if (!latestAttachment) {
            return null;
        }
        const teachingModeActive = Boolean(chat.context?.teachingMode?.uploadId === latestAttachment.uploadId);
        if (!teachingModeActive && !wantsAttachmentFollowUp(input)) {
            return null;
        }

        const useChatGpt = latestAttachment.kind === 'pdf' && (wantsTeachingMode(input) || teachingModeActive);
        let response;
        if (useChatGpt) {
            const prompt = buildChatGptTeachingPrompt(input, latestAttachment);
            response = await this.processAgent(`open ChatGPT and search for ${prompt}`, {
                device,
                specifiedAgent: 'rex',
                allowChatGptEscalation: false
            });
            const updatedContext = {
                ...(chat.context || {}),
                teachingMode: {
                    uploadId: latestAttachment.uploadId,
                    fileName: latestAttachment.fileName,
                    provider: 'chatgpt_desktop',
                    updatedAt: nowIso()
                }
            };
            const updated = await this.updateConversation(chat.chatId, { context: updatedContext });
            chat = updated.chat || chat;
        } else {
            response = await this.processAgent(buildAttachmentPrompt(input, latestAttachment), {
                device,
                specifiedAgent: 'nova',
                allowChatGptEscalation: false
            });
        }

        const content = response.text || response.response || response.message || 'I could not read a reliable answer from that attachment yet.';
        return this.completeNativeChatIntent({
            device,
            chat,
            userMessage,
            content,
            metadata: {
                intent: useChatGpt ? 'attachment_teaching_chatgpt' : 'attachment_followup',
                attachmentId: latestAttachment.uploadId,
                attachmentKind: latestAttachment.kind,
                provider: useChatGpt ? 'chatgpt_desktop' : response.agent || 'nova'
            },
            eventType: useChatGpt ? 'attachment.teaching' : 'attachment.answered'
        });
    }

    async saveUpload({ deviceId, chatId = null, fileName, mimeType = 'application/octet-stream', base64, text, autoSummarize = false, device = null }) {
        await this.ensureSchema();
        ensureDir(MOBILE_UPLOAD_DIR);
        const uploadId = randomId('mobile_upload');
        const originalName = path.basename(fileName || 'mobile-upload');
        const extension = path.extname(originalName);
        const baseName = extension ? originalName.slice(0, -extension.length) : originalName;
        const safeName = `${slugify(baseName || 'mobile-upload')}-${uploadId}${extension}`;
        const filePath = path.join(MOBILE_UPLOAD_DIR, safeName);
        const kind = classifyUpload({ fileName: safeName, mimeType });

        if (base64) {
            fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
        } else {
            fs.writeFileSync(filePath, String(text || ''), 'utf8');
        }

        await runAsync(
            `INSERT INTO mobile_uploads (upload_id, device_id, chat_id, file_name, file_path, mime_type, kind, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [uploadId, deviceId, chatId, safeName, filePath, mimeType, kind, nowIso()]
        );
        const upload = {
            uploadId,
            fileName: safeName,
            filePath,
            mimeType,
            kind,
            createdAt: nowIso()
        };

        let analysis = null;
        let chatResult = {};
        if (autoSummarize && chatId) {
            analysis = await this.analyzeUpload(upload);
            await runAsync(
                'UPDATE mobile_uploads SET kind = ?, summary = ?, extracted_text = ? WHERE upload_id = ?',
                [analysis.kind, analysis.summary, analysis.extractedText, uploadId]
            );
            chatResult = await this.attachUploadToChat({
                device: device || { deviceId },
                chatId,
                upload: { ...upload, kind: analysis.kind },
                analysis
            });
        }

        return {
            success: true,
            upload: { ...upload, kind: analysis?.kind || kind, summary: analysis?.summary || null },
            analysis,
            ...chatResult
        };
    }

    async shareToSunday({ device, type = 'text', text = '', url = '', fileName, mimeType, base64, command }) {
        const upload = base64 || text || url
            ? await this.saveUpload({
                deviceId: device.deviceId,
                fileName: fileName || `shared-${type}.txt`,
                mimeType: mimeType || (base64 ? 'application/octet-stream' : 'text/plain'),
                base64,
                text: url || text
            })
            : null;

        if (command) {
            return this.submitCommand({
                device,
                input: `${command}\n\nShared item: ${upload?.upload?.filePath || url || text}`
            });
        }

        return {
            success: true,
            upload: upload?.upload || null,
            message: 'Shared item received by SUNDAY.'
        };
    }

    async emergencyStop() {
        const activeTasks = progressStream.getActiveStreams().filter((task) => task.metadata?.source === 'mobile');
        let stopped = 0;
        for (const task of activeTasks) {
            try {
                progressStream.failTask(task.taskId, 'Stopped from mobile emergency stop.', { stoppedBy: 'mobile' });
                stopped += 1;
                if (task.metadata?.commandId) {
                    await this.updateCommand(task.metadata.commandId, {
                        status: 'cancelled',
                        completed_at: nowIso()
                    });
                }
            } catch {}
        }

        return {
            success: true,
            stoppedTasks: stopped,
            speech: 'stop_requested',
            message: 'Emergency stop sent to SUNDAY. Active mobile tasks were cancelled where possible.'
        };
    }

    async status(req = null) {
        await this.ensureSchema();
        const addresses = listExternalIpv4Addresses();
        const lanAddresses = addresses.filter(isPrivateLanAddress);
        const tailscaleAddresses = addresses.filter(isTailscaleAddress);
        const serverUrls = buildMobileServerUrls(req);
        const desktopAutomation = await macTool.checkDesktopAutomationReadiness().catch((error) => ({
            success: false,
            ready: false,
            level: 'error',
            guidance: error.message
        }));
        return {
            success: true,
            reachable: true,
            server: 'SUNDAY Desktop',
            readiness: desktopAutomation.ready ? 'online' : 'needs_permissions',
            time: nowIso(),
            outputDir: MOBILE_OUTPUT_DIR,
            uploadDir: MOBILE_UPLOAD_DIR,
            lanAddresses,
            tailscaleAddresses,
            tailscaleAddress: serverUrls.tailscaleAddress,
            tailscaleUrl: serverUrls.tailscale,
            serverUrl: serverUrls.preferred,
            serverUrls,
            pairingAvailable: true,
            autostart: await this.getAutostartStatus(),
            remoteAccess: await this.getRemoteAccessStatus(),
            desktopAutomation,
            clientIp: req?.ip || null
        };
    }

    async brief(deviceId = null) {
        const [tasks, outputs, approvals] = await Promise.all([
            this.listTasks({ limit: 10 }),
            this.listOutputs(8),
            this.listApprovals(deviceId)
        ]);
        return {
            success: true,
            status: await this.status(),
            activeTasks: tasks.active,
            recentTasks: tasks.recent,
            recentOutputs: outputs.outputs,
            pendingApprovals: approvals.approvals
        };
    }

    async cleanupTestArtifacts(marker) {
        await this.ensureSchema();
        const rows = await allAsync(
            `SELECT file_path FROM mobile_outputs WHERE file_name LIKE ?`,
            [`%${marker}%`]
        );
        for (const row of rows) {
            try {
                if (row.file_path && fs.existsSync(row.file_path)) {
                    fs.unlinkSync(row.file_path);
                }
            } catch {}
        }
        await runAsync('DELETE FROM mobile_outputs WHERE file_name LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_commands WHERE input LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_devices WHERE name LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_approvals WHERE target LIKE ? OR action LIKE ?', [`%${marker}%`, `%${marker}%`]);
        await runAsync('DELETE FROM mobile_uploads WHERE file_name LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_inbox WHERE input LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_messages WHERE content LIKE ? OR chat_id IN (SELECT chat_id FROM mobile_conversations WHERE title LIKE ?)', [`%${marker}%`, `%${marker}%`]);
        await runAsync('DELETE FROM mobile_conversations WHERE title LIKE ?', [`%${marker}%`]);
        await runAsync('DELETE FROM mobile_live_events WHERE content LIKE ? OR payload_json LIKE ?', [`%${marker}%`, `%${marker}%`]);
        await runAsync('DELETE FROM mobile_workflow_artifacts WHERE file_name LIKE ? OR metadata_json LIKE ?', [`%${marker}%`, `%${marker}%`]);
        await runAsync('DELETE FROM mobile_suggestions WHERE label LIKE ? OR command LIKE ?', [`%${marker}%`, `%${marker}%`]);
        return { success: true };
    }
}

module.exports = new MobileCompanion();
module.exports._private = {
    buildMobileServerUrls,
    buildMobileServerUrl,
    isTailscaleAddress,
    isPrivateLanAddress,
    getTailscaleAddress,
    extractFileName,
    extractTopic,
    isLongTaskInput,
    wantsSavedOutput,
    buildFallbackEssay,
    buildExtractiveSummary,
    extractRequestedSaveLocation,
    extractRequestedOutput,
    isCompositionSaveRequest,
    classifyUpload,
    wantsAttachmentFollowUp,
    wantsTeachingMode,
    buildAttachmentPrompt,
    buildChatGptTeachingPrompt,
    selectInstalledVisionModel,
    isMobileScreenAwareInput,
    isMobileDesktopControlInput,
    MOBILE_OUTPUT_DIR,
    MOBILE_UPLOAD_DIR
};
