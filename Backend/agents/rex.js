// Rex Agent - Mac/system control agent
const macTool = require('../tools/macTool');
const toolManager = require('../tools/toolManager');
const actionLogger = require('../logs/actionLogger');

const URL_PATTERN = /(https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/i;
const BROWSER_COMMAND_PATTERN = /\b(open|launch|visit|browse|go\s+to|navigate(?:\s+to)?)\b/i;
const CLOSE_BROWSER_COMMAND_PATTERN = /\b(close|quit)\b/i;
const LOCAL_FILE_EXTENSIONS = new Set([
    'txt', 'md', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg',
    'doc', 'docx', 'xls', 'xlsx', 'csv', 'ppt', 'pptx',
    'json', 'js', 'jsx', 'ts', 'tsx', 'html', 'css', 'py', 'java',
    'c', 'cpp', 'rb', 'go', 'rs', 'sh', 'zip'
]);
const WEBSITE_ALIASES = {
    amazon: 'https://amazon.com',
    chatgpt: 'https://chatgpt.com',
    claude: 'https://claude.ai',
    facebook: 'https://facebook.com',
    figma: 'https://figma.com',
    github: 'https://github.com',
    gmail: 'https://mail.google.com',
    google: 'https://google.com',
    instagram: 'https://instagram.com',
    linkedin: 'https://linkedin.com',
    netflix: 'https://netflix.com',
    notion: 'https://notion.so',
    openai: 'https://openai.com',
    reddit: 'https://reddit.com',
    stackoverflow: 'https://stackoverflow.com',
    'stack overflow': 'https://stackoverflow.com',
    twitter: 'https://twitter.com',
    x: 'https://x.com',
    youtube: 'https://youtube.com',
    'you tube': 'https://youtube.com'
};
const SEARCH_SITE_ALIASES = {
    google: 'google',
    web: 'google',
    browser: 'google',
    youtube: 'youtube',
    'you tube': 'youtube',
    github: 'github',
    wikipedia: 'wikipedia'
};
const COMPACT_WEBSITE_KEYWORDS = 'youtube|gmail|github|chatgpt|google|reddit|instagram|facebook|linkedin|openai|stackoverflow|stack\\s*overflow|netflix|notion|claude|amazon|figma|twitter|x';

class RexAgent {
    constructor() {
        this.name = 'Rex';
        this.pendingConfirmation = null;
    }

    /**
     * Guard: detect ambiguous/vague inputs that should not be executed.
     * Returns a clarification response or null if the input is clear.
     */
    checkAmbiguity(input) {
        const lower = String(input || '').trim().toLowerCase();
        const VAGUE_TARGETS = /\b(the thing|that thing|something|the stuff|it|that|this)\b$/i;
        const VAGUE_FULL = /^(open|close|delete|launch|quit)\s+(the thing|that thing|something|it|that|this)\s*[.!?]*$/i;

        if (VAGUE_FULL.test(lower)) {
            const verb = lower.match(/^(\w+)/)?.[1] || 'do';
            return {
                success: true,
                agent: this.name,
                response: `I'd like to help, but could you specify what you'd like me to ${verb}? For example, an app name, file, or website.`,
                finalResponse: `I'd like to help, but could you specify what you'd like me to ${verb}? For example, an app name, file, or website.`,
                clarification: true
            };
        }

        return null;
    }

    normalizeAutomationInput(input = '') {
        let normalizedInput = String(input).trim();

        normalizedInput = normalizedInput
            .replace(/^(bring up|pull up|show me|show)\s+/i, 'open ')
            .replace(/^(hide|minimize)\s+(this|current)\s+(window|app|application)\b/i, 'close current window')
            .replace(/^show\s+my\s+downloads\b/i, 'open downloads')
            .replace(/^find\s+my\s+notes\b/i, 'open notes');

        normalizedInput = normalizedInput.replace(
            /^(open|close|quit|launch|start|visit|browse|goto|go\s*to|navigate(?:\s*to)?)(https?:\/\/|www\.|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/i,
            '$1 $2'
        );

        normalizedInput = normalizedInput.replace(
            new RegExp(`^(open|close|quit|launch|start|visit|browse)(${COMPACT_WEBSITE_KEYWORDS})\\b`, 'i'),
            '$1 $2'
        );

        normalizedInput = normalizedInput.replace(
            /^(close|quit)(this|current)(tab|page|website|site|browser)\b/i,
            '$1 $2 $3'
        );

        return normalizedInput;
    }

    async process(input, context = {}) {
        actionLogger.logAction('rex_process', { inputLength: input.length }, 'pending');
        
        try {
            // Guard: reject ambiguous/vague inputs before executing anything
            const ambiguityCheck = this.checkAmbiguity(input);
            if (ambiguityCheck) {
                return ambiguityCheck;
            }

            const action = this.parseAction(input);
            const runtime = context.runtime || {};
            const fastPreview = this.buildFastPreview(action);
            if (typeof runtime.emitEvent === 'function' && fastPreview) {
                runtime.emitEvent('task_progress', fastPreview, {
                    agent: this.name.toLowerCase(),
                    verified_start: true,
                    latency_class: 'fast'
                });
            }
            const result = await this.executeAction(action, runtime);
            const success = result?.success !== false;
            const response = this.buildResponse(action, result);
            
            actionLogger.logAction(
                'rex_process',
                { actionType: action.type, success },
                success ? 'success' : 'failed'
            );
            
            return {
                success,
                agent: this.name,
                action: action,
                result: result,
                response,
                finalResponse: response,
                fastPreview,
                verifiedStart: true
            };
            
        } catch (error) {
            const errorMessage = error?.error || error?.message || 'Unknown error';
            actionLogger.logError(error, { input });
            return {
                success: false,
                agent: this.name,
                error: errorMessage,
                response: `I couldn't complete that Mac action: ${errorMessage}`
            };
        }
    }

    parseAction(input) {
        const compactWebsiteShortcut = this.isCompactWebsiteShortcut(input);
        const normalizedInput = this.normalizeAutomationInput(input);
        const lowerInput = normalizedInput.toLowerCase();
        const browser = this.extractBrowserName(normalizedInput);
        const installedAppListingRequested = this.isListInstalledAppsCommand(normalizedInput);
        const openTarget = this.stripLocalTargetKeywords(
            this.extractAppTarget(normalizedInput, /(?:open|launch|start)\s+(?:app|application|program)?\s*(.+)/i)
        );
        const closeTarget = this.stripLocalTargetKeywords(
            this.extractAppTarget(normalizedInput, /(?:close|quit)\s+(?:app|application|program)?\s*(.+)/i)
        );
        const deleteTarget = this.extractAppTarget(normalizedInput, /(?:delete|remove|uninstall|trash)\s+(?:app|application|program)?\s*(.+)/i);
        const explicitWebContext = compactWebsiteShortcut || this.hasExplicitWebsiteContext(normalizedInput);
        const explicitUrl = this.extractUrl(normalizedInput, { allowAliases: false });
        const knownOpenApp = openTarget
            ? (
                macTool.findInstalledApp(openTarget) ||
                (!this.looksLikeLocalPath(openTarget) ? macTool.findInstalledAppByCategory(openTarget) : null)
            )
            : null;
        const knownCloseApp = closeTarget ? macTool.findInstalledApp(closeTarget) : null;
        const knownDeleteApp = deleteTarget ? macTool.findInstalledApp(deleteTarget) : null;
        const localOpenTarget = openTarget ? macTool.resolveLocalItemTarget(openTarget) : null;
        const localCloseTarget = closeTarget ? macTool.resolveLocalItemTarget(closeTarget) : null;
        const aliasUrl = explicitWebContext || (!knownOpenApp && !localOpenTarget && !knownDeleteApp && !knownCloseApp)
            ? this.extractWebsiteAliasUrl(normalizedInput)
            : null;
        const url = explicitUrl || aliasUrl;
        const youtubePlayRequest = this.extractYouTubePlayRequest(normalizedInput);
        const appleMusicTransportRequest = this.extractMusicTransportRequest(normalizedInput);
        const appleMusicPlayRequest = this.extractAppleMusicPlayRequest(normalizedInput);
        const appStoreInstallRequest = this.extractAppStoreInstallRequest(normalizedInput);
        const chatGptRequest = this.extractChatGptRequest(normalizedInput);
        const searchRequest = this.extractSearchRequest(normalizedInput);
        const browserTargeted = this.isBrowserTarget(normalizedInput, { explicitUrl, explicitWebContext, aliasUrl });

        const pendingConfirmation = this.getPendingConfirmation();
        if (pendingConfirmation) {
            if (this.isAffirmativeConfirmation(normalizedInput)) {
                return {
                    type: 'confirmPendingAction',
                    confirmation: pendingConfirmation
                };
            }

            if (this.isNegativeConfirmation(normalizedInput)) {
                return {
                    type: 'cancelPendingAction',
                    confirmation: pendingConfirmation
                };
            }
        }
        
        if (youtubePlayRequest) {
            return {
                type: 'playYoutube',
                browser: youtubePlayRequest.browser || browser,
                site: 'youtube',
                siteLabel: 'YouTube',
                query: youtubePlayRequest.query,
                url: this.buildSearchUrl({ site: 'youtube', query: youtubePlayRequest.query })
            };
        }

        if (appleMusicTransportRequest) {
            return {
                type: 'appleMusicControl',
                command: appleMusicTransportRequest.command
            };
        }

        if (appleMusicPlayRequest) {
            return {
                type: 'playAppleMusic',
                query: appleMusicPlayRequest.query,
                encodedQuery: encodeURIComponent(appleMusicPlayRequest.query || '')
            };
        }

        if (appStoreInstallRequest) {
            return {
                type: 'prepareAppStoreInstall',
                appName: appStoreInstallRequest.appName,
                encodedQuery: encodeURIComponent(appStoreInstallRequest.appName || '')
            };
        }

        if (chatGptRequest) {
            return {
                type: 'askChatGPTDesktop',
                query: chatGptRequest.query,
                returnMode: chatGptRequest.returnMode || 'as_is'
            };
        }

        if (searchRequest) {
            return {
                type: 'searchInBrowser',
                browser: searchRequest.browser || browser,
                site: searchRequest.site,
                query: searchRequest.query,
                url: this.buildSearchUrl(searchRequest),
                searchMode: searchRequest.searchMode || 'native',
                siteLabel: searchRequest.siteLabel || searchRequest.site
            };
        }

        if (/\b(close|quit)\b/i.test(normalizedInput) && /\b(this|current)\b/i.test(normalizedInput) && /\b(folder|directory|file|pdf|document)\b/i.test(normalizedInput)) {
            return {
                type: 'closeCurrentLocalWindow'
            };
        }

        // Browser automation
        if (CLOSE_BROWSER_COMMAND_PATTERN.test(normalizedInput) && browserTargeted) {
            if (/\b(all|every)\b/i.test(normalizedInput) && /\b(tab|tabs|page|pages|website|websites|site|sites)\b/i.test(normalizedInput)) {
                return {
                    type: 'closeAllBrowserTabs',
                    browser
                };
            }

            if (url) {
                return {
                    type: 'closeUrl',
                    browser,
                    url
                };
            }

            if (/\b(this|current)\b/i.test(normalizedInput) || /\b(tab|page|website|site|link)\b/i.test(normalizedInput)) {
                return {
                    type: 'closeCurrentBrowserTab',
                    browser
                };
            }

            if (lowerInput.includes('safari') || lowerInput.includes('chrome') || lowerInput.includes('browser')) {
                return {
                    type: 'closeBrowser',
                    browser
                };
            }
        }

        if (
            !browserTargeted &&
            /\b(close|quit)\b/i.test(normalizedInput) &&
            (/\b(folder|directory|file|pdf|document)\b/i.test(normalizedInput) || (localCloseTarget && !knownCloseApp && !url))
        ) {
            return {
                type: 'closeLocalItem',
                path: localCloseTarget?.path || closeTarget,
                targetName: localCloseTarget?.name || closeTarget
            };
        }

        if ((explicitUrl || (aliasUrl && explicitWebContext)) && this.isBrowserCommand(normalizedInput)) {
            return {
                type: 'openUrl',
                browser,
                url
            };
        }

        if (lowerInput.includes('safari') || lowerInput.includes('chrome') || lowerInput.includes('browser')) {
            if (lowerInput.includes('open') || lowerInput.includes('launch')) {
                return {
                    type: 'openBrowser',
                    browser
                };
            }
        }

        if (installedAppListingRequested) {
            return {
                type: 'listInstalledApps'
            };
        }

        if (
            /\b(list|show|what are)\b/i.test(normalizedInput) &&
            /\b(running apps|open apps|applications|running applications)\b/i.test(normalizedInput)
        ) {
            return {
                type: 'listRunningApps'
            };
        }

        if (this.isDeleteAppCommand(normalizedInput, { browserTargeted, url, knownApp: knownDeleteApp })) {
            return {
                type: 'requestDeleteApp',
                appName: (knownDeleteApp && knownDeleteApp.appName) || deleteTarget
            };
        }
        
        // App control
        if (this.isOpenAppCommand(normalizedInput, {
            browserTargeted,
            url: explicitUrl || (explicitWebContext ? aliasUrl : null),
            knownApp: knownOpenApp,
            knownLocalTarget: localOpenTarget
        })) {
            return {
                type: 'openApp',
                appName: (knownOpenApp && knownOpenApp.appName) || openTarget
            };
        }

        if (
            /\b(open|launch|start)\b/i.test(normalizedInput) &&
            (/\b(folder|directory|file|pdf|document)\b/i.test(normalizedInput) || (localOpenTarget && !knownOpenApp && !url))
        ) {
            return {
                type: localOpenTarget?.kind === 'folder' || /\b(folder|directory)\b/i.test(normalizedInput) ? 'openFolder' : 'openFile',
                path: localOpenTarget?.path || openTarget,
                targetName: localOpenTarget?.name || openTarget
            };
        }
        
        if (
            /\b(close|quit)\b/i.test(normalizedInput) &&
            (
                knownCloseApp ||
                (
                    !browserTargeted &&
                    !/\b(folder|directory|file|tab|tabs|page|pages|website|websites|site|sites|link|url)\b/i.test(normalizedInput)
                )
            )
        ) {
            return {
                type: 'closeApp',
                appName: (knownCloseApp && knownCloseApp.appName) || closeTarget
            };
        }
        
        // File/folder operations
        if (lowerInput.includes('open') && (lowerInput.includes('folder') || lowerInput.includes('directory'))) {
            const match = normalizedInput.match(/open\s+(?:folder|directory)?\s*(.+)/i);
            return {
                type: 'openFolder',
                path: match ? match[1].trim() : normalizedInput.replace(/open\s+(?:folder|directory)?\s*/i, '').trim()
            };
        }

        if (lowerInput.includes('open') && !lowerInput.includes('app') && !lowerInput.includes('safari') && !lowerInput.includes('chrome') && !lowerInput.includes('browser')) {
            const match = normalizedInput.match(/open\s+(.+)/i);
            return {
                type: 'openFile',
                path: match ? match[1].trim() : normalizedInput.replace(/open\s+/i, '').trim(),
                targetName: match ? match[1].trim() : normalizedInput.replace(/open\s+/i, '').trim()
            };
        }
        
        // System commands
        if (lowerInput.includes('screenshot')) {
            return {
                type: 'screenshot'
            };
        }
        
        if (lowerInput.includes('volume')) {
            const match = input.match(/volume\s+(up|down|\d+)/i);
            return {
                type: 'volume',
                level: match ? match[1] : 'toggle'
            };
        }
        
        if (lowerInput.includes('brightness')) {
            const match = input.match(/brightness\s+(up|down|\d+)/i);
            return {
                type: 'brightness',
                level: match ? match[1] : 'toggle'
            };
        }
        
        // Default: treat as general command
        return {
            type: 'command',
            command: normalizedInput
        };
    }

    getPendingConfirmation() {
        if (!this.pendingConfirmation) {
            return null;
        }

        if (this.pendingConfirmation.expiresAt <= Date.now()) {
            this.pendingConfirmation = null;
            return null;
        }

        return this.pendingConfirmation;
    }

    clearPendingConfirmation() {
        this.pendingConfirmation = null;
    }

    isAffirmativeConfirmation(input) {
        return /^\s*(yes|yeah|yep|confirm|approved?|go ahead|do it|okay|ok|sure)\b/i.test(input.trim());
    }

    isNegativeConfirmation(input) {
        return /^\s*(no|nope|cancel|stop|don't|do not|never)\b/i.test(input.trim());
    }

    looksLikeLocalPath(target = '') {
        const trimmedTarget = target.trim();
        if (!trimmedTarget) {
            return false;
        }

        if (/^[~/]/.test(trimmedTarget) || /[\\/]/.test(trimmedTarget)) {
            return true;
        }

        const extension = trimmedTarget.includes('.') ? trimmedTarget.split('.').pop().toLowerCase() : '';
        return LOCAL_FILE_EXTENSIONS.has(extension);
    }

    extractAppTarget(input, pattern) {
        const match = input.match(pattern);
        const rawTarget = match ? match[1].trim() : input;
        return rawTarget
            .replace(/[.]+$/g, '')
            .replace(/\s+(?:please|for me)$/i, '')
            .trim();
    }

    stripLocalTargetKeywords(target = '') {
        return String(target || '')
            .replace(/^(folder|directory|file|pdf|document)\s+/i, '')
            .trim();
    }

    isOpenAppCommand(input, { browserTargeted, url, knownApp = null, knownLocalTarget = null }) {
        if (!/\b(open|launch|start)\b/i.test(input)) {
            return false;
        }

        if (/\b(folder|directory|file)\b/i.test(input)) {
            return false;
        }

        const target = this.extractAppTarget(input, /(?:open|launch|start)\s+(?:app|application|program)?\s*(.+)/i);
        if (knownApp) {
            return true;
        }
        if (knownLocalTarget) {
            return false;
        }
        if (browserTargeted || url) {
            return false;
        }
        return Boolean(target) && !this.looksLikeLocalPath(target);
    }

    isDeleteAppCommand(input, { browserTargeted, url, knownApp = null }) {
        if (!/\b(delete|remove|uninstall|trash)\b/i.test(input)) {
            return false;
        }

        if (knownApp) {
            return true;
        }

        if (/\b(folder|directory|file|tab|tabs|page|pages|website|websites|site|sites|link|url)\b/i.test(input)) {
            return false;
        }

        const target = this.extractAppTarget(input, /(?:delete|remove|uninstall|trash)\s+(?:app|application|program)?\s*(.+)/i);
        if (browserTargeted || url) {
            return false;
        }
        return Boolean(target) && !this.looksLikeLocalPath(target);
    }

    isListInstalledAppsCommand(input) {
        return (
            /\b(list|show)\b/i.test(input) &&
            /\b(installed apps|installed applications|all apps|all applications)\b/i.test(input)
        ) || /\bwhat apps do i have\b/i.test(input) || /\bwhich apps are installed\b/i.test(input);
    }

    isBrowserCommand(input) {
        const lowerInput = input.toLowerCase();
        return (
            BROWSER_COMMAND_PATTERN.test(input) ||
            lowerInput.includes('safari') ||
            lowerInput.includes('chrome') ||
            lowerInput.includes('browser')
        );
    }

    hasExplicitWebsiteContext(input = '') {
        return (
            /\b(website|websites|url|link|tab|tabs|page|pages|site|sites|browser|safari|chrome)\b/i.test(input) ||
            /\b(https?:\/\/|www\.)/i.test(input)
        );
    }

    isCompactWebsiteShortcut(input = '') {
        return new RegExp(`^(open|close|quit|launch|start|visit|browse)(${COMPACT_WEBSITE_KEYWORDS})\\b`, 'i')
            .test(String(input).trim());
    }

    isBrowserTarget(input, { explicitUrl = null, explicitWebContext = false, aliasUrl = null } = {}) {
        const lowerInput = input.toLowerCase();
        return (
            Boolean(explicitUrl || aliasUrl || (explicitWebContext ? aliasUrl : null)) ||
            lowerInput.includes('safari') ||
            lowerInput.includes('chrome') ||
            lowerInput.includes('browser') ||
            /\b(website|websites|url|link|tab|tabs|page|pages|site|sites)\b/i.test(input)
        );
    }

    extractBrowserName(input) {
        if (/\bchrome\b/i.test(input)) {
            return 'Google Chrome';
        }

        return 'Safari';
    }

    extractUrl(input, options = {}) {
        const { allowAliases = true } = options;
        const urlMatch = input.match(URL_PATTERN);
        if (!urlMatch) {
            return allowAliases ? this.extractWebsiteAliasUrl(input) : null;
        }

        let normalizedUrl = urlMatch[0].trim().replace(/[),.!?]+$/g, '');
        const bareCandidate = normalizedUrl.replace(/^https?:\/\//i, '');
        const lastSegment = bareCandidate.split('/').pop() || '';
        const extension = lastSegment.includes('.') ? lastSegment.split('.').pop().toLowerCase() : '';

        if (!/^https?:\/\//i.test(normalizedUrl) && LOCAL_FILE_EXTENSIONS.has(extension)) {
            return null;
        }

        if (!/^https?:\/\//i.test(normalizedUrl)) {
            normalizedUrl = `https://${normalizedUrl}`;
        }

        return normalizedUrl;
    }

    extractWebsiteAliasUrl(input) {
        const normalizedInput = ` ${String(input).toLowerCase()} `;

        for (const [alias, url] of Object.entries(WEBSITE_ALIASES)) {
            const normalizedAlias = alias.toLowerCase();
            if (normalizedInput.includes(` ${normalizedAlias} `)) {
                return url;
            }
        }

        return null;
    }

    extractSearchRequest(input = '') {
        const normalizedInput = String(input).trim();
        let query = null;
        let site = null;
        let siteLabel = null;
        let searchMode = 'native';
        let domain = null;

        let match = normalizedInput.match(/(?:open\s+)?((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)(?:\s+and)?\s+search(?:\s+for)?\s+(.+)/i);
        if (match) {
            domain = this.normalizeDomain(match[1]);
            site = this.resolveSearchSite(match[1], domain);
            siteLabel = domain || match[1];
            query = match[2];
        }

        if (!query) {
            match = normalizedInput.match(/search\s+((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia|the web|web|browser)\s+for\s+(.+)/i);
            if (match) {
                domain = this.normalizeDomain(match[1]);
                site = this.resolveSearchSite(match[1], domain);
                siteLabel = domain || match[1];
                query = match[2];
            }
        }

        if (!query) {
            match = normalizedInput.match(/search\s+for\s+(.+?)\s+on\s+((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i);
            if (match) {
                domain = this.normalizeDomain(match[2]);
                site = this.resolveSearchSite(match[2], domain);
                siteLabel = domain || match[2];
                query = match[1];
            }
        }

        if (!query) {
            match = normalizedInput.match(/search\s+(.+?)\s+on\s+((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i);
            if (match) {
                domain = this.normalizeDomain(match[2]);
                site = this.resolveSearchSite(match[2], domain);
                siteLabel = domain || match[2];
                query = match[1];
            }
        }

        if (!query) {
            return null;
        }

        const cleanedQuery = String(query).replace(/[.?!]+$/g, '').trim();
        if (!cleanedQuery) {
            return null;
        }

        if (domain && this.isDomain(site)) {
            searchMode = 'site_fallback';
        }

        return {
            site: site || 'google',
            siteLabel: siteLabel || site || 'google',
            browser: this.extractBrowserName(normalizedInput),
            query: cleanedQuery,
            searchMode
        };
    }

    extractYouTubePlayRequest(input = '') {
        const normalizedInput = String(input || '').trim();
        const youtubeTarget = '(?:youtube(?:\\.com)?|you\\s*tube)';
        const playVerb = '(?:(?:start|begin)\\s+)?(?:play|playing|play\\s+me|put\\s+on)';
        let match = normalizedInput.match(new RegExp(`${youtubeTarget}(?:\\s+and)?\\s+${playVerb}\\s+(.+)`, 'i'));

        if (!match) {
            match = normalizedInput.match(new RegExp(`${playVerb}\\s+(.+?)\\s+(?:on|in)\\s+${youtubeTarget}\\b`, 'i'));
        }

        if (!match) {
            match = normalizedInput.match(new RegExp(`(?:open|launch|start)\\s+${youtubeTarget}(?:\\s+and)?\\s+${playVerb}\\s+(.+)`, 'i'));
        }

        if (!match) {
            return null;
        }

        const cleanedQuery = String(match[1] || '')
            .replace(/\b(?:song|video|music\s+video)\b$/i, '')
            .replace(/[.?!,]+$/g, '')
            .trim();
        if (!cleanedQuery) {
            return null;
        }

        return {
            browser: this.extractBrowserName(normalizedInput),
            query: cleanedQuery
        };
    }

    extractMusicTransportRequest(input = '') {
        const normalizedInput = String(input || '').trim().toLowerCase();
        if (!/\b(music|song|track|apple music|player)\b/.test(normalizedInput)) {
            return null;
        }

        if (/\b(pause|stop)\b/.test(normalizedInput)) {
            return { command: 'pause' };
        }
        if (/\b(resume|continue)\b/.test(normalizedInput)) {
            return { command: 'play' };
        }
        if (/\b(next|skip)\b/.test(normalizedInput)) {
            return { command: 'next' };
        }
        if (/\b(previous|back)\b/.test(normalizedInput)) {
            return { command: 'previous' };
        }

        return null;
    }

    extractAppleMusicPlayRequest(input = '') {
        const normalizedInput = String(input || '').trim();
        const lowerInput = normalizedInput.toLowerCase();
        if (/\b(youtube|you tube)\b/i.test(normalizedInput)) {
            return null;
        }

        let query = null;
        let match = normalizedInput.match(/(?:apple\s+music|music)(?:\s+and)?\s+(?:play|put\s+on|start)\s+(.+)/i);
        if (match) {
            query = match[1];
        }

        if (!query) {
            match = normalizedInput.match(/(?:play|put\s+on|start)\s+(.+?)\s+(?:on|in)\s+(?:apple\s+music|music)\b/i);
            if (match) {
                query = match[1];
            }
        }

        if (!query && /\b(?:play|put\s+on|start)\s+(?:some\s+)?music\b/i.test(normalizedInput)) {
            query = '';
        }

        if (!query && /^\s*(?:play|put\s+on|start)\s+(.+)/i.test(normalizedInput) && /\b(song|music|track|album|playlist|artist)\b/i.test(normalizedInput)) {
            match = normalizedInput.match(/^\s*(?:play|put\s+on|start)\s+(.+)/i);
            query = match?.[1] || '';
        }

        if (query === null) {
            return null;
        }

        const cleanedQuery = String(query || '')
            .replace(/\b(?:song|music|track|album|playlist)\b$/i, '')
            .replace(/[.?!,]+$/g, '')
            .trim();

        if (!cleanedQuery && !/\b(play|put on|start)\s+(?:some\s+)?music\b/i.test(lowerInput)) {
            return null;
        }

        return {
            query: cleanedQuery
        };
    }

    extractAppStoreInstallRequest(input = '') {
        const normalizedInput = String(input || '').trim();
        let match = normalizedInput.match(/\b(?:download|install|get)\s+(.+?)\s+(?:from|on|in)\s+(?:the\s+)?app\s+store\b/i);
        if (!match) {
            match = normalizedInput.match(/\b(?:app\s+store)\s+(?:download|install|get|search\s+for)\s+(.+)/i);
        }
        if (!match) {
            match = normalizedInput.match(/\bopen\s+(?:the\s+)?app\s+store\s+(?:and\s+)?(?:search|look\s+up|find)\s+(?:for\s+)?(.+)/i);
        }
        if (!match) {
            return null;
        }

        const appName = String(match[1] || '')
            .replace(/\b(?:app|application)\b$/i, '')
            .replace(/[.?!,]+$/g, '')
            .trim();
        return appName ? { appName } : null;
    }

    extractChatGptRequest(input = '') {
        const normalizedInput = String(input || '').trim();
        let match = normalizedInput.match(/\bopen\s+(?:chat\s*gpt|chatgpt)\s+(?:app\s+)?(?:and\s+)?(?:search|look\s+up|ask)\s+(?:for\s+)?(.+)/i);
        if (match) {
            const query = this.cleanChatGptQuery(match[1]);
            return query ? { query, returnMode: 'as_is' } : null;
        }

        match = normalizedInput.match(/\b(?:ask|use|search)\s+(?:chat\s*gpt|chatgpt)\s+(?:app\s+)?(?:for|about|to answer|and ask|search\s+for)?\s*(.+)/i);
        if (!match) {
            match = normalizedInput.match(/\b(?:chat\s*gpt|chatgpt)\s+(?:app\s+)?(?:answer|search|ask)\s+(.+)/i);
        }
        if (!match) {
            return null;
        }
        const query = this.cleanChatGptQuery(match[1]);
        return query ? { query, returnMode: 'as_is' } : null;
    }

    cleanChatGptQuery(value = '') {
        return String(value || '')
            .replace(/^(?:and\s+)?(?:search|look\s+up|ask)\s+(?:for\s+)?/i, '')
            .replace(/^(?:this|the same question|question)\s*[:,-]?\s*/i, '')
            .replace(/[.?!]+$/g, '')
            .trim();
    }


    buildSearchUrl(searchRequest = {}) {
        const query = encodeURIComponent(searchRequest.query || '');
        const site = searchRequest.site || 'google';

        if (site === 'youtube') {
            return `https://www.youtube.com/results?search_query=${query}`;
        }

        if (site === 'github') {
            return `https://github.com/search?q=${query}`;
        }

        if (site === 'wikipedia') {
            return `https://en.wikipedia.org/w/index.php?search=${query}`;
        }

        if (this.isDomain(site)) {
            return `https://www.google.com/search?q=${encodeURIComponent(`${searchRequest.query || ''} site:${site}`.trim())}`;
        }

        return `https://www.google.com/search?q=${query}`;
    }

    resolveSearchSite(rawValue = '', domain = null) {
        const normalizedRaw = String(rawValue || '').trim().toLowerCase();
        if (SEARCH_SITE_ALIASES[normalizedRaw]) {
            return SEARCH_SITE_ALIASES[normalizedRaw];
        }

        const normalizedDomain = domain || this.normalizeDomain(rawValue);
        if (!normalizedDomain) {
            return 'google';
        }

        if (normalizedDomain.includes('google.')) {
            return 'google';
        }
        if (normalizedDomain.includes('youtube.')) {
            return 'youtube';
        }
        if (normalizedDomain.includes('github.')) {
            return 'github';
        }
        if (normalizedDomain.includes('wikipedia.')) {
            return 'wikipedia';
        }

        return normalizedDomain;
    }

    normalizeDomain(value = '') {
        const normalized = String(value || '')
            .trim()
            .replace(/^https?:\/\//i, '')
            .replace(/^www\./i, '')
            .replace(/[/?#].*$/g, '')
            .replace(/[),.!?]+$/g, '')
            .toLowerCase();
        return this.isDomain(normalized) ? normalized : null;
    }

    isDomain(value = '') {
        return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(String(value || '').trim());
    }

    formatUrlForSpeech(url) {
        return (url || '').replace(/^https?:\/\//i, '');
    }

    formatAppNameForSpeech(action, result = {}) {
        const resultData = result?.data || result;
        return resultData.appName || macTool.normalizeAppQuery(action.appName || '') || action.appName;
    }

    humanizeAutomationError(message = '', actionType = '') {
        const raw = String(message || 'Unknown error').replace(/\s+/g, ' ').trim();
        if (/not allowed to send keystrokes|not authorized to send apple events|operation is not permitted|1002|1743|accessibility|input monitoring/i.test(raw)) {
            if (actionType === 'askChatGPTDesktop') {
                return 'macOS opened ChatGPT, but blocked SUNDAY from typing there. Enable Accessibility and Input Monitoring for the app running SUNDAY, then retry';
            }
            return 'macOS blocked this desktop control. Enable Accessibility and Input Monitoring for the app running SUNDAY, then retry';
        }
        if (/SUNDAY_CHATGPT_OPEN_FAILED|CHATGPT_OPEN_NOT_VERIFIED/i.test(raw)) {
            return 'ChatGPT did not open on your Mac';
        }
        if (/SUNDAY_APPSTORE_OPEN_FAILED|APPSTORE_OPEN_NOT_VERIFIED/i.test(raw)) {
            return 'App Store did not open on your Mac';
        }
        if (/Command failed: osascript/i.test(raw)) {
            return 'macOS rejected the desktop automation request';
        }
        return raw.replace(/[.!?]+$/g, '');
    }

    buildResponse(action, result = {}) {
        const success = result?.success !== false;
        const resultData = result?.data || result;
        const targetBrowser = action.browser || resultData.browser || 'Safari';
        const spokenUrl = this.formatUrlForSpeech(action.url || resultData.url);
        const spokenAppName = this.formatAppNameForSpeech(action, result);
        const errorMessage = this.humanizeAutomationError(result?.message || result?.error || 'Unknown error', action.type);

        if (!success) {
            switch (action.type) {
                case 'openUrl':
                    return `I couldn't open ${spokenUrl || 'that website'} in ${targetBrowser}: ${errorMessage}.`;
                case 'searchInBrowser':
                    return `I couldn't search ${action.siteLabel || action.site || 'that website'} in ${targetBrowser}: ${errorMessage}.`;
                case 'playYoutube':
                    return `I couldn't play ${action.query || 'that video'} on YouTube in ${targetBrowser}: ${errorMessage}.`;
                case 'playAppleMusic':
                    return `I couldn't start ${action.query || 'music'} in Apple Music: ${errorMessage}.`;
                case 'appleMusicControl':
                    return `I couldn't control Apple Music: ${errorMessage}.`;
                case 'prepareAppStoreInstall':
                    return `I couldn't open App Store for ${spokenAppName}: ${errorMessage}.`;
                case 'askChatGPTDesktop':
                    return `I couldn't ask ChatGPT on your Mac: ${errorMessage}.`;
                case 'closeUrl':
                    return `I couldn't close ${spokenUrl || 'that website'} in ${targetBrowser}: ${errorMessage}.`;
                case 'closeCurrentBrowserTab':
                    return `I couldn't close the current tab in ${targetBrowser}: ${errorMessage}.`;
                case 'closeAllBrowserTabs':
                    return `I couldn't close all tabs in ${targetBrowser}: ${errorMessage}.`;
                case 'openBrowser':
                    return `I couldn't open ${targetBrowser}: ${errorMessage}.`;
                case 'closeBrowser':
                    return `I couldn't close ${targetBrowser}: ${errorMessage}.`;
                case 'openApp':
                    return `I couldn't open ${spokenAppName}: ${errorMessage}.`;
                case 'closeApp':
                    return `I couldn't close ${spokenAppName}: ${errorMessage}.`;
                case 'openFile':
                case 'openFolder':
                    return `I couldn't open ${action.targetName || action.path}: ${errorMessage}.`;
                case 'closeLocalItem':
                    return `I couldn't close ${action.targetName || action.path}: ${errorMessage}.`;
                case 'closeCurrentLocalWindow':
                    return `I couldn't close the current file or folder window: ${errorMessage}.`;
                case 'deleteApp':
                    return `I couldn't delete ${spokenAppName}: ${errorMessage}.`;
                default:
                    return `I couldn't complete that Mac action: ${errorMessage}.`;
            }
        }

        switch (action.type) {
            case 'requestDeleteApp':
                return `Are you sure you want to delete ${spokenAppName}? Reply yes to confirm or no to cancel.`;
            case 'confirmPendingAction':
                return `Deleted ${spokenAppName}.`;
            case 'cancelPendingAction':
                return `Cancelled deleting ${spokenAppName}.`;
            case 'openUrl':
                return `Opened ${spokenUrl} in ${targetBrowser}.`;
            case 'searchInBrowser':
                if (action.searchMode === 'site_fallback') {
                    return `Opened a Google site search for ${action.query} on ${action.siteLabel || action.site}.`;
                }
                return `Opened ${action.site === 'youtube' ? 'YouTube' : action.site === 'github' ? 'GitHub' : action.site === 'wikipedia' ? 'Wikipedia' : action.siteLabel || 'Google'} and searched for ${action.query}.`;
            case 'playYoutube':
                return `Playing ${action.query} on YouTube.`;
            case 'playAppleMusic':
                if (/OPENED_APPLE_MUSIC_SEARCH/i.test(String(resultData.stdout || resultData.message || ''))) {
                    return `I opened Apple Music search for ${action.query}. I could not auto-play a library match yet.`;
                }
                return action.query
                    ? `I've started ${action.query} in Apple Music.`
                    : `I've started Apple Music.`;
            case 'appleMusicControl':
                return action.command === 'pause'
                    ? 'Paused Apple Music.'
                    : action.command === 'next'
                        ? 'Skipped to the next track in Apple Music.'
                        : action.command === 'previous'
                            ? 'Went back in Apple Music.'
                            : 'Resumed Apple Music.';
            case 'prepareAppStoreInstall':
                return `I've opened App Store search for ${spokenAppName}. I will not click Get, install, purchase, or enter account details without your confirmation.`;
            case 'askChatGPTDesktop': {
                const reply = String(resultData.reply || '').trim();
                if (reply) {
                    return action.returnMode === 'as_is'
                        ? reply
                        : `I checked ChatGPT and condensed it for you: ${reply}`;
                }
                return 'I opened ChatGPT on your Mac and placed the question there. I could not reliably read the full reply yet, so check the ChatGPT window for the source answer.';
            }
            case 'closeUrl':
                return `Closed ${spokenUrl} in ${targetBrowser}.`;
            case 'closeCurrentBrowserTab':
                return `Closed the current tab in ${targetBrowser}.`;
            case 'closeAllBrowserTabs':
                return `Closed all tabs in ${targetBrowser}.`;
            case 'openBrowser':
                return `Opened ${targetBrowser}.`;
            case 'closeBrowser':
                return `Closed ${targetBrowser}.`;
            case 'openApp':
                return `Opened ${spokenAppName}.`;
            case 'closeApp':
                return `Closed ${spokenAppName}.`;
            case 'deleteApp':
                return `Deleted ${spokenAppName}.`;
            case 'listInstalledApps': {
                const apps = resultData.apps || [];
                if (apps.length === 0) {
                    return 'I could not find any installed apps.';
                }
                return `Installed apps (${apps.length}): ${apps.join(', ')}.`;
            }
            case 'openFile':
                return `Opened ${action.targetName || action.path}.`;
            case 'openFolder':
                return `Opened folder ${action.targetName || action.path}.`;
            case 'closeLocalItem':
                return `Closed ${action.targetName || action.path}.`;
            case 'closeCurrentLocalWindow':
                return `Closed the current file or folder window.`;
            case 'listRunningApps': {
                const apps = resultData.apps || resultData.results || [];
                if (apps.length === 0) {
                    return 'No running apps found.';
                }
                return `Running apps: ${apps.join(', ')}.`;
            }
            case 'screenshot':
                return `Screenshot captured.`;
            case 'volume':
                return `Adjusted the volume.`;
            case 'brightness':
                return `Adjusted the brightness.`;
            case 'command':
                return `Executed the system command.`;
            default:
                return `Completed the Mac action.`;
        }
    }

    buildFastPreview(action = {}) {
        const appName = action.appName || action.targetName || action.path || 'that';
        const browser = action.browser || 'Safari';
        const url = action.url || action.siteLabel || action.site || 'that page';

        switch (action.type) {
            case 'requestDeleteApp':
                return `I'm preparing to delete ${appName}.`;
            case 'openUrl':
                return `I'm opening ${url}.`;
            case 'searchInBrowser':
                return `I'm opening ${action.siteLabel || action.site || 'the browser'} and searching for ${action.query || 'that'}.`;
            case 'playYoutube':
                return `I'm opening YouTube and starting ${action.query || 'that video'}.`;
            case 'playAppleMusic':
                return action.query
                    ? `I'm starting ${action.query} in Apple Music.`
                    : "I'm starting Apple Music.";
            case 'appleMusicControl':
                return "I'm controlling Apple Music.";
            case 'prepareAppStoreInstall':
                return `I'm opening App Store for ${appName}.`;
            case 'askChatGPTDesktop':
                return "I'm asking ChatGPT on your Mac for a second opinion.";
            case 'closeUrl':
                return `I'm closing ${url}.`;
            case 'closeCurrentBrowserTab':
                return `I'm closing the current tab in ${browser}.`;
            case 'closeAllBrowserTabs':
                return `I'm closing the tabs in ${browser}.`;
            case 'openBrowser':
                return `I'm opening ${browser}.`;
            case 'closeBrowser':
                return `I'm closing ${browser}.`;
            case 'openApp':
                return `I'm opening ${appName}.`;
            case 'closeApp':
                return `I'm closing ${appName}.`;
            case 'deleteApp':
                return `I'm deleting ${appName}.`;
            case 'openFile':
            case 'openFolder':
                return `I'm opening ${appName}.`;
            case 'closeLocalItem':
                return `I'm closing ${appName}.`;
            case 'listInstalledApps':
                return "I'm checking installed apps.";
            case 'listRunningApps':
                return "I'm checking running apps.";
            case 'screenshot':
                return "I'm taking a screenshot.";
            default:
                return "I'm getting that done on your Mac.";
        }
    }

    buildToolRequest(action, runtime = {}) {
        const baseRequest = {
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent,
            retry_policy: {
                max_attempts: 1
            }
        };

        switch (action.type) {
            case 'openBrowser':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'openBrowserApp',
                    args: { browser: action.browser || 'Safari' },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'closeBrowser':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'closeBrowserApp',
                    args: { browser: action.browser || 'Safari' },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'openUrl':
            case 'searchInBrowser':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'openUrlInBrowser',
                    args: {
                        url: action.url,
                        browser: action.browser || 'Safari'
                    },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'playYoutube':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'playYouTubeVideo',
                    args: {
                        query: action.query,
                        browser: action.browser || 'Safari'
                    },
                    timeout_ms: 20000,
                    safety_level: 'safe-system'
                };
            case 'playAppleMusic': {
                const safeQuery = macTool.escapeAppleScriptString(action.query || '');
                const searchUrl = `music://music.apple.com/search?term=${action.encodedQuery || ''}`;
                const safeSearchUrl = macTool.escapeAppleScriptString(searchUrl);
                const script = action.query
                    ? `
tell application "Music"
    activate
    set foundTracks to {}
    try
        set foundTracks to search library playlist 1 for "${safeQuery}" only songs
    end try
    if (count of foundTracks) > 0 then
        play item 1 of foundTracks
        return "PLAYING_LIBRARY_MATCH"
    else
        do shell script "open " & quoted form of "${safeSearchUrl}"
        return "OPENED_APPLE_MUSIC_SEARCH"
    end if
end tell
`
                    : `
tell application "Music"
    activate
    try
        if player state is paused then
            play
            return "APPLE_MUSIC_RESUMED"
        end if
        play
        return "APPLE_MUSIC_PLAYING"
    on error errMsg
        try
            play first track of library playlist 1
            return "APPLE_MUSIC_LIBRARY_STARTED"
        on error
            return "APPLE_MUSIC_OPENED_NO_TRACK: " & errMsg
        end try
    end try
end tell
`;
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: { script },
                    timeout_ms: 15000,
                    safety_level: 'safe-system'
                };
            }
            case 'appleMusicControl': {
                const commandScripts = {
                    pause: 'pause',
                    play: 'play',
                    next: 'next track',
                    previous: 'previous track'
                };
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: {
                        script: `
tell application "Music"
    activate
    ${commandScripts[action.command] || 'play'}
end tell
`
                    },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            }
            case 'prepareAppStoreInstall': {
                const appStoreUrl = `macappstore://itunes.apple.com/search?term=${action.encodedQuery || ''}`;
                const safeAppStoreUrl = macTool.escapeAppleScriptString(appStoreUrl);
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: {
                        script: `
set targetUrl to "${safeAppStoreUrl}"
open location targetUrl
delay 1.5
tell application "System Events"
    if exists process "App Store" then
        return "SUNDAY_APPSTORE_OPENED"
    end if
end tell
return "SUNDAY_APPSTORE_OPEN_FAILED"
`
                    },
                    timeout_ms: 12000,
                    safety_level: 'safe-system'
                };
            }
            case 'askChatGPTDesktop': {
                const safeQuery = macTool.escapeAppleScriptString(action.query || '');
                const script = `
set queryText to "${safeQuery}"
set the clipboard to queryText
set didOpenChatGPT to false
try
    do shell script "open -b " & quoted form of "com.openai.chat"
    set didOpenChatGPT to true
on error
    try
        do shell script "open -a " & quoted form of "ChatGPT"
        set didOpenChatGPT to true
    end try
end try
delay 2
tell application "System Events"
    if not (exists process "ChatGPT") then
        return "SUNDAY_CHATGPT_OPEN_FAILED"
    end if
    tell process "ChatGPT"
        set frontmost to true
    end tell
    delay 0.3
    try
        tell process "ChatGPT" to get front window
    on error
        keystroke "n" using command down
        delay 1
    end try
    set didClickComposer to false
    try
        tell process "ChatGPT"
            set frontWindow to front window
            set windowPosition to value of attribute "AXPosition" of frontWindow
            set windowSize to value of attribute "AXSize" of frontWindow
            set inputX to (item 1 of windowPosition) + 140
            set inputY to (item 2 of windowPosition) + (item 2 of windowSize) - 72
            click at {inputX, inputY}
            set didClickComposer to true
        end tell
    end try
    delay 0.2
    keystroke "v" using command down
    delay 0.8
    set sentMessage to false
    tell process "ChatGPT"
        try
            click (first button of front window whose description is "Send message")
            set sentMessage to true
        end try
        if sentMessage is false then
            try
                click (first button of front window whose name is "Send message")
                set sentMessage to true
            end try
        end if
        if sentMessage is false then
            try
                click (first button of front window whose description contains "Send")
                set sentMessage to true
            end try
        end if
    end tell
    if sentMessage is false then
        try
            tell process "ChatGPT"
                set frontWindow to front window
                set windowPosition to value of attribute "AXPosition" of frontWindow
                set windowSize to value of attribute "AXSize" of frontWindow
                set sendX to (item 1 of windowPosition) + (item 1 of windowSize) - 42
                set sendY to (item 2 of windowPosition) + (item 2 of windowSize) - 42
                click at {sendX, sendY}
                set sentMessage to true
            end tell
        end try
    end if
    if sentMessage is false then
        key code 36
        delay 0.4
    end if
    if sentMessage is false then
        key code 36 using command down
    end if
end tell
delay 12
set readableText to ""
try
    tell application "System Events"
        tell process "ChatGPT"
            set readableText to (value of static texts of front window as text)
        end tell
    end tell
end try
return "SUNDAY_CHATGPT_SUBMITTED|" & readableText
`;
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: { script },
                    timeout_ms: 20000,
                    safety_level: 'safe-system'
                };
            }
            case 'closeUrl':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'closeUrlInBrowser',
                    args: {
                        url: action.url,
                        browser: action.browser || 'Safari'
                    },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'closeCurrentBrowserTab':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'closeCurrentTab',
                    args: { browser: action.browser || 'Safari' },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'closeAllBrowserTabs':
                return {
                    ...baseRequest,
                    tool: 'browser',
                    action: 'closeAllTabs',
                    args: { browser: action.browser || 'Safari' },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'openApp':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'openApp',
                    args: { appName: action.appName },
                    timeout_ms: 10000,
                    safety_level: 'safe-system'
                };
            case 'closeApp':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'quitApp',
                    args: { appName: action.appName },
                    timeout_ms: 15000,
                    safety_level: 'guarded-system'
                };
            case 'deleteApp':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'deleteApp',
                    args: { appName: action.appName },
                    timeout_ms: 15000,
                    safety_level: 'guarded-system'
                };
            case 'openFile':
            case 'openFolder':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'openLocalItem',
                    args: {
                        targetPath: action.path
                    },
                    timeout_ms: 20000,
                    safety_level: 'safe-system'
                };
            case 'closeLocalItem':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'closeLocalItem',
                    args: {
                        target: action.path || action.targetName
                    },
                    timeout_ms: 20000,
                    safety_level: 'safe-system'
                };
            case 'closeCurrentLocalWindow':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'closeFrontWindow',
                    args: {},
                    timeout_ms: 15000,
                    safety_level: 'safe-system'
                };
            case 'listRunningApps':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'getRunningApps',
                    args: {},
                    timeout_ms: 5000,
                    safety_level: 'safe-read'
                };
            case 'listInstalledApps':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'listInstalledApps',
                    args: {},
                    timeout_ms: 5000,
                    safety_level: 'safe-read'
                };
            case 'volume':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: {
                        script: action.level === 'up'
                            ? 'set volume output volume (output volume of (get volume settings)) + 10'
                            : action.level === 'down'
                            ? 'set volume output volume (output volume of (get volume settings)) - 10'
                            : `set volume output volume ${action.level}`
                    },
                    timeout_ms: 5000,
                    safety_level: 'safe-system'
                };
            case 'brightness':
                return {
                    ...baseRequest,
                    tool: 'mac',
                    action: 'executeAppleScript',
                    args: {
                        script: action.level === 'up'
                            ? 'tell application "System Events" to key code 144'
                            : action.level === 'down'
                            ? 'tell application "System Events" to key code 145'
                            : 'tell application "System Events" to key code 107'
                    },
                    timeout_ms: 5000,
                    safety_level: 'safe-system'
                };
            case 'command':
                return {
                    ...baseRequest,
                    tool: 'terminal',
                    action: 'executeCommand',
                    args: {
                        command: action.command
                    },
                    timeout_ms: 15000,
                    safety_level: 'shell-guarded'
                };
            default:
                return null;
        }
    }

    async executeAction(action, runtime = {}) {
        if (action.type === 'screenshot') {
            return await this.takeScreenshot(runtime);
        }

        if (action.type === 'requestDeleteApp') {
            const normalizedAppName = macTool.normalizeAppQuery(action.appName || '') || action.appName;
            this.pendingConfirmation = {
                type: 'deleteApp',
                appName: normalizedAppName,
                createdAt: Date.now(),
                expiresAt: Date.now() + 120000
            };

            return {
                success: true,
                requiresConfirmation: true,
                appName: normalizedAppName
            };
        }

        if (action.type === 'cancelPendingAction') {
            const confirmation = this.getPendingConfirmation();
            const appName = confirmation?.appName || action.confirmation?.appName;
            this.clearPendingConfirmation();
            return {
                success: true,
                cancelled: true,
                appName
            };
        }

        if (action.type === 'confirmPendingAction') {
            const confirmation = this.getPendingConfirmation();
            if (!confirmation) {
                return {
                    success: false,
                    message: 'There is no pending action to confirm.',
                    error_code: 'NO_PENDING_CONFIRMATION',
                    recoverable: true
                };
            }

            this.clearPendingConfirmation();
            const confirmedAction = {
                type: confirmation.type,
                appName: confirmation.appName
            };

            const request = this.buildToolRequest(confirmedAction, runtime);
            const result = await toolManager.execute(request);
            if (result.success) {
                result.data = {
                    ...(result.data || {}),
                    appName: confirmation.appName
                };
            }
            return result;
        }

        const request = this.buildToolRequest(action, runtime);
        if (!request) {
            return {
                success: false,
                message: 'Unknown action type',
                error_code: 'ACTION_NOT_FOUND',
                recoverable: false
            };
        }

        const result = await toolManager.execute(request);
        if ((action.type === 'openFile' || action.type === 'openFolder') && result.success) {
            result.data = {
                ...(result.data || {}),
                path: action.path,
                targetName: action.targetName || action.path
            };
        }
        if (action.type === 'closeLocalItem' && result.success) {
            result.data = {
                ...(result.data || {}),
                targetName: action.targetName || action.path
            };
        }
        if (action.type === 'listInstalledApps' && result.success) {
            const apps = Array.isArray(result.data) ? result.data : (result.data?.apps || []);
            result.data = {
                apps: apps.map((app) => typeof app === 'string' ? app : app.appName).filter(Boolean)
            };
        }
        if (action.type === 'prepareAppStoreInstall' && result.success) {
            const stdout = String(result.data?.stdout || result.stdout || '');
            if (!/SUNDAY_APPSTORE_OPENED/i.test(stdout)) {
                result.success = false;
                result.message = 'App Store did not open on the Mac.';
                result.error = result.message;
                result.error_code = 'APPSTORE_OPEN_NOT_VERIFIED';
                result.recoverable = true;
            }
        }
        if (action.type === 'askChatGPTDesktop' && result.success) {
            const rawText = String(result.data?.stdout || result.stdout || '').replace(/\s+/g, ' ').trim();
            if (/SUNDAY_CHATGPT_OPEN_FAILED/i.test(rawText)) {
                result.success = false;
                result.message = 'ChatGPT did not open on the Mac.';
                result.error = result.message;
                result.error_code = 'CHATGPT_OPEN_NOT_VERIFIED';
                result.recoverable = true;
                return result;
            }
            const cleanedReply = this.extractReadableChatGptReply(rawText, action.query, {
                asIs: action.returnMode === 'as_is'
            });
            result.data = {
                ...(result.data || {}),
                reply: cleanedReply
            };
        }
        return result;
    }

    extractReadableChatGptReply(rawText = '', query = '', options = {}) {
        const text = String(rawText || '')
            .replace(/\bSUNDAY_CHATGPT_SUBMITTED\|?/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        if (!text) {
            return '';
        }

        let cleaned = text;
        if (!options.asIs) {
            const queryWords = String(query || '').split(/\s+/).filter(Boolean).slice(0, 8);
            for (const word of queryWords) {
                cleaned = cleaned.replace(new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'ig'), ' ');
            }
        }

        cleaned = options.asIs
            ? cleaned
                .replace(/\b(?:Message ChatGPT|Send message|New chat)\b/gi, ' ')
                .replace(/\s+/g, ' ')
                .trim()
            : cleaned
                .replace(/\b(ChatGPT|Message ChatGPT|Send message|New chat|Search|Library)\b/gi, ' ')
                .replace(/\s+/g, ' ')
                .trim();

        if (cleaned.length < (options.asIs ? 2 : 80)) {
            return '';
        }

        const limit = options.asIs ? 6000 : 700;
        return cleaned.length <= limit ? cleaned : `${cleaned.slice(0, limit - 3)}...`;
    }

    async takeScreenshot(runtime = {}) {
        const os = require('os');
        const path = require('path');

        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const screenshotPath = path.join(os.homedir(), 'Desktop', `screenshot-${timestamp}.png`);

        const result = await toolManager.execute({
            tool: 'terminal',
            action: 'executeCommand',
            args: {
                command: `screencapture -x "${screenshotPath}"`
            },
            timeout_ms: 10000,
            safety_level: 'safe-system',
            retry_policy: {
                max_attempts: 1
            },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });

        if (result.success) {
            result.data = {
                ...(result.data || {}),
                path: screenshotPath
            };
        }

        return result;
    }

    async getRunningApps() {
        return await macTool.getRunningApps();
    }

    async isAppRunning(appName) {
        return await macTool.isAppRunning(appName);
    }

    getStatus() {
        return {
            agent: this.name,
            active: true,
            pendingConfirmation: Boolean(this.getPendingConfirmation()),
            capabilities: [
                'openBrowser',
                'openUrl',
                'openApp',
                'closeApp',
                'playAppleMusic',
                'appleMusicControl',
                'prepareAppStoreInstall',
                'askChatGPTDesktop',
                'listInstalledApps',
                'openFile',
                'openFolder',
                'screenshot',
                'volume',
                'brightness',
                'command'
            ]
        };
    }
}

const rexAgent = new RexAgent();

module.exports = rexAgent;
