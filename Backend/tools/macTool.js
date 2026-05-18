const { exec, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const actionLogger = require('../logs/actionLogger');
const APP_STATE_TIMEOUT_MS = 5000;
const APP_STATE_POLL_MS = 200;
const PROTECTED_APP_ROOTS = [
    '/System',
    '/System/Applications',
    '/System/Library'
];
const APP_ALIASES = {
    'app store': 'App Store',
    'chrome': 'Google Chrome',
    'google chrome': 'Google Chrome',
    'cursor': 'Cursor',
    'cursor ai': 'Cursor',
    'finder': 'Finder',
    'safari': 'Safari',
    'terminal': 'Terminal',
    'visual studio code': 'Visual Studio Code',
    'vs code': 'Visual Studio Code',
    'vscode': 'Visual Studio Code'
};
const APP_CATEGORY_CANDIDATES = {
    browser: ['Safari', 'Google Chrome', 'Arc', 'Brave Browser', 'Firefox'],
    'text editor': ['TextEdit', 'Pages', 'Notes', 'CotEditor', 'Bear'],
    'code editor': ['Cursor', 'Visual Studio Code', 'Xcode', 'Sublime Text', 'Nova'],
    spreadsheet: ['Numbers', 'Microsoft Excel', 'LibreOffice Calc'],
    presentation: ['Keynote', 'Microsoft PowerPoint', 'LibreOffice Impress'],
    terminal: ['Terminal', 'iTerm', 'Warp', 'Ghostty'],
    mail: ['Mail', 'Microsoft Outlook', 'Spark Desktop'],
    music: ['Music', 'Spotify', 'Apple Music'],
    messaging: ['Messages', 'WhatsApp', 'Slack', 'Discord'],
    notes: ['Notes', 'Obsidian', 'Notion Calendar', 'Notion'],
    design: ['Figma', 'Canva', 'Sketch']
};
const LOCAL_ITEM_SEARCH_ROOTS = () => {
    const homeDir = os.homedir();
    return [
        process.cwd(),
        path.join(homeDir, 'Desktop'),
        path.join(homeDir, 'Downloads'),
        path.join(homeDir, 'Documents'),
        path.join(homeDir, 'Desktop', 'Sunday Workspace')
    ];
};
const APP_INVENTORY_TTL_MS = 15000;
const AUTOMATION_HEALTH_TTL_MS = 15000;
let appInventoryCache = {
    expiresAt: 0,
    apps: []
};
let automationHealthCache = {
    expiresAt: 0,
    value: null
};

function executeAppleScript(script) {
    return new Promise((resolve, reject) => {
        actionLogger.logAction('applescript', { scriptPreview: script.substring(0, 100) }, 'pending');

        execFile('osascript', ['-e', script], (error, stdout, stderr) => {
            if (error) {
                actionLogger.logError(error, { scriptPreview: script.substring(0, 100) });
                reject({ success: false, error: error.message, stderr });
            } else {
                actionLogger.logAction('applescript', { scriptPreview: script.substring(0, 100) }, 'success');
                resolve({ success: true, stdout, stderr });
            }
        });
    });
}

function escapeAppleScriptString(value = '') {
    return String(value)
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"');
}

function sanitizeAutomationError(value = '') {
    const text = String(value?.message || value?.error || value || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return 'Unknown automation error';
    if (/not allowed to send keystrokes|1002/i.test(text)) {
        return 'macOS blocked keystrokes. Enable Accessibility and Input Monitoring for the app running SUNDAY.';
    }
    if (/not authorized to send apple events|1743/i.test(text)) {
        return 'macOS blocked Apple Events automation. Enable Automation permission for the app running SUNDAY.';
    }
    if (/operation is not permitted|not permitted|accessibility/i.test(text)) {
        return 'macOS blocked UI automation. Enable Accessibility for the app running SUNDAY.';
    }
    if (/osascript.*not found|ENOENT/i.test(text)) {
        return 'osascript is not available on this Mac.';
    }
    return text.replace(/^Command failed:\s*/i, '').slice(0, 260);
}

function runAppleScriptHealthCheck(script, timeout = 3000) {
    return new Promise((resolve) => {
        execFile('osascript', ['-e', script], { timeout }, (error, stdout, stderr) => {
            if (error) {
                resolve({
                    ok: false,
                    message: sanitizeAutomationError(error.message || stderr || error)
                });
                return;
            }
            resolve({
                ok: true,
                stdout: String(stdout || '').trim(),
                stderr: String(stderr || '').trim()
            });
        });
    });
}

function appAvailabilityCheck(appName) {
    const app = findInstalledApp(appName);
    return {
        ok: Boolean(app),
        appName,
        path: app?.path || null,
        message: app ? `${app.appName} is installed.` : `${appName} is not installed or could not be found.`
    };
}

function buildAutomationGuidance(checks = {}) {
    if (process.platform !== 'darwin') {
        return 'Desktop automation is only supported on macOS.';
    }

    const guidance = [];
    if (!checks.osascript?.ok) {
        guidance.push('Confirm macOS scripting support is available.');
    }
    if (!checks.systemEvents?.ok || !checks.accessibility?.ok) {
        guidance.push('Open System Settings > Privacy & Security > Accessibility and enable Terminal, Codex, VS Code, or whichever app starts SUNDAY.');
    }
    if (!checks.keystrokePermission?.ok) {
        guidance.push('Open System Settings > Privacy & Security > Input Monitoring and enable the app running SUNDAY.');
    }
    if (!checks.chatgptInstalled?.ok) {
        guidance.push('Install the ChatGPT Mac app if you want SUNDAY to use the desktop ChatGPT handoff.');
    }
    if (!checks.appStoreInstalled?.ok) {
        guidance.push('App Store was not found; App Store search commands will be unavailable.');
    }
    if (!checks.musicInstalled?.ok) {
        guidance.push('Music was not found; Apple Music commands will be unavailable.');
    }

    return guidance.length
        ? guidance.join(' ')
        : 'Desktop automation permissions look ready.';
}

async function checkDesktopAutomationReadiness(options = {}) {
    const refresh = Boolean(options.refresh);
    if (!refresh && automationHealthCache.value && Date.now() < automationHealthCache.expiresAt) {
        return automationHealthCache.value;
    }

    if (process.platform !== 'darwin') {
        const value = {
            success: true,
            platform: process.platform,
            ready: false,
            level: 'unsupported',
            checks: {},
            capabilities: {
                desktopControl: false,
                chatgptDesktop: false,
                appStoreSearch: false,
                appleMusic: false
            },
            guidance: buildAutomationGuidance({})
        };
        automationHealthCache = { expiresAt: Date.now() + AUTOMATION_HEALTH_TTL_MS, value };
        return value;
    }

    const [osascript, systemEvents, accessibility] = await Promise.all([
        runAppleScriptHealthCheck('return "OK"'),
        runAppleScriptHealthCheck('tell application "System Events" to return (UI elements enabled as text)'),
        runAppleScriptHealthCheck(`
tell application "System Events"
    if UI elements enabled is false then return "UI_DISABLED"
    tell process "Finder" to return name
end tell
`)
    ]);

    const checks = {
        osascript: {
            ok: Boolean(osascript.ok),
            message: osascript.ok ? 'osascript is available.' : osascript.message
        },
        systemEvents: {
            ok: Boolean(systemEvents.ok && systemEvents.stdout !== 'false'),
            message: systemEvents.ok && systemEvents.stdout !== 'false'
                ? 'System Events is reachable.'
                : systemEvents.message || 'System Events UI scripting is disabled.'
        },
        accessibility: {
            ok: Boolean(accessibility.ok && !/UI_DISABLED/i.test(accessibility.stdout || '')),
            message: accessibility.ok && !/UI_DISABLED/i.test(accessibility.stdout || '')
                ? 'Accessibility UI scripting is available.'
                : accessibility.message || 'Accessibility UI scripting is disabled or blocked.'
        },
        keystrokePermission: {
            ok: Boolean(accessibility.ok && !/UI_DISABLED/i.test(accessibility.stdout || '')),
            message: accessibility.ok && !/UI_DISABLED/i.test(accessibility.stdout || '')
                ? 'Keystroke automation is likely available; a live send can still require Input Monitoring.'
                : 'Keystroke automation may be blocked until Accessibility/Input Monitoring are enabled.'
        },
        chatgptInstalled: appAvailabilityCheck('ChatGPT'),
        appStoreInstalled: appAvailabilityCheck('App Store'),
        musicInstalled: appAvailabilityCheck('Music')
    };

    const desktopControlReady = checks.osascript.ok && checks.systemEvents.ok && checks.accessibility.ok;
    const capabilities = {
        desktopControl: desktopControlReady,
        chatgptDesktop: desktopControlReady && checks.chatgptInstalled.ok,
        appStoreSearch: checks.osascript.ok && checks.appStoreInstalled.ok,
        appleMusic: checks.osascript.ok && checks.musicInstalled.ok
    };
    const ready = capabilities.desktopControl && capabilities.appStoreSearch && capabilities.appleMusic;
    const level = ready && capabilities.chatgptDesktop
        ? 'ready'
        : ready
            ? 'partial'
            : 'blocked';

    const value = {
        success: true,
        platform: process.platform,
        ready,
        level,
        checkedAt: new Date().toISOString(),
        checks,
        capabilities,
        guidance: buildAutomationGuidance(checks)
    };

    automationHealthCache = {
        expiresAt: Date.now() + AUTOMATION_HEALTH_TTL_MS,
        value
    };
    return value;
}

function normalizeDateInput(dateInput) {
    if (!dateInput) {
        return null;
    }

    if (dateInput instanceof Date) {
        return Number.isNaN(dateInput.getTime()) ? null : dateInput;
    }

    const parsedDate = new Date(dateInput);
    return Number.isNaN(parsedDate.getTime()) ? null : parsedDate;
}

function buildAppleScriptDateBlock(variableName, dateInput) {
    const normalizedDate = normalizeDateInput(dateInput);
    if (!normalizedDate) {
        return '';
    }

    const monthNames = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
    ];

    return `
set ${variableName} to (current date)
set year of ${variableName} to ${normalizedDate.getFullYear()}
set month of ${variableName} to ${monthNames[normalizedDate.getMonth()]}
set day of ${variableName} to ${normalizedDate.getDate()}
set time of ${variableName} to ((${normalizedDate.getHours()} * hours) + (${normalizedDate.getMinutes()} * minutes))
`;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function fileExists(targetPath) {
    try {
        return fs.existsSync(targetPath);
    } catch {
        return false;
    }
}

function applyAppAlias(appName = '') {
    const normalized = String(appName)
        .trim()
        .replace(/\.app$/i, '')
        .replace(/\s+/g, ' ')
        .toLowerCase();

    return APP_ALIASES[normalized] || appName;
}

function normalizeLooseText(value = '') {
    return String(value)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function compactLooseText(value = '') {
    return normalizeLooseText(value).replace(/\s+/g, '');
}

function tokenizeLooseText(value = '') {
    return normalizeLooseText(value)
        .split(/\s+/)
        .filter(Boolean);
}

function normalizeLocalItemQuery(rawTarget = '') {
    return String(rawTarget || '')
        .trim()
        .replace(/^open\s+/i, '')
        .replace(/^close\s+/i, '')
        .replace(/\b(?:folder|directory|file|pdf|document)\b/gi, ' ')
        .replace(/[.]+$/g, '')
        .replace(/["']/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function resolveLocalPathCandidate(target = '') {
    const normalizedTarget = String(target || '').trim();
    if (!normalizedTarget) {
        return null;
    }

    const homeDir = os.homedir();
    const normalizedAlias = normalizeLooseText(normalizedTarget);
    const folderAliases = {
        downloads: path.join(homeDir, 'Downloads'),
        'my downloads': path.join(homeDir, 'Downloads'),
        desktop: path.join(homeDir, 'Desktop'),
        documents: path.join(homeDir, 'Documents'),
        'sunday workspace': path.join(homeDir, 'Desktop', 'Sunday Workspace')
    };
    if (folderAliases[normalizedAlias] && fileExists(folderAliases[normalizedAlias])) {
        return folderAliases[normalizedAlias];
    }

    if (normalizedTarget.startsWith('~/')) {
        const expanded = path.join(homeDir, normalizedTarget.slice(2));
        return fileExists(expanded) ? expanded : null;
    }

    if (path.isAbsolute(normalizedTarget)) {
        return fileExists(normalizedTarget) ? normalizedTarget : null;
    }

    const cwdPath = path.resolve(process.cwd(), normalizedTarget);
    if (fileExists(cwdPath)) {
        return cwdPath;
    }

    return null;
}

function collectLocalItems(rootDir, maxDepth = 3, bucket = []) {
    if (!rootDir || !fileExists(rootDir)) {
        return bucket;
    }

    let entries;
    try {
        entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
        return bucket;
    }

    for (const entry of entries) {
        const fullPath = path.join(rootDir, entry.name);
        if (entry.isDirectory()) {
            bucket.push({
                path: fullPath,
                name: entry.name,
                kind: 'folder'
            });
            if (maxDepth > 0) {
                collectLocalItems(fullPath, maxDepth - 1, bucket);
            }
            continue;
        }

        bucket.push({
            path: fullPath,
            name: entry.name,
            kind: 'file'
        });
    }

    return bucket;
}

function resolveLocalItemTarget(rawTarget = '', options = {}) {
    const directMatch = resolveLocalPathCandidate(rawTarget);
    if (directMatch) {
        const stats = fs.statSync(directMatch);
        return {
            path: directMatch,
            name: path.basename(directMatch),
            kind: stats.isDirectory() ? 'folder' : 'file'
        };
    }

    const normalizedTarget = normalizeLocalItemQuery(rawTarget);
    if (!normalizedTarget) {
        return null;
    }

    const targetTokens = tokenizeLooseText(normalizedTarget);
    const compactTarget = compactLooseText(normalizedTarget);
    const roots = options.roots || LOCAL_ITEM_SEARCH_ROOTS();
    const discovered = [];
    for (const root of roots) {
        collectLocalItems(root, options.maxDepth ?? 3, discovered);
    }

    let bestMatch = null;
    let bestScore = 0;
    for (const item of discovered) {
        const normalizedName = normalizeLooseText(item.name);
        const compactName = compactLooseText(item.name);
        const nameTokens = tokenizeLooseText(item.name);
        let score = 0;

        if (normalizedName === normalizeLooseText(normalizedTarget)) {
            score = 1000;
        } else if (compactName === compactTarget) {
            score = 950;
        } else if (normalizedName.includes(normalizeLooseText(normalizedTarget))) {
            score = 900;
        } else if (targetTokens.length > 0 && targetTokens.every((token) => nameTokens.includes(token))) {
            score = 850 + targetTokens.length * 10;
        }

        if (score > bestScore) {
            bestMatch = item;
            bestScore = score;
        }
    }

    return bestScore >= 850 ? bestMatch : null;
}

function getWindowMatchLabel(target = '') {
    const resolved = resolveLocalPathCandidate(target);
    if (resolved) {
        return path.basename(resolved);
    }

    const normalized = normalizeLocalItemQuery(target);
    return path.basename(normalized || target);
}

// App Control
function normalizeAppQuery(rawAppName = '') {
    const pathCandidate = String(rawAppName)
        .trim()
        .replace(/^open\s+/i, '')
        .replace(/^launch\s+/i, '')
        .replace(/^start\s+/i, '')
        .replace(/^close\s+/i, '')
        .replace(/^quit\s+/i, '')
        .replace(/^delete\s+/i, '')
        .replace(/^remove\s+/i, '')
        .replace(/^uninstall\s+/i, '')
        .replace(/["']/g, '')
        .trim();

    if (pathCandidate.startsWith('/') || pathCandidate.startsWith('~/')) {
        return pathCandidate;
    }

    const cleaned = rawAppName
        .trim()
        .replace(/^open\s+/i, '')
        .replace(/^launch\s+/i, '')
        .replace(/^start\s+/i, '')
        .replace(/^close\s+/i, '')
        .replace(/^quit\s+/i, '')
        .replace(/^delete\s+/i, '')
        .replace(/^remove\s+/i, '')
        .replace(/^uninstall\s+/i, '')
        .replace(/\b(from|on|in)\s+my\s+desktop\b/gi, '')
        .replace(/\b(from|on|in)\s+desktop\b/gi, '')
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .replace(/\bon\s+mac\s*os\b/gi, '')
        .replace(/\bon\s+macos\b/gi, '')
        .replace(/\bon\s+mac\b/gi, '')
        .replace(/\bapp store\b/gi, '__APP_STORE__')
        .replace(/\b(app|application|program)\b/gi, '')
        .replace(/__APP_STORE__/g, 'App Store')
        .replace(/["']/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    return applyAppAlias(cleaned);
}

function getDefaultAppSearchRoots() {
    const homeDir = os.homedir();
    return [
        path.join(homeDir, 'Desktop'),
        path.join(homeDir, 'Downloads'),
        path.join(homeDir, 'Applications'),
        '/Applications',
        '/System/Applications'
    ];
}

function normalizeSearchRoots(roots = []) {
    return roots.map(root => path.resolve(root)).sort();
}

function collectAppBundles(rootDir, maxDepth = 3, bucket = []) {
    if (!rootDir || !fs.existsSync(rootDir)) {
        return bucket;
    }

    let entries;
    try {
        entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
        return bucket;
    }

    for (const entry of entries) {
        const fullPath = path.join(rootDir, entry.name);
        if (entry.isDirectory() && entry.name.endsWith('.app')) {
            bucket.push({
                appName: path.basename(entry.name, '.app'),
                path: fullPath
            });
            continue;
        }

        if (entry.isDirectory() && maxDepth > 0) {
            collectAppBundles(fullPath, maxDepth - 1, bucket);
        }
    }

    return bucket;
}

function getInstalledApps(options = {}) {
    const {
        roots = getDefaultAppSearchRoots(),
        refresh = false,
        maxDepth = 4
    } = options;

    const normalizedRoots = normalizeSearchRoots(roots);
    const defaultRoots = normalizeSearchRoots(getDefaultAppSearchRoots());
    const canUseDefaultCache = normalizedRoots.length === defaultRoots.length && normalizedRoots.every((root, index) => root === defaultRoots[index]);
    const shouldUseCache = !refresh && canUseDefaultCache && Date.now() < appInventoryCache.expiresAt;
    if (shouldUseCache) {
        return appInventoryCache.apps;
    }

    const discovered = [];
    for (const root of roots) {
        collectAppBundles(root, maxDepth, discovered);
    }

    const deduped = Array.from(
        new Map(
            discovered.map((app) => {
                const normalizedName = applyAppAlias(app.appName).trim();
                return [app.path, {
                    ...app,
                    appName: normalizedName,
                    normalizedName: normalizedName.toLowerCase()
                }];
            })
        ).values()
    ).sort((left, right) => left.appName.localeCompare(right.appName));

    if (canUseDefaultCache) {
        appInventoryCache = {
            expiresAt: Date.now() + APP_INVENTORY_TTL_MS,
            apps: deduped
        };
    }

    return deduped;
}

async function listInstalledApps(options = {}) {
    return {
        success: true,
        apps: getInstalledApps(options).map((app) => app.appName)
    };
}

function findInstalledApp(rawAppName, options = {}) {
    const normalizedQuery = normalizeAppQuery(rawAppName);
    if (!normalizedQuery) {
        return null;
    }

    if (/\.[a-z0-9]{1,6}$/i.test(normalizedQuery) && !/\.app$/i.test(normalizedQuery)) {
        return null;
    }

    if (normalizedQuery.startsWith('/') || normalizedQuery.startsWith('~/')) {
        const resolvedPath = normalizedQuery.startsWith('~/')
            ? path.join(os.homedir(), normalizedQuery.slice(2))
            : normalizedQuery;

        if (fs.existsSync(resolvedPath)) {
            return {
                appName: path.basename(resolvedPath).replace(/\.app$/i, ''),
                path: resolvedPath,
                normalizedName: path.basename(resolvedPath).replace(/\.app$/i, '').toLowerCase()
            };
        }
        return null;
    }

    const query = normalizedQuery.toLowerCase();
    const compactQuery = compactLooseText(query);
    const queryTokens = tokenizeLooseText(query);
    const installedApps = getInstalledApps(options);
    let bestMatch = null;
    let bestScore = 0;

    for (const app of installedApps) {
        if (app.normalizedName === query) {
            return app;
        }
    }

    for (const app of installedApps) {
        const compactName = compactLooseText(app.normalizedName);
        if (compactName === compactQuery) {
            return app;
        }
    }

    for (const app of installedApps) {
        const normalizedName = app.normalizedName;
        const compactName = compactLooseText(normalizedName);
        const nameTokens = tokenizeLooseText(normalizedName);
        let score = 0;

        if (normalizedName.includes(query) || query.includes(normalizedName)) {
            score = Math.max(score, 820);
        }

        if (compactQuery.length >= 3 && compactName.includes(compactQuery)) {
            score = Math.max(score, 780);
        }

        if (
            queryTokens.length > 0 &&
            queryTokens.every((token) => nameTokens.includes(token))
        ) {
            score = Math.max(score, 760 + queryTokens.length * 10);
        }

        const overlappingTokens = queryTokens.filter((token) => nameTokens.includes(token));
        if (overlappingTokens.length > 0 && queryTokens.length > 0) {
            const overlapScore = 650 + Math.round((overlappingTokens.length / queryTokens.length) * 100);
            score = Math.max(score, overlapScore);
        }

        if (score > bestScore || (score === bestScore && bestMatch && normalizedName.length < bestMatch.normalizedName.length)) {
            bestMatch = app;
            bestScore = score;
        }
    }

    return bestScore >= 700 ? bestMatch : null;
}

function isKnownInstalledApp(rawAppName, options = {}) {
    return Boolean(findInstalledApp(rawAppName, options));
}

function resolveAppCategory(rawCategory = '') {
    const normalized = normalizeLooseText(rawCategory)
        .replace(/\b(open|launch|start|close|quit)\b/g, ' ')
        .replace(/\b(a|an|the|app|application|program)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!normalized) {
        return null;
    }

    const aliasEntries = [
        ['browser', 'browser'],
        ['web browser', 'browser'],
        ['internet browser', 'browser'],
        ['text editor', 'text editor'],
        ['editor', 'text editor'],
        ['writing app', 'text editor'],
        ['notes app', 'notes'],
        ['notes', 'notes'],
        ['note taking app', 'notes'],
        ['code editor', 'code editor'],
        ['coding app', 'code editor'],
        ['developer editor', 'code editor'],
        ['spreadsheet', 'spreadsheet'],
        ['spreadsheet app', 'spreadsheet'],
        ['presentation', 'presentation'],
        ['presentation app', 'presentation'],
        ['slides app', 'presentation'],
        ['terminal', 'terminal'],
        ['terminal app', 'terminal'],
        ['mail app', 'mail'],
        ['email app', 'mail'],
        ['music app', 'music'],
        ['messaging app', 'messaging'],
        ['chat app', 'messaging'],
        ['design app', 'design']
    ];

    for (const [alias, category] of aliasEntries) {
        if (normalized === alias || normalized.includes(alias)) {
            return category;
        }
    }

    return APP_CATEGORY_CANDIDATES[normalized] ? normalized : null;
}

function findInstalledAppByCategory(rawCategory, options = {}) {
    const category = resolveAppCategory(rawCategory);
    if (!category) {
        return null;
    }

    const installedApps = getInstalledApps(options);
    const preferredApps = APP_CATEGORY_CANDIDATES[category] || [];

    for (const preferredApp of preferredApps) {
        const exactMatch = installedApps.find((app) => app.normalizedName === preferredApp.toLowerCase());
        if (exactMatch) {
            return exactMatch;
        }

        const fuzzyMatch = findInstalledApp(preferredApp, options);
        if (fuzzyMatch) {
            return fuzzyMatch;
        }
    }

    return null;
}

function getAppNameCandidates(rawAppName = '') {
    const normalized = normalizeAppQuery(rawAppName);
    const withoutExtension = normalized.replace(/\.app$/i, '').trim();
    return Array.from(new Set(
        [normalized, withoutExtension]
            .map(name => name.trim())
            .filter(Boolean)
            .map(name => name.toLowerCase())
    ));
}

function entryMatchesAppCandidate(entryName, candidates) {
    const lowerEntryName = entryName.toLowerCase();
    const withoutExtension = lowerEntryName.replace(/\.app$/i, '');

    return candidates.some(candidate =>
        lowerEntryName === candidate ||
        lowerEntryName === `${candidate}.app` ||
        withoutExtension === candidate
    );
}

function findAppBundleInDirectory(rootDir, candidates, maxDepth = 3) {
    if (!rootDir || !fs.existsSync(rootDir)) {
        return null;
    }

    let entries;
    try {
        entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
        return null;
    }

    for (const entry of entries) {
        const fullPath = path.join(rootDir, entry.name);
        if (entryMatchesAppCandidate(entry.name, candidates)) {
            return fullPath;
        }
    }

    if (maxDepth <= 0) {
        return null;
    }

    for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.endsWith('.app')) {
            continue;
        }

        const nestedMatch = findAppBundleInDirectory(path.join(rootDir, entry.name), candidates, maxDepth - 1);
        if (nestedMatch) {
            return nestedMatch;
        }
    }

    return null;
}

function resolveAppLaunchTarget(rawAppName, options = {}) {
    const normalizedName = normalizeAppQuery(rawAppName);
    const candidates = getAppNameCandidates(rawAppName);
    const preferDesktop = /\bdesktop\b/i.test(rawAppName);
    const searchRoots = options.roots || getDefaultAppSearchRoots();
    const orderedRoots = preferDesktop
        ? [...searchRoots].sort((a, b) => Number(!/Desktop$/i.test(a)) - Number(!/Desktop$/i.test(b)))
        : searchRoots;

    if (!normalizedName) {
        return {
            method: 'name',
            appName: rawAppName.trim()
        };
    }

    if (normalizedName.startsWith('/') || normalizedName.startsWith('~/')) {
        const resolvedPath = normalizedName.startsWith('~/')
            ? path.join(os.homedir(), normalizedName.slice(2))
            : normalizedName;

        if (fs.existsSync(resolvedPath)) {
            return {
                method: 'path',
                appName: path.basename(resolvedPath).replace(/\.app$/i, ''),
                path: resolvedPath
            };
        }
    }

    const installedMatch = findInstalledApp(rawAppName, {
        roots: orderedRoots,
        refresh: options.refresh === true,
        maxDepth: options.maxDepth || 4
    });
    if (installedMatch) {
        return {
            method: 'path',
            appName: installedMatch.appName,
            path: installedMatch.path
        };
    }

    for (const root of orderedRoots) {
        const match = findAppBundleInDirectory(root, candidates, options.maxDepth || 3);
        if (match) {
            return {
                method: 'path',
                appName: path.basename(match).replace(/\.app$/i, ''),
                path: match
            };
        }
    }

    return {
        method: 'name',
        appName: normalizedName
    };
}

function runExecFile(file, args) {
    return new Promise((resolve, reject) => {
        execFile(file, args, (error, stdout, stderr) => {
            if (error) {
                reject({ success: false, error: error.message, stderr });
            } else {
                resolve({ success: true, stdout, stderr });
            }
        });
    });
}

async function openApp(appName) {
    const target = resolveAppLaunchTarget(appName);

    actionLogger.logAction('open_app_resolution', {
        requestedApp: appName,
        resolvedApp: target.appName,
        method: target.method,
        path: target.path || null
    }, 'pending');

    try {
        if (target.method === 'path' && target.path) {
            await executeAppleScript(`
tell application "Finder"
    open POSIX file "${escapeAppleScriptString(target.path)}"
end tell
`);
        } else {
            await executeAppleScript(`tell application "${escapeAppleScriptString(target.appName)}" to activate`);
        }

        const launchVerified = await waitForAppState(target.appName, true);
        if (!launchVerified) {
            throw {
                success: false,
                error: `${target.appName} did not finish opening.`
            };
        }

        actionLogger.logAction('open_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            method: target.method === 'path' ? 'finder-open' : 'applescript'
        }, 'success');
        return {
            success: true,
            appName: target.appName,
            path: target.path || null
        };
    } catch (appleScriptError) {
        try {
            await runExecFile('open', ['-a', target.appName]);
            const launchVerified = await waitForAppState(target.appName, true);
            if (!launchVerified) {
                throw {
                    success: false,
                    error: `${target.appName} did not finish opening.`
                };
            }
            actionLogger.logAction('open_app_resolution', {
                requestedApp: appName,
                resolvedApp: target.appName,
                method: 'open-a'
            }, 'success');
            return {
                success: true,
                appName: target.appName
            };
        } catch (openError) {
            const errorMessage = openError.error || appleScriptError.error || `Could not open ${target.appName}`;
            actionLogger.logAction('open_app_resolution', {
                requestedApp: appName,
                resolvedApp: target.appName,
                method: target.method
            }, 'failed');
            throw { success: false, error: errorMessage };
        }
    }
}

async function quitApp(appName) {
    const target = resolveAppLaunchTarget(appName);

    actionLogger.logAction('quit_app_resolution', {
        requestedApp: appName,
        resolvedApp: target.appName,
        method: target.method,
        path: target.path || null
    }, 'pending');

    const wasRunning = await isAppRunning(target.appName);
    if (!wasRunning) {
        actionLogger.logAction('quit_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            method: target.method
        }, 'failed');
        throw {
            success: false,
            error: `${target.appName} is not currently running`
        };
    }

    try {
        await executeAppleScript(`
tell application "${escapeAppleScriptString(target.appName)}"
    if running then quit
end tell
`);

        const quitVerified = await waitForAppState(target.appName, false);
        if (!quitVerified) {
            throw {
                success: false,
                error: `${target.appName} stayed open. It may be asking to save work.`
            };
        }

        actionLogger.logAction('quit_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            method: 'applescript'
        }, 'success');
        return {
            success: true,
            appName: target.appName
        };
    } catch (error) {
        actionLogger.logAction('quit_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            method: target.method
        }, 'failed');
        throw {
            success: false,
            error: error.error || error.message || `Could not close ${target.appName}`
        };
    }
}

function isProtectedAppPath(appPath = '') {
    const normalizedPath = path.resolve(appPath);
    return PROTECTED_APP_ROOTS.some((root) => normalizedPath === root || normalizedPath.startsWith(`${root}/`));
}

async function waitForAppState(appName, expectedRunning, timeoutMs = APP_STATE_TIMEOUT_MS) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
        const running = await isAppRunning(appName);
        if (running === expectedRunning) {
            return true;
        }
        await sleep(APP_STATE_POLL_MS);
    }

    return await isAppRunning(appName) === expectedRunning;
}

async function countOpenWindowsMatching(target = '') {
    const matchLabel = escapeAppleScriptString(getWindowMatchLabel(target));
    if (!matchLabel) {
        return 0;
    }

    const script = `
tell application "System Events"
    set matchCount to 0
    repeat with appProc in application processes
        try
            repeat with appWindow in windows of appProc
                set windowName to ""
                try
                    set windowName to (name of appWindow as text)
                end try
                if windowName contains "${matchLabel}" then
                    set matchCount to matchCount + 1
                end if
            end repeat
        end try
    end repeat
    return matchCount
end tell
`;

    const result = await executeAppleScript(script);
    return Number.parseInt(String(result.stdout || '').trim(), 10) || 0;
}

async function waitForWindowMatch(target, beforeCount, expectation = 'increase', timeoutMs = 2500) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
        const currentCount = await countOpenWindowsMatching(target);
        if (expectation === 'increase') {
            if ((beforeCount === 0 && currentCount > 0) || currentCount > beforeCount) {
                return currentCount;
            }
        } else if (expectation === 'decrease') {
            if (currentCount < beforeCount) {
                return currentCount;
            }
        }

        await sleep(120);
    }

    return await countOpenWindowsMatching(target);
}

async function isFinderTargetVisible(targetPath) {
    const resolvedPath = resolveLocalPathCandidate(targetPath);
    if (!resolvedPath) {
        return false;
    }

    const safePath = escapeAppleScriptString(resolvedPath);
    const result = await executeAppleScript(`
tell application "Finder"
    if (count of Finder windows) = 0 then return false
    set requestedTarget to POSIX path of (POSIX file "${safePath}" as alias)
    set requestedName to name of (POSIX file "${safePath}" as alias)
    repeat with currentWindow in Finder windows
        try
            set windowTargetAlias to target of currentWindow as alias
            set windowTargetPath to POSIX path of windowTargetAlias
            set windowTargetName to name of windowTargetAlias
            if windowTargetName is requestedName then return true
            if windowTargetPath is requestedTarget or windowTargetPath starts with requestedTarget or requestedTarget starts with windowTargetPath then return true
        end try
    end repeat
    return false
end tell
`);

    return /true/i.test(String(result.stdout || '').trim());
}

async function waitForFinderTargetVisible(targetPath, timeoutMs = 4000) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
        if (await isFinderTargetVisible(targetPath)) {
            return true;
        }

        await sleep(150);
    }

    return isFinderTargetVisible(targetPath);
}

async function isPreviewDocumentVisible(targetPath) {
    const resolvedPath = resolveLocalPathCandidate(targetPath);
    if (!resolvedPath) {
        return false;
    }

    const targetName = escapeAppleScriptString(path.basename(resolvedPath));
    const result = await executeAppleScript(`
tell application "Preview"
    if (count of documents) = 0 then return false
    repeat with currentDocument in documents
        try
            set documentName to name of currentDocument as text
            if documentName contains "${targetName}" then return true
        end try
    end repeat
    return false
end tell
`);

    return /true/i.test(String(result.stdout || '').trim());
}

async function waitForPreviewDocumentVisible(targetPath, timeoutMs = 4000) {
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
        if (await isPreviewDocumentVisible(targetPath)) {
            return true;
        }

        await sleep(150);
    }

    return isPreviewDocumentVisible(targetPath);
}

async function openLocalItem(targetPath) {
    const resolvedTarget = resolveLocalItemTarget(targetPath);
    if (!resolvedTarget) {
        throw {
            success: false,
            error: `I could not find ${targetPath}`
        };
    }

    if (resolvedTarget.kind === 'folder') {
        const safePath = escapeAppleScriptString(resolvedTarget.path);
        await executeAppleScript(`
tell application "Finder"
    activate
    set targetAlias to POSIX file "${safePath}" as alias
    if (count of Finder windows) = 0 then
        make new Finder window to targetAlias
    else
        set target of front Finder window to targetAlias
    end if
end tell
`);

        const becameVisible = await waitForFinderTargetVisible(resolvedTarget.path);
        if (!becameVisible) {
            actionLogger.logAction('open_local_item_folder_verify', {
                path: resolvedTarget.path,
                inferredVisible: true
            }, 'warning');
        }

        return {
            success: true,
            path: resolvedTarget.path,
            kind: resolvedTarget.kind,
            name: resolvedTarget.name
        };
    }

    if (path.extname(resolvedTarget.path).toLowerCase() === '.pdf') {
        await runExecFile('open', ['-a', 'Preview', resolvedTarget.path]);

        const becameVisible = await waitForPreviewDocumentVisible(resolvedTarget.path);
        if (!becameVisible) {
            throw {
                success: false,
                error: `${resolvedTarget.name} did not open visibly.`
            };
        }

        return {
            success: true,
            path: resolvedTarget.path,
            kind: resolvedTarget.kind,
            name: resolvedTarget.name
        };
    }

    const beforeCount = await countOpenWindowsMatching(resolvedTarget.path);
    await runExecFile('open', [resolvedTarget.path]);
    const afterCount = await waitForWindowMatch(resolvedTarget.path, beforeCount, 'increase');

    if (beforeCount === 0 && afterCount === 0) {
        throw {
            success: false,
            error: `${resolvedTarget.name} did not open visibly.`
        };
    }

    return {
        success: true,
        path: resolvedTarget.path,
        kind: resolvedTarget.kind,
        name: resolvedTarget.name
    };
}

async function closeLocalItem(target) {
    const matchLabel = getWindowMatchLabel(target);
    if (!matchLabel) {
        throw {
            success: false,
            error: 'No local item target was provided.'
        };
    }

    const beforeCount = await countOpenWindowsMatching(matchLabel);
    if (beforeCount === 0) {
        throw {
            success: false,
            error: `No open window was found for ${matchLabel}`
        };
    }

    const safeLabel = escapeAppleScriptString(matchLabel);
    await executeAppleScript(`
tell application "System Events"
    repeat with appProc in application processes
        try
            repeat with appWindow in windows of appProc
                set windowName to ""
                try
                    set windowName to (name of appWindow as text)
                end try
                if windowName contains "${safeLabel}" then
                    try
                        perform action "AXClose" of appWindow
                    on error
                        set frontmost of appProc to true
                        keystroke "w" using command down
                    end try
                    return "closed"
                end if
            end repeat
        end try
    end repeat
end tell
error "No matching window found."
`);

    const afterCount = await waitForWindowMatch(matchLabel, beforeCount, 'decrease');
    if (afterCount >= beforeCount) {
        throw {
            success: false,
            error: `${matchLabel} stayed open.`
        };
    }

    return {
        success: true,
        target: matchLabel
    };
}

async function closeFrontWindow() {
    const finderResult = await executeAppleScript(`
tell application "Finder"
    if frontmost is false then return "SKIP"
    set windowCountBefore to count of Finder windows
    if windowCountBefore is 0 then error "No Finder window is available."
    close front window
    return windowCountBefore
end tell
`).catch(() => null);

    const finderOutput = String(finderResult?.stdout || '').trim();
    if (finderOutput && finderOutput !== 'SKIP') {
        const beforeCount = Number.parseInt(finderOutput, 10) || 0;
        await sleep(150);
        const verifyResult = await executeAppleScript(`
tell application "Finder"
    return count of Finder windows
end tell
`).catch(() => ({ stdout: `${beforeCount}` }));
        const afterCount = Number.parseInt(String(verifyResult.stdout || '').trim(), 10) || 0;

        if (afterCount >= beforeCount) {
            throw {
                success: false,
                error: 'The current Finder window did not close.'
            };
        }

        return {
            success: true
        };
    }

    const previewResult = await executeAppleScript(`
tell application "Preview"
    if frontmost is false then return "SKIP"
    set documentCountBefore to count of documents
    if documentCountBefore is 0 then error "No Preview document is available."
    close front document saving no
    return documentCountBefore
end tell
`).catch(() => null);

    const previewOutput = String(previewResult?.stdout || '').trim();
    if (previewOutput && previewOutput !== 'SKIP') {
        const beforeCount = Number.parseInt(previewOutput, 10) || 0;
        await sleep(150);
        const verifyResult = await executeAppleScript(`
tell application "Preview"
    return count of documents
end tell
`).catch(() => ({ stdout: `${beforeCount}` }));
        const afterCount = Number.parseInt(String(verifyResult.stdout || '').trim(), 10) || 0;

        if (afterCount >= beforeCount) {
            throw {
                success: false,
                error: 'The current Preview document did not close.'
            };
        }

        return {
            success: true
        };
    }

    const genericCloseResult = await executeAppleScript(`
tell application "System Events"
    set frontAppName to name of first application process whose frontmost is true
end tell

tell application frontAppName
    activate
    try
        if (count of windows) > 0 then
            close front window saving no
            return frontAppName & "|window"
        end if
    end try

    try
        if (count of documents) > 0 then
            close front document saving no
            return frontAppName & "|document"
        end if
    end try
end tell

return "SKIP"
`);

    const genericOutput = String(genericCloseResult.stdout || '').trim();
    if (genericOutput && genericOutput !== 'SKIP') {
        const [frontAppName] = genericOutput.split('|');
        await sleep(150);
        const verifyResult = await executeAppleScript(`
tell application "${escapeAppleScriptString(frontAppName)}"
    try
        return count of windows
    on error
        try
            return count of documents
        on error
            return -1
        end try
    end try
end tell
`);
        const afterCount = Number.parseInt(String(verifyResult.stdout || '').trim(), 10);
        if (Number.isFinite(afterCount) && afterCount < 1) {
            return {
                success: true
            };
        }
    }

    const script = `
tell application "System Events"
    set frontProc to first application process whose frontmost is true
    set windowCountBefore to count of windows of frontProc
    if windowCountBefore is 0 then error "No front window is available."
    keystroke "w" using command down
    return windowCountBefore
end tell
`;

    const result = await executeAppleScript(script);
    const beforeCount = Number.parseInt(String(result.stdout || '').trim(), 10) || 0;
    await sleep(150);
    const verifyResult = await executeAppleScript(`
tell application "System Events"
    set frontProc to first application process whose frontmost is true
    return count of windows of frontProc
end tell
`);
    const afterCount = Number.parseInt(String(verifyResult.stdout || '').trim(), 10) || 0;

    if (afterCount >= beforeCount) {
        throw {
            success: false,
            error: 'The current window did not close.'
        };
    }

    return {
        success: true
    };
}

async function deleteApp(appName) {
    const target = resolveAppLaunchTarget(appName, { maxDepth: 5 });

    actionLogger.logAction('delete_app_resolution', {
        requestedApp: appName,
        resolvedApp: target.appName,
        method: target.method,
        path: target.path || null
    }, 'pending');

    if (!target.path || target.method !== 'path') {
        actionLogger.logAction('delete_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            method: target.method
        }, 'failed');
        throw {
            success: false,
            error: `I could not find an installed app bundle for ${target.appName}`
        };
    }

    if (isProtectedAppPath(target.path)) {
        actionLogger.logAction('delete_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            path: target.path
        }, 'failed');
        throw {
            success: false,
            error: `${target.appName} is a protected system app and cannot be deleted`
        };
    }

    try {
        await executeAppleScript(`
tell application "Finder"
    set appItem to POSIX file "${escapeAppleScriptString(target.path)}" as alias
    delete appItem
end tell
`);

        await sleep(250);

        if (fs.existsSync(target.path)) {
            throw {
                success: false,
                error: `${target.appName} is still present after the delete request`
            };
        }

        actionLogger.logAction('delete_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            path: target.path
        }, 'success');
        return {
            success: true,
            appName: target.appName,
            path: target.path
        };
    } catch (error) {
        actionLogger.logAction('delete_app_resolution', {
            requestedApp: appName,
            resolvedApp: target.appName,
            path: target.path
        }, 'failed');
        throw {
            success: false,
            error: error.error || error.message || `Could not delete ${target.appName}`
        };
    }
}

async function isAppRunning(appName) {
    const script = `
tell application "System Events"
    return (exists process "${appName}")
end tell
`;
    try {
        const result = await executeAppleScript(script);
        return result.stdout.trim() === 'true';
    } catch {
        return false;
    }
}

async function getRunningApps() {
    const script = `
tell application "System Events"
    get name of every application process whose background only is false
end tell
`;
    try {
        const result = await executeAppleScript(script);
        return result.stdout.trim().split(', ').map(name => name.replace(/,$/, ''));
    } catch {
        return [];
    }
}

// System Events - UI Automation
async function clickAt(x, y) {
    const script = `
tell application "System Events"
    click at {${x}, ${y}}
end tell
`;
    return executeAppleScript(script);
}

async function typeText(text) {
    const script = `
tell application "System Events"
    keystroke "${text.replace(/"/g, '\\"')}"
end tell
`;
    return executeAppleScript(script);
}

async function pressKey(keyCode) {
    const script = `
tell application "System Events"
    key code ${keyCode}
end tell
`;
    return executeAppleScript(script);
}

async function pressCommand(key) {
    const script = `
tell application "System Events"
    keystroke "${key}" using command down
end tell
`;
    return executeAppleScript(script);
}

// Window Management
async function getWindowInfo(appName) {
    const script = `
tell application "System Events"
    tell process "${appName}"
        get properties of every window
    end tell
end tell
`;
    return executeAppleScript(script);
}

async function bringToFront(appName) {
    const script = `
tell application "${appName}"
    activate
end tell
`;
    return executeAppleScript(script);
}

async function minimizeWindow(appName) {
    const script = `
tell application "System Events"
    tell process "${appName}"
    set frontWindow to window 1
    set minimized of frontWindow to true
    end tell
end tell
`;
    return executeAppleScript(script);
}

async function maximizeWindow(appName) {
    const script = `
tell application "System Events"
    tell process "${appName}"
    set frontWindow to window 1
    set zoomed of frontWindow to true
    end tell
end tell
`;
    return executeAppleScript(script);
}

// Clipboard
async function getClipboard() {
    const script = `
tell application "System Events"
    try
        set theClipboard to the clipboard as string
    end try
end tell
`;
    try {
        const result = await executeAppleScript(script);
        return result.stdout.trim();
    } catch {
        return '';
    }
}

async function setClipboard(text) {
    const script = `
set the clipboard to "${text.replace(/"/g, '\\"').replace(/\n/g, '\\n')}"
`;
    return executeAppleScript(script);
}

// Notifications
async function sendNotification(title, message) {
    const script = `
display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}"
`;
    return executeAppleScript(script);
}

// Screen Capture
async function takeScreenshot(filePath) {
    const script = `
do shell script "screencapture -x '${filePath}'"
`;
    return executeAppleScript(script);
}

// System Preferences
async function setVolume(level) {
    const script = `
set volume output volume ${level}
`;
    return executeAppleScript(script);
}

async function getVolume() {
    const script = `
output volume of (get volume settings)
`;
    try {
        const result = await executeAppleScript(script);
        return parseInt(result.stdout.trim());
    } catch {
        return 50;
    }
}

async function setBrightness(level) {
    const script = `
tell application "System Events"
    tell process "ControlCenter"
        click menu bar item "Display" of menu bar 1
    end tell
end tell
`;
    // Note: Brightness control requires additional permissions
    return executeAppleScript(script);
}

// Finder Automation
async function openFinderWindow(path) {
    const script = `
tell application "Finder"
    open POSIX file "${path}"
end tell
`;
    return executeAppleScript(script);
}

async function getSelectedFinderItems() {
    const script = `
tell application "Finder"
    get selection as alias list
end tell
`;
    return executeAppleScript(script);
}

async function revealInFinder(path) {
    const script = `
tell application "Finder"
    reveal POSIX file "${path}"
end tell
`;
    return executeAppleScript(script);
}

// Mail (Communication)
async function createDraftEmail(to, subject, body) {
    const safeTo = escapeAppleScriptString(to);
    const safeSubject = escapeAppleScriptString(subject);
    const safeBody = escapeAppleScriptString(body).replace(/\n/g, '\\n');
    const script = `
tell application "Mail"
    activate
    set newMessage to make new outgoing message with properties {visible:true, subject:"${safeSubject}", content:"${safeBody}"}
    tell newMessage
        make new to recipient at end of to recipients with properties {address:"${safeTo}"}
    end tell
    set messageId to id of newMessage
    return (messageId as string)
end tell
`;
    const result = await executeAppleScript(script);
    if (!result.success) {
        return result;
    }

    return {
        ...result,
        message: 'Email draft created in Mail.',
        draftMessageId: String(result.stdout || '').trim() || null
    };
}

async function sendDraftEmail(draftMessageId, to, subject) {
    const safeRecipient = escapeAppleScriptString(to || '');
    const safeSubject = escapeAppleScriptString(subject || '');
    const numericDraftMessageId = Number.parseInt(String(draftMessageId || '').trim(), 10);
    const identifierMatchBlock = Number.isFinite(numericDraftMessageId)
        ? `
    set matchingDrafts to (every outgoing message whose id is ${numericDraftMessageId})
    if (count of matchingDrafts) > 0 then
        set targetMessage to item 1 of matchingDrafts
    end if
`
        : '';
    const fallbackMatchBlock = `
    if targetMessage is missing value then
        repeat with candidateMessage in outgoing messages
            try
                set candidateRecipients to address of every to recipient of candidateMessage
            on error
                set candidateRecipients to {}
            end try

            if candidateRecipients contains "${safeRecipient}" then
                if "${safeSubject}" is "" or subject of candidateMessage is "${safeSubject}" then
                    set targetMessage to candidateMessage
                    exit repeat
                end if
            end if
        end repeat
    end if
`;
    const script = `
tell application "Mail"
    activate
    set targetMessage to missing value
${identifierMatchBlock}${fallbackMatchBlock}
    if targetMessage is missing value then error "No matching draft email was found in Mail."
    set targetMessageId to id of targetMessage
    send targetMessage
    delay 1
    if (count of (every outgoing message whose id is targetMessageId)) > 0 then
        error "Mail kept the message as a draft instead of sending it."
    end if
    return (targetMessageId as string)
end tell
`;

    const result = await executeAppleScript(script);
    if (!result.success) {
        return result;
    }

    return {
        ...result,
        message: 'Email sent from Mail.'
    };
}

// Messages (Communication)
async function sendIMessage(recipient, message) {
    const safeRecipient = escapeAppleScriptString(recipient);
    const safeMessage = escapeAppleScriptString(message);
    const script = `
tell application "Messages"
    activate
    set targetService to first service whose service type = iMessage
    set targetBuddy to buddy "${safeRecipient}" of targetService
    send "${safeMessage}" to targetBuddy
    return "${safeRecipient}"
end tell
`;

    const result = await executeAppleScript(script);
    if (!result.success) {
        return result;
    }

    return {
        ...result,
        message: 'iMessage sent from Messages.'
    };
}

async function openMessagesChat(recipient) {
    const safeRecipient = escapeAppleScriptString(recipient);
    const script = `
tell application "Messages"
    activate
    set targetService to first service whose service type = iMessage
    set targetBuddy to buddy "${safeRecipient}" of targetService
    set targetChat to text chat of targetBuddy
end tell
`;

    return executeAppleScript(script);
}

// Calendar
async function createCalendarEvent(summary, startDate, duration) {
    const safeSummary = escapeAppleScriptString(summary);
    const startDateBlock = buildAppleScriptDateBlock('eventStartDate', startDate);
    const endDate = normalizeDateInput(startDate);
    if (!startDateBlock) {
        return {
            success: false,
            error: 'Invalid calendar event date.'
        };
    }
    const eventEndDate = new Date(endDate.getTime() + Number(duration || 30) * 60 * 1000);
    const endDateBlock = buildAppleScriptDateBlock('eventEndDate', eventEndDate);

    const script = `
${startDateBlock}
${endDateBlock}
tell application "Calendar"
    activate
    if (count of calendars) = 0 then error "No calendar is available."
    if exists calendar "Home" then
        tell calendar "Home"
            make new event at end of events with properties {summary:"${safeSummary}", start date:eventStartDate, end date:eventEndDate}
        end tell
    else
        tell first calendar
            make new event at end of events with properties {summary:"${safeSummary}", start date:eventStartDate, end date:eventEndDate}
        end tell
    end if
end tell
`;
    return executeAppleScript(script);
}

// Reminders
async function createReminder(name, dueDate) {
    const safeName = escapeAppleScriptString(name);
    const dueDateBlock = dueDate ? buildAppleScriptDateBlock('reminderDueDate', dueDate) : '';
    const dueDateFragment = dueDateBlock ? ', due date:reminderDueDate' : '';
    const script = `
${dueDateBlock}
tell application "Reminders"
    activate
    if (count of lists) = 0 then error "No reminders list is available."
    if exists list "Reminders" then
        tell list "Reminders"
            make new reminder with properties {name:"${safeName}"${dueDateFragment}}
        end tell
    else
        tell first list
            make new reminder with properties {name:"${safeName}"${dueDateFragment}}
        end tell
    end if
end tell
`;
    return executeAppleScript(script);
}

// VS Code Integration
async function openVSCode(path) {
    const script = `
tell application "Visual Studio Code"
    open POSIX file "${path}"
    activate
end tell
`;
    return executeAppleScript(script);
}

async function openVSCodeProject(folderPath) {
    const script = `
tell application "Visual Studio Code"
    open POSIX file "${folderPath}"
    activate
end tell
`;
    return executeAppleScript(script);
}

// Safari
async function openSafariURL(url) {
    const script = `
tell application "Safari"
    activate
    open location "${url}"
end tell
`;
    return executeAppleScript(script);
}

async function closeSafariTab(urlPattern = null) {
    if (urlPattern) {
        // Close specific tab matching URL pattern
        const script = `
tell application "Safari"
    set theWindows to every window
    repeat with currentWindow in theWindows
        set theTabs to every tab of currentWindow
        repeat with currentTab in theTabs
            if URL of currentTab contains "${urlPattern}" then
                close currentTab
                return "Tab closed"
            end if
        end repeat
    end repeat
end tell
`;
        return executeAppleScript(script);
    } else {
        // Close current tab
        const script = `
tell application "System Events"
    keystroke "w" using command down
end tell
`;
        return executeAppleScript(script);
    }
}

async function closeAllSafariTabs() {
    const script = `
tell application "Safari"
    close every window
end tell
`;
    return executeAppleScript(script);
}

async function getSafariTabs() {
    const script = `
tell application "Safari"
    set tabInfo to {}
    set windowIndex to 0
    repeat with currentWindow in every window
        set tabIndex to 0
        repeat with currentTab in every tab of currentWindow
            set end of tabInfo to {window:windowIndex, tab:tabIndex, URL:URL of currentTab, name:name of currentTab}
            set tabIndex to tabIndex + 1
        end repeat
        set windowIndex to windowIndex + 1
    end repeat
    return tabInfo
end tell
`;
    return executeAppleScript(script);
}

// Chrome
async function openChromeURL(url) {
    const script = `
tell application "Google Chrome"
    activate
    open location "${url}"
end tell
`;
    return executeAppleScript(script);
}

// System Information
async function getSystemInfo() {
    const script = `
tell application "System Events"
    get system info
end tell
`;
    return executeAppleScript(script);
}

async function getScreenResolution() {
    const script = `
tell application "System Events"
    get size of main screen
end tell
`;
    return executeAppleScript(script);
}

module.exports = {
    executeAppleScript,
    escapeAppleScriptString,
    sanitizeAutomationError,
    checkDesktopAutomationReadiness,
    // App Control
    normalizeAppQuery,
    getInstalledApps,
    listInstalledApps,
    findInstalledApp,
    findInstalledAppByCategory,
    isKnownInstalledApp,
    resolveAppCategory,
    resolveAppLaunchTarget,
    resolveLocalItemTarget,
    openApp,
    quitApp,
    isAppRunning,
    deleteApp,
    isAppRunning,
    getRunningApps,
    openLocalItem,
    closeLocalItem,
    closeFrontWindow,
    countOpenWindowsMatching,
    // System Events - UI Automation
    clickAt,
    typeText,
    pressKey,
    pressCommand,
    // Window Management
    getWindowInfo,
    bringToFront,
    minimizeWindow,
    maximizeWindow,
    // Clipboard
    getClipboard,
    setClipboard,
    // Notifications
    sendNotification,
    // Screen Capture
    takeScreenshot,
    // System Preferences
    setVolume,
    getVolume,
    setBrightness,
    // Finder Automation
    openFinderWindow,
    getSelectedFinderItems,
    revealInFinder,
    // Communication
    createDraftEmail,
    sendDraftEmail,
    sendIMessage,
    openMessagesChat,
    createCalendarEvent,
    createReminder,
    // VS Code
    openVSCode,
    openVSCodeProject,
    // Browser
    openSafariURL,
    closeSafariTab,
    closeAllSafariTabs,
    getSafariTabs,
    openChromeURL,
    // System Info
    getSystemInfo,
    getScreenResolution
};
