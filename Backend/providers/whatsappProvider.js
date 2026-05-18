const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { chromium } = require('playwright');
const settingsManager = require('../core/settingsManager');

const SEARCH_BOX_SELECTORS = [
    '[aria-label="Search input textbox"]',
    '[aria-label="Search or start new chat"]',
    '[aria-label="Search"]',
    '[data-testid="chat-list-search"]',
    '[data-testid="chat-list-search-container"] input',
    '[data-testid="chat-list-search-container"] [contenteditable="true"]',
    'div[role="textbox"][contenteditable="true"]',
    'div[contenteditable="true"][data-tab]'
];

const COMPOSER_SELECTORS = [
    'footer div[contenteditable="true"][data-tab]',
    'footer div[role="textbox"][contenteditable="true"]',
    '[aria-label="Type a message"]',
    'footer div[contenteditable="true"]'
];

const CHROME_EXECUTABLE_CANDIDATES = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary'
];

class WhatsAppProvider {
    constructor() {
        this.context = null;
        this.page = null;
        this.sessionDir = null;
        this.sessionOwnerPid = process.pid;
    }

    getOwnershipFile(sessionDir) {
        return path.join(sessionDir, '.sunday-whatsapp-owner.json');
    }

    isPidAlive(pid) {
        if (!pid || typeof pid !== 'number') {
            return false;
        }

        try {
            process.kill(pid, 0);
            return true;
        } catch (error) {
            return false;
        }
    }

    readOwnership(sessionDir) {
        const ownerFile = this.getOwnershipFile(sessionDir);
        if (!fs.existsSync(ownerFile)) {
            return null;
        }

        try {
            return JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
        } catch (error) {
            return null;
        }
    }

    releaseOwnership(sessionDir) {
        if (!sessionDir) {
            return;
        }

        const ownerFile = this.getOwnershipFile(sessionDir);
        const existingOwner = this.readOwnership(sessionDir);
        if (!existingOwner || existingOwner.pid !== this.sessionOwnerPid) {
            return;
        }

        try {
            fs.rmSync(ownerFile, { force: true });
        } catch (error) {
            // best effort
        }
    }

    acquireOwnership(sessionDir) {
        const ownerFile = this.getOwnershipFile(sessionDir);
        const existingOwner = this.readOwnership(sessionDir);
        if (existingOwner && existingOwner.pid !== this.sessionOwnerPid && this.isPidAlive(existingOwner.pid)) {
            const error = new Error('WhatsApp automation profile is already in use.');
            error.code = 'SESSION_IN_USE';
            throw error;
        }

        try {
            fs.writeFileSync(ownerFile, JSON.stringify({
                pid: this.sessionOwnerPid,
                createdAt: new Date().toISOString()
            }, null, 2), 'utf8');
        } catch (error) {
            const wrapped = new Error(`Could not acquire WhatsApp session ownership: ${error.message}`);
            wrapped.code = 'SESSION_IN_USE';
            throw wrapped;
        }
    }

    isProfileProcessRunning(sessionDir) {
        if (!sessionDir) {
            return false;
        }

        try {
            const output = childProcess.execFileSync('/usr/bin/pgrep', ['-af', sessionDir], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore']
            });
            return Boolean(String(output || '').trim());
        } catch (error) {
            return false;
        }
    }

    clearStaleProfileLocks(sessionDir) {
        const lockArtifacts = [
            'SingletonLock',
            'SingletonCookie',
            'SingletonSocket',
            path.join('Default', 'LOCK')
        ];

        for (const artifact of lockArtifacts) {
            try {
                fs.rmSync(path.join(sessionDir, artifact), { force: true, recursive: true });
            } catch (error) {
                // Best-effort cleanup for stale Chromium singleton files.
            }
        }
    }

    async closeContext() {
        const sessionDir = this.sessionDir;
        const activeContext = this.context;
        const activeBrowser = activeContext?.browser ? activeContext.browser() : null;
        this.page = null;
        this.context = null;

        if (activeContext) {
            try {
                await activeContext.close();
            } catch (error) {
                // Best effort close for automation browser lifecycle.
            }
        }

        if (activeBrowser) {
            try {
                await activeBrowser.close();
            } catch (error) {
                // Best effort close for automation browser lifecycle.
            }
        }

        await new Promise((resolve) => setTimeout(resolve, 300));

        if (sessionDir) {
            this.clearStaleProfileLocks(sessionDir);
            this.releaseOwnership(sessionDir);
        }
    }

    async ensureContext(debugVisible = false) {
        if (this.context) {
            try {
                this.context.pages();
                return this.context;
            } catch (error) {
                this.context = null;
                this.page = null;
            }
        }

        const settings = settingsManager.getSettings();
        const sessionDir = settings.whatsapp?.sessionDir || path.join(__dirname, '..', '.runtime', 'whatsapp-profile');
        fs.mkdirSync(sessionDir, { recursive: true });
        this.sessionDir = sessionDir;
        this.acquireOwnership(sessionDir);
        const executablePath = CHROME_EXECUTABLE_CANDIDATES.find((candidate) => fs.existsSync(candidate));
        const channel = executablePath && executablePath.includes('Google Chrome Canary')
            ? undefined
            : (executablePath ? 'chrome' : undefined);

        const launchOptions = {
            headless: !debugVisible,
            viewport: { width: 1440, height: 960 },
            executablePath: channel ? undefined : executablePath,
            channel,
            args: ['--no-sandbox', '--disable-setuid-sandbox']
        };

        try {
            this.context = await chromium.launchPersistentContext(sessionDir, launchOptions);
        } catch (error) {
            const message = String(error?.message || '');
            if (!/ProcessSingleton|SingletonLock/i.test(message)) {
                this.releaseOwnership(sessionDir);
                throw error;
            }

            if (this.isProfileProcessRunning(sessionDir)) {
                this.releaseOwnership(sessionDir);
                const inUseError = new Error('WhatsApp session is already open in another Chrome process.');
                inUseError.code = 'SESSION_IN_USE';
                throw inUseError;
            }

            this.clearStaleProfileLocks(sessionDir);
            try {
                this.context = await chromium.launchPersistentContext(sessionDir, launchOptions);
            } catch (retryError) {
                this.releaseOwnership(sessionDir);
                throw retryError;
            }
        }

        return this.context;
    }

    async getPage(debugVisible = false) {
        const context = await this.ensureContext(debugVisible);
        if (this.page) {
            try {
                if (!this.page.isClosed()) {
                    return this.page;
                }
            } catch (error) {
                this.page = null;
            }
        }

        let existingPage = null;
        try {
            existingPage = context.pages().find((page) => !page.isClosed());
        } catch (error) {
            this.context = null;
            const restartedContext = await this.ensureContext(debugVisible);
            existingPage = restartedContext.pages().find((page) => !page.isClosed());
            this.page = existingPage || await restartedContext.newPage();
            return this.page;
        }
        this.page = existingPage || await context.newPage();
        return this.page;
    }

    async waitForAnyVisibleSelector(page, selectors = [], timeoutMs = 15000) {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
            for (const selector of selectors) {
                try {
                    const locator = page.locator(selector).first();
                    if (await locator.isVisible({ timeout: 250 })) {
                        return { selector, locator };
                    }
                } catch (error) {
                    // keep trying other selectors until timeout
                }
            }
            await page.waitForTimeout(200);
        }

        return null;
    }

    async gotoWhatsApp(page) {
        await page.goto('https://web.whatsapp.com/', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
    }

    async waitForLoadingScreenToClear(page, timeoutMs = 45000) {
        const loadingSelector = '[data-testid="wa-web-loading-screen"]';
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            try {
                const loadingScreen = page.locator(loadingSelector).first();
                const visible = await loadingScreen.isVisible({ timeout: 250 }).catch(() => false);
                if (!visible) {
                    return true;
                }
            } catch (error) {
                return true;
            }

            await page.waitForTimeout(250);
        }

        return false;
    }

    async checkAvailability(options = {}) {
        const attempt = Number(options.attempt || 1);
        const keepOpen = Boolean(options.keepOpen);
        try {
            const settings = settingsManager.getSettings();
            const debugVisible = typeof options.debugVisible === 'boolean'
                ? options.debugVisible
                : Boolean(settings.whatsapp?.debugVisible);
            const page = await this.getPage(debugVisible);
            await this.gotoWhatsApp(page);
            let searchBox = await this.waitForAnyVisibleSelector(page, SEARCH_BOX_SELECTORS, 1800);

            if (!searchBox) {
                await this.waitForLoadingScreenToClear(page, 3500);
                searchBox = await this.waitForAnyVisibleSelector(page, SEARCH_BOX_SELECTORS, 2500);
            }

            if (searchBox) {
                const result = {
                    success: true,
                    available: true,
                    loggedIn: true,
                    page
                };
                if (!keepOpen) {
                    await this.closeContext();
                    delete result.page;
                }
                return result;
            }

            const loginRequired = await page.evaluate(() => {
                const bodyText = document.body?.innerText || '';
                return /Use WhatsApp on your computer|Scan the QR code|Keep your phone connected/i.test(bodyText)
                    || Boolean(document.querySelector('canvas[aria-label*="Scan"]'));
            }).catch(() => false);

            const likelyReady = await page.evaluate(() => {
                const bodyText = document.body?.innerText || '';
                const hasChatList = Boolean(document.querySelector('[data-testid="chat-list"]'));
                const hasSidePanel = Boolean(document.querySelector('#side'));
                const hasAnyTextbox = Array.from(document.querySelectorAll('[contenteditable="true"], [role="textbox"]'))
                    .some((node) => node instanceof HTMLElement && node.offsetParent !== null);
                const hasReadyText = /Search or start new chat|Search|Chats|Message yourself/i.test(bodyText);
                return hasChatList || hasSidePanel || (hasAnyTextbox && hasReadyText);
            }).catch(() => false);

            if (likelyReady) {
                const result = {
                    success: true,
                    available: true,
                    loggedIn: true,
                    page
                };
                if (!keepOpen) {
                    await this.closeContext();
                    delete result.page;
                }
                return result;
            }

            if (loginRequired) {
                if (!keepOpen) {
                    await this.closeContext();
                }
                return {
                    success: false,
                    available: false,
                    loggedIn: false,
                    error: 'WhatsApp needs login on this Mac.',
                    error_code: 'LOGIN_REQUIRED'
                };
            }

            if (!keepOpen) {
                await this.closeContext();
            }
            return {
                success: false,
                available: false,
                loggedIn: false,
                error: 'WhatsApp Web is not ready.',
                error_code: 'WHATSAPP_UNAVAILABLE'
            };
        } catch (error) {
            const errorText = String(error.message || '');
            const staleContext = /Target page, context or browser has been closed|Browser has been closed|Target closed/i.test(errorText);
            if (staleContext && attempt < 2) {
                await this.closeContext();
                return this.checkAvailability({
                    ...options,
                    attempt: attempt + 1
                });
            }
            if (!keepOpen) {
                await this.closeContext();
            }
            return {
                success: false,
                available: false,
                loggedIn: false,
                error: /SESSION_IN_USE|already in use|already open in another Chrome process/i.test(errorText)
                    ? 'WhatsApp session is already open in another Chrome window.'
                    : /database is locked|ProcessSingleton|SingletonLock|Target page, context or browser has been closed/i.test(errorText)
                        ? 'WhatsApp session storage needs recovery on this Mac.'
                    : (error.message || 'WhatsApp automation is unavailable.'),
                error_code: /SESSION_IN_USE|already in use|already open in another Chrome process/i.test(errorText)
                    ? 'SESSION_IN_USE'
                    : /database is locked|ProcessSingleton|SingletonLock|Target page, context or browser has been closed/i.test(errorText)
                        ? 'SESSION_RECOVERY_REQUIRED'
                    : 'WHATSAPP_UNAVAILABLE'
            };
        }
    }

    async resolveChatCandidate(page, contactName) {
        const searchControl = await this.waitForAnyVisibleSelector(page, SEARCH_BOX_SELECTORS, 6000);
        if (!searchControl) {
            return {
                success: false,
                error: 'WhatsApp search is unavailable.',
                error_code: 'WHATSAPP_SEARCH_UNAVAILABLE'
            };
        }

        await searchControl.locator.click({ force: true });
        const selectAll = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
        await page.keyboard.press(selectAll).catch(() => {});
        await page.keyboard.press('Backspace').catch(() => {});
        await searchControl.locator.fill(contactName).catch(async () => {
            await page.keyboard.insertText(contactName);
        });
        await page.waitForTimeout(1500);

        const matches = await page.evaluate((expectedName) => {
            const normalizedExpected = String(expectedName || '').trim().toLowerCase();
            const rowNodes = Array.from(document.querySelectorAll('[data-testid^="list-item-"]'));
            const titles = rowNodes.map((row) => {
                const titleNode = row.querySelector('[data-testid="cell-frame-title"] [title], [data-testid="cell-frame-title"] span, [data-testid="cell-frame-title"]');
                const value = String(
                    titleNode?.getAttribute?.('title')
                    || titleNode?.textContent
                    || ''
                ).trim();
                return value ? { value, title: value } : null;
            }).filter(Boolean);

            const uniqueTitles = Array.from(new Map(titles.map((item) => [item.value.toLowerCase(), item.value])).values());
            const exact = uniqueTitles.filter((title) => title.toLowerCase() === normalizedExpected);
            const partial = uniqueTitles.filter((title) => title.toLowerCase().includes(normalizedExpected));

            return {
                exact,
                partial
            };
        }, contactName);

        if (matches.exact.length === 0 && matches.partial.length === 0) {
            return {
                success: false,
                error: `No WhatsApp contact matched ${contactName}.`,
                error_code: 'CONTACT_NOT_FOUND'
            };
        }

        if (matches.exact.length > 1 || (matches.exact.length === 0 && matches.partial.length > 1)) {
            return {
                success: false,
                error: `I found multiple WhatsApp contacts for ${contactName}.`,
                error_code: 'CONTACT_AMBIGUOUS',
                candidates: matches.exact.length > 1 ? matches.exact : matches.partial
            };
        }

        const chosenTitle = matches.exact[0] || matches.partial[0];
        const titleLiteral = chosenTitle.replace(/"/g, '\\"');
        const rowLocator = page.locator(
            `xpath=//div[starts-with(@data-testid,"list-item-")][.//span[@title="${titleLiteral}"] or .//div[@data-testid="cell-frame-title" and normalize-space()="${titleLiteral}"]]`
        ).first();

        let rowClicked = false;
        try {
            if (await rowLocator.count()) {
                await rowLocator.click({ timeout: 5000 });
                rowClicked = true;
            }
        } catch (error) {
            rowClicked = false;
        }

        if (!rowClicked) {
            await page.locator(`[title="${titleLiteral}"]`).first().click({ timeout: 5000 }).catch(() => {});
        }

        await page.waitForTimeout(1000);

        return {
            success: true,
            title: chosenTitle
        };
    }

    async getOutgoingMessageSnapshot(page) {
        return page.evaluate(() => {
            const normalizeMessageText = (rawText) => {
                const text = String(rawText || '')
                    .replace(/\u200e/g, '')
                    .trim();
                if (!text) return '';

                const lines = text
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean);

                while (lines.length > 1 && /^(?:\d{1,2}:\d{2})(?:\s*[ap]m)?$/i.test(lines[lines.length - 1])) {
                    lines.pop();
                }

                return lines.join('\n').replace(/[ \t]+/g, ' ').trim();
            };

            const nestedContainers = Array.from(document.querySelectorAll('.message-out [data-testid="msg-container"]'));
            const containers = nestedContainers.length > 0
                ? nestedContainers
                : Array.from(document.querySelectorAll('.message-out'));
            const normalizedTexts = containers
                .map((node) => normalizeMessageText(node.innerText || ''))
                .filter(Boolean);

            return {
                count: containers.length,
                texts: normalizedTexts.slice(-12),
                lastText: normalizedTexts[normalizedTexts.length - 1] || ''
            };
        }).catch(() => ({
            count: 0,
            texts: [],
            lastText: ''
        }));
    }

    async sendMessage(contact, message, options = {}) {
        const keepOpen = Boolean(options.keepOpen);
        try {
            const availability = await this.checkAvailability({
                ...options,
                keepOpen: true
            });
            if (!availability.success) {
                return availability;
            }

            const page = availability.page;
            await this.waitForLoadingScreenToClear(page, 45000);
            const resolvedChat = await this.resolveChatCandidate(page, contact.whatsappName || contact.displayName);
            if (!resolvedChat.success) {
                return resolvedChat;
            }

            const composer = await this.waitForAnyVisibleSelector(page, COMPOSER_SELECTORS, 6000);
            if (!composer) {
                return {
                    success: false,
                    error: 'WhatsApp message composer is unavailable.',
                    error_code: 'WHATSAPP_COMPOSER_UNAVAILABLE'
                };
            }

            const expectedText = String(message || '').replace(/\r\n/g, '\n').trim();
            const beforeSnapshot = await this.getOutgoingMessageSnapshot(page);
            await composer.locator.click({ force: true });
            const selectAll = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
            await page.keyboard.press(selectAll).catch(() => {});
            await page.keyboard.press('Backspace').catch(() => {});
            await page.keyboard.insertText(message);
            await page.keyboard.press('Enter');
            await page.waitForTimeout(350);

            let verifyResult = null;
            const verificationStartedAt = Date.now();
            while (Date.now() - verificationStartedAt < 9000) {
                const afterSnapshot = await this.getOutgoingMessageSnapshot(page);
                const countIncreased = afterSnapshot.count > beforeSnapshot.count;
                const latestMatches = afterSnapshot.lastText === expectedText;
                const newMatchingMessage = countIncreased && latestMatches;

                if (newMatchingMessage) {
                    verifyResult = {
                        verification: 'outgoing_bubble_verified',
                        beforeCount: beforeSnapshot.count,
                        afterCount: afterSnapshot.count,
                        text: afterSnapshot.lastText
                    };
                    break;
                }

                await page.waitForTimeout(300);
            }

            if (!verifyResult) {
                return {
                    success: false,
                    error: 'I could not verify that the WhatsApp message was sent.',
                    error_code: 'SEND_NOT_VERIFIED'
                };
            }

            return {
                success: true,
                provider: 'whatsapp',
                verification: verifyResult.verification,
                contact: {
                    ...contact,
                    whatsappName: resolvedChat.title
                },
                message
            };
        } finally {
            if (!keepOpen) {
                await this.closeContext();
            }
        }
    }

    reportResult(result = {}) {
        if (!result.success) {
            return {
                success: false,
                message: result.error || 'WhatsApp could not send the message.',
                error_code: result.error_code || 'WHATSAPP_SEND_FAILED'
            };
        }

        return {
            success: true,
            message: `WhatsApp message sent to ${result.contact?.whatsappName || result.contact?.displayName}.`,
            provider: 'whatsapp',
            verification: result.verification || 'dom_sent_state'
        };
    }
}

module.exports = new WhatsAppProvider();
