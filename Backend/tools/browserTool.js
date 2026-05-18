const { chromium } = require('playwright');
const actionLogger = require('../logs/actionLogger');
const macTool = require('./macTool');

class BrowserTool {
    constructor() {
        this.name = 'browserTool';
        this.browser = null;
        this.context = null;
        this.pageMap = new Map();
        this.pageCounter = 0;
    }

    registerPage(page) {
        const pageId = `page_${Date.now()}_${this.pageCounter += 1}`;
        this.pageMap.set(pageId, page);
        page.once('close', () => {
            this.pageMap.delete(pageId);
        });
        return pageId;
    }

    getPage(pageId) {
        if (pageId && this.pageMap.has(pageId)) {
            return this.pageMap.get(pageId);
        }

        const pages = this.context ? this.context.pages() : [];
        return pages[pages.length - 1] || null;
    }

    buildFailure({ action, error, selector = null, text = null, candidates = [] }) {
        const rawMessage = String(error?.message || error || 'Unknown browser error').replace(/\s+/g, ' ').trim();
        const timeout = /timeout/i.test(rawMessage);
        const detached = /detached|closed|Target page/i.test(rawMessage);
        const target = selector || text || 'target';
        let recovery = `I could not ${action} "${target}".`;

        if (timeout) {
            recovery += ' The page loaded, but that element was not visible or clickable in time.';
        } else if (detached) {
            recovery += ' The page or element changed while I was acting.';
        } else {
            recovery += ` ${rawMessage}`;
        }

        if (candidates.length > 0) {
            recovery += ` I can see nearby targets: ${candidates.slice(0, 5).map(item => item.label || item.selector).filter(Boolean).join(', ')}.`;
        }

        return {
            success: false,
            error: recovery,
            rawError: rawMessage,
            recovery,
            candidates
        };
    }

    async getActionableElements(page, limit = 12) {
        if (!page) {
            return [];
        }

        try {
            return await page.evaluate((maxItems) => {
                const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
                const selectorFor = (node) => {
                    if (node.id) return `#${CSS.escape(node.id)}`;
                    if (node.name) return `${node.tagName.toLowerCase()}[name="${CSS.escape(node.name)}"]`;
                    const label = clean(node.getAttribute('aria-label') || node.innerText || node.value || node.placeholder);
                    return label ? `${node.tagName.toLowerCase()} "${label.slice(0, 40)}"` : node.tagName.toLowerCase();
                };

                return Array.from(document.querySelectorAll('button, a, input, textarea, select, [role="button"], [tabindex]'))
                    .filter((node) => {
                        const rect = node.getBoundingClientRect();
                        const style = window.getComputedStyle(node);
                        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
                    })
                    .slice(0, maxItems)
                    .map((node) => ({
                        selector: selectorFor(node),
                        label: clean(node.getAttribute('aria-label') || node.innerText || node.value || node.placeholder || node.name || node.id),
                        tag: node.tagName.toLowerCase(),
                        type: node.type || node.getAttribute('role') || ''
                    }));
            }, limit);
        } catch {
            return [];
        }
    }

    async resolveInputSelector(page, selector, text = '') {
        if (!page || !selector) {
            return selector;
        }

        try {
            await page.locator(selector).first().waitFor({ state: 'attached', timeout: 750 });
            return selector;
        } catch {}

        const escaped = String(selector || '').replace(/["\\]/g, '\\$&');
        const fallback = await page.evaluate((labelText) => {
            const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
            const wanted = clean(labelText);
            const controls = Array.from(document.querySelectorAll('input, textarea, select'));
            const match = controls.find((node) => {
                const id = node.id;
                const label = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
                return [
                    node.getAttribute('aria-label'),
                    node.placeholder,
                    node.name,
                    node.id,
                    label ? label.innerText : ''
                ].some((value) => clean(value).includes(wanted));
            });
            if (!match) return null;
            if (match.id) return `#${CSS.escape(match.id)}`;
            if (match.name) return `${match.tagName.toLowerCase()}[name="${CSS.escape(match.name)}"]`;
            return null;
        }, escaped);

        return fallback || selector;
    }

    async initBrowser(headless = true) {
        actionLogger.logAction('browser_init', { headless }, 'pending');

        try {
            this.browser = await chromium.launch({
                headless,
                args: ['--no-sandbox', '--disable-setuid-sandbox']
            });
            
            this.context = await this.browser.newContext({
                viewport: { width: 1920, height: 1080 },
                userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
            });
            
            actionLogger.logAction('browser_init', { headless }, 'success');
            
            return {
                success: true,
                message: 'Browser initialized successfully'
            };
        } catch (error) {
            actionLogger.logError(error, { headless });
            return this.buildFailure({
                action: 'start browser automation',
                error,
                selector: headless ? 'headless Chromium' : 'Chromium'
            });
        }
    }

    async closeBrowser() {
        actionLogger.logAction('browser_close', {}, 'pending');

        try {
            if (this.context) {
                await this.context.close();
            }
            if (this.browser) {
                await this.browser.close();
            }
            
            this.browser = null;
            this.context = null;
            this.pageMap.clear();
            
            actionLogger.logAction('browser_close', {}, 'success');
            
            return {
                success: true,
                message: 'Browser closed successfully'
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    async navigateTo(url) {
        actionLogger.logAction('browser_navigate', { url }, 'pending');

        try {
            if (!this.context) {
                await this.initBrowser();
            }

            const page = await this.context.newPage();
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => null);
            
            const title = await page.title();
            const pageId = this.registerPage(page);
            
            actionLogger.logAction('browser_navigate', { url, title }, 'success');
            
            return {
                success: true,
                url,
                title,
                pageId
            };
        } catch (error) {
            actionLogger.logError(error, { url });
            return this.buildFailure({ action: 'open page', error, selector: url });
        }
    }

    async clickElement(pageId, selector) {
        actionLogger.logAction('browser_click', { pageId, selector }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            await page.locator(selector).first().click({ timeout: 5000 });
            
            actionLogger.logAction('browser_click', { pageId, selector }, 'success');
            
            return {
                success: true,
                message: `Clicked element: ${selector}`
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, selector });
            const page = this.getPage(pageId);
            const candidates = await this.getActionableElements(page);
            return this.buildFailure({ action: 'click', error, selector, candidates });
        }
    }

    async typeText(pageId, selector, text) {
        actionLogger.logAction('browser_type', { pageId, selector, textLength: text.length }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            const resolvedSelector = await this.resolveInputSelector(page, selector, text);
            await page.locator(resolvedSelector).first().fill(text, { timeout: 5000 });
            
            actionLogger.logAction('browser_type', { pageId, selector }, 'success');
            
            return {
                success: true,
                message: `Typed text into: ${resolvedSelector}`,
                selector: resolvedSelector
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, selector });
            const page = this.getPage(pageId);
            const candidates = await this.getActionableElements(page);
            return this.buildFailure({ action: 'fill', error, selector, candidates });
        }
    }

    async getText(pageId, selector) {
        actionLogger.logAction('browser_get_text', { pageId, selector }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            const text = await page.locator(selector).first().textContent({ timeout: 5000 });
            
            actionLogger.logAction('browser_get_text', { pageId, selector, textLength: text?.length || 0 }, 'success');
            
            return {
                success: true,
                text,
                selector
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, selector });
            const page = this.getPage(pageId);
            const candidates = await this.getActionableElements(page);
            return this.buildFailure({ action: 'read', error, selector, candidates });
        }
    }

    async getPageSummary(pageId) {
        actionLogger.logAction('browser_page_summary', { pageId }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            const summary = await page.evaluate(() => {
                const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
                const text = clean(document.body ? document.body.innerText : '');
                const links = Array.from(document.querySelectorAll('a'))
                    .slice(0, 20)
                    .map((node) => ({ text: clean(node.innerText || node.getAttribute('aria-label')), href: node.href }))
                    .filter((item) => item.text || item.href);
                const buttons = Array.from(document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]'))
                    .slice(0, 20)
                    .map((node) => clean(node.innerText || node.value || node.getAttribute('aria-label')))
                    .filter(Boolean);
                const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
                    .slice(0, 20)
                    .map((node) => ({
                        selector: node.id ? `#${node.id}` : node.name ? `[name="${node.name}"]` : node.tagName.toLowerCase(),
                        label: clean(node.getAttribute('aria-label') || node.placeholder || node.name || node.id),
                        type: node.type || node.tagName.toLowerCase()
                    }));
                return {
                    title: document.title,
                    url: location.href,
                    text: text.slice(0, 5000),
                    links,
                    buttons,
                    inputs
                };
            });

            actionLogger.logAction('browser_page_summary', { pageId, textLength: summary.text.length }, 'success');
            return {
                success: true,
                ...summary
            };
        } catch (error) {
            actionLogger.logError(error, { pageId });
            return this.buildFailure({ action: 'summarize page', error });
        }
    }

    async clickByText(pageId, text) {
        actionLogger.logAction('browser_click_text', { pageId, text }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            const safePattern = String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const byRole = page.getByRole('button', { name: new RegExp(safePattern, 'i') }).first();
            if (await byRole.count().catch(() => 0)) {
                await byRole.click({ timeout: 5000 });
            } else {
                await page.getByText(text, { exact: false }).first().click({ timeout: 5000 });
            }
            actionLogger.logAction('browser_click_text', { pageId, text }, 'success');
            return {
                success: true,
                message: `Clicked text: ${text}`
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, text });
            const page = this.getPage(pageId);
            const candidates = await this.getActionableElements(page);
            return this.buildFailure({ action: 'click text', error, text, candidates });
        }
    }

    async pressKey(pageId, key = 'Enter') {
        actionLogger.logAction('browser_press_key', { pageId, key }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            await page.keyboard.press(key);
            actionLogger.logAction('browser_press_key', { pageId, key }, 'success');
            return {
                success: true,
                message: `Pressed ${key}`
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, key });
            return this.buildFailure({ action: 'press key', error, selector: key });
        }
    }

    async screenshot(pageId, path = '/tmp/browser_screenshot.png') {
        actionLogger.logAction('browser_screenshot', { pageId, path }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            await page.screenshot({ path, fullPage: true });
            
            actionLogger.logAction('browser_screenshot', { pageId, path }, 'success');
            
            return {
                success: true,
                path
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, path });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async executeScript(pageId, script) {
        actionLogger.logAction('browser_execute_script', { pageId, scriptLength: script.length }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            const result = await page.evaluate(script);
            
            actionLogger.logAction('browser_execute_script', { pageId }, 'success');
            
            return {
                success: true,
                result
            };
        } catch (error) {
            actionLogger.logError(error, { pageId });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async waitForSelector(pageId, selector, timeout = 5000) {
        actionLogger.logAction('browser_wait', { pageId, selector, timeout }, 'pending');

        try {
            if (!this.context) {
                return { success: false, error: 'Browser not initialized' };
            }

            const page = this.getPage(pageId);
            
            if (!page) {
                return { success: false, error: 'Page not found' };
            }

            await page.waitForSelector(selector, { timeout });
            
            actionLogger.logAction('browser_wait', { pageId, selector }, 'success');
            
            return {
                success: true,
                message: `Element found: ${selector}`
            };
        } catch (error) {
            actionLogger.logError(error, { pageId, selector });
            const page = this.getPage(pageId);
            const candidates = await this.getActionableElements(page);
            return this.buildFailure({ action: 'wait for', error, selector, candidates });
        }
    }

    async openBrowserApp(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        actionLogger.logAction('browser_open_app', { browser: normalizedBrowser }, 'pending');

        try {
            await macTool.openApp(normalizedBrowser);
            actionLogger.logAction('browser_open_app', { browser: normalizedBrowser }, 'success');
            return {
                success: true,
                browser: normalizedBrowser,
                message: `Opened ${normalizedBrowser}`
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    async closeBrowserApp(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        actionLogger.logAction('browser_close_app', { browser: normalizedBrowser }, 'pending');

        try {
            await macTool.quitApp(normalizedBrowser);
            actionLogger.logAction('browser_close_app', { browser: normalizedBrowser }, 'success');
            return {
                success: true,
                browser: normalizedBrowser
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    async openUrlInBrowser(url, browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        actionLogger.logAction('browser_open_url', { url, browser: normalizedBrowser }, 'pending');

        try {
            const beforeMatchCount = await this.getMatchingTabCount(url, normalizedBrowser);

            if (normalizedBrowser === 'Safari') {
                await macTool.openSafariURL(url);
            } else if (normalizedBrowser === 'Google Chrome') {
                await macTool.openChromeURL(url);
            } else {
                await macTool.executeAppleScript(`
tell application "${normalizedBrowser}"
    activate
    open location "${url}"
end tell
`);
            }

            const afterMatchCount = await this.waitForMatchingTabCountIncrease(url, normalizedBrowser, beforeMatchCount);
            const frontTabMatches = await this.isFrontTabMatching(url, normalizedBrowser);
            if (afterMatchCount <= beforeMatchCount && !frontTabMatches) {
                throw new Error(`The ${normalizedBrowser} tab for ${url} did not open.`);
            }

            actionLogger.logAction('browser_open_url', { url, browser: normalizedBrowser }, 'success');
            return {
                success: true,
                url,
                browser: normalizedBrowser,
                message: `Opened ${url} in ${normalizedBrowser}`
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { url, browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    async executeJavaScriptInFrontTab(browser = 'Safari', javaScript = '') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        const safeScript = macTool.escapeAppleScriptString(javaScript);

        if (normalizedBrowser === 'Safari') {
            return await macTool.executeAppleScript(`
tell application "Safari"
    activate
    if (count of windows) = 0 then error "No Safari window is open."
    tell front window
        if (count of tabs) = 0 then error "No Safari tab is open."
        do JavaScript "${safeScript}" in current tab
    end tell
end tell
`);
        }

        if (normalizedBrowser === 'Google Chrome') {
            return await macTool.executeAppleScript(`
tell application "Google Chrome"
    activate
    if (count of windows) = 0 then error "No Google Chrome window is open."
    tell front window
        if (count of tabs) = 0 then error "No Google Chrome tab is open."
        execute active tab javascript "${safeScript}"
    end tell
end tell
`);
        }

        throw new Error(`JavaScript browser automation is not supported for ${normalizedBrowser}`);
    }

    parseScriptJson(result) {
        const raw = String(result?.stdout || '').trim();
        if (!raw) {
            return null;
        }

        try {
            return JSON.parse(raw);
        } catch {
            return { raw };
        }
    }

    extractYouTubeVideoId(html = '') {
        const matches = [
            ...String(html || '').matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g),
            ...String(html || '').matchAll(/watch\?v=([a-zA-Z0-9_-]{11})/g)
        ];
        const seen = new Set();
        const match = matches.find((entry) => {
            const id = entry?.[1];
            if (!id || seen.has(id)) {
                return false;
            }
            seen.add(id);
            return true;
        });
        return match?.[1] || null;
    }

    async resolveYouTubeVideoFromSearch(query = '') {
        const cleanedQuery = String(query || '').trim();
        if (!cleanedQuery) {
            return null;
        }

        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanedQuery)}`;
        const response = await fetch(searchUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 SUNDAY/3.0',
                'Accept-Language': 'en-US,en;q=0.9'
            }
        });
        if (!response.ok) {
            throw new Error(`YouTube search returned HTTP ${response.status}`);
        }

        const html = await response.text();
        const videoId = this.extractYouTubeVideoId(html);
        if (!videoId) {
            throw new Error('No YouTube video result was found in the search response.');
        }

        return {
            videoId,
            url: `https://www.youtube.com/watch?v=${videoId}&autoplay=1`,
            searchUrl
        };
    }

    async getFrontTabLocation(browser = 'Safari') {
        const result = await this.executeJavaScriptInFrontTab(
            browser,
            'JSON.stringify({ url: location.href, title: document.title })'
        );
        return this.parseScriptJson(result) || {};
    }

    async waitForYouTubeWatchPage(browser = 'Safari', timeoutMs = 6000) {
        const startedAt = Date.now();
        let lastLocation = {};

        while (Date.now() - startedAt < timeoutMs) {
            try {
                lastLocation = await this.getFrontTabLocation(browser);
                if (/youtube\.com\/watch/i.test(String(lastLocation.url || ''))) {
                    return lastLocation;
                }
            } catch {}
            await new Promise(resolve => setTimeout(resolve, 350));
        }

        return lastLocation;
    }

    async playYouTubeVideo(query, browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        const cleanedQuery = String(query || '').replace(/[.?!,]+$/g, '').trim();
        actionLogger.logAction('browser_youtube_play', { query: cleanedQuery, browser: normalizedBrowser }, 'pending');

        if (!cleanedQuery) {
            return {
                success: false,
                error: 'A YouTube search query is required.'
            };
        }

        const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanedQuery)}`;
        try {
            const directVideo = await this.resolveYouTubeVideoFromSearch(cleanedQuery).catch((error) => {
                actionLogger.logError(error, { query: cleanedQuery, browser: normalizedBrowser, phase: 'youtube_direct_resolve' });
                return null;
            });

            if (directVideo?.url) {
                const openedDirect = await this.openUrlInBrowser(directVideo.url, normalizedBrowser);
                if (openedDirect.success === false) {
                    return openedDirect;
                }

                actionLogger.logAction('browser_youtube_play', {
                    query: cleanedQuery,
                    browser: normalizedBrowser,
                    videoId: directVideo.videoId,
                    strategy: 'direct_watch_url'
                }, 'success');
                return {
                    success: true,
                    browser: normalizedBrowser,
                    query: cleanedQuery,
                    url: directVideo.url,
                    videoId: directVideo.videoId,
                    paused: null,
                    strategy: 'direct_watch_url',
                    message: `Started playing ${cleanedQuery} on YouTube`
                };
            }

            const opened = await this.openUrlInBrowser(url, normalizedBrowser);
            if (opened.success === false) {
                return opened;
            }

            await new Promise(resolve => setTimeout(resolve, 1400));
            const clickScript = `
(() => {
  const clean = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
  const visible = (node) => {
    const rect = node.getBoundingClientRect();
    const style = window.getComputedStyle(node);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const anchors = Array.from(document.querySelectorAll('a#video-title, ytd-video-renderer a#thumbnail, a[href^="/watch"]'));
  const videos = anchors
    .filter((anchor) => anchor.href && anchor.href.includes('/watch') && visible(anchor))
    .filter((anchor, index, list) => list.findIndex((item) => item.href === anchor.href) === index);
  const chosen = videos[0];
  if (!chosen) {
    return JSON.stringify({ success: false, error: 'No playable YouTube video result was visible.', url: location.href, title: document.title });
  }
  const title = clean(chosen.getAttribute('title') || chosen.getAttribute('aria-label') || chosen.innerText || chosen.href);
  chosen.scrollIntoView({ block: 'center' });
  chosen.click();
  return JSON.stringify({ success: true, title, href: chosen.href });
})()
`;
            const clicked = this.parseScriptJson(await this.executeJavaScriptInFrontTab(normalizedBrowser, clickScript));
            if (!clicked?.success) {
                throw new Error(clicked?.error || 'No playable YouTube video result was visible.');
            }

            const location = await this.waitForYouTubeWatchPage(normalizedBrowser, 6500);
            if (!/youtube\.com\/watch/i.test(String(location.url || ''))) {
                throw new Error('YouTube did not navigate to a video watch page.');
            }

            await new Promise(resolve => setTimeout(resolve, 1200));
            const playState = this.parseScriptJson(await this.executeJavaScriptInFrontTab(normalizedBrowser, `
(() => {
  const video = document.querySelector('video');
  const playButton = document.querySelector('.ytp-play-button');
  if (video && video.paused) {
    try { video.play(); } catch (error) {}
  }
  if (video && video.paused && playButton) {
    playButton.click();
  }
  return JSON.stringify({
    success: true,
    url: location.href,
    title: document.title,
    paused: video ? video.paused : null
  });
})()
`));

            actionLogger.logAction('browser_youtube_play', { query: cleanedQuery, browser: normalizedBrowser }, 'success');
            return {
                success: true,
                browser: normalizedBrowser,
                query: cleanedQuery,
                url: playState?.url || location.url,
                title: playState?.title || location.title || clicked.title,
                paused: playState?.paused,
                message: `Started playing ${cleanedQuery} on YouTube`
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { query: cleanedQuery, browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage,
                recoverable: true
            };
        }
    }

    normalizeBrowserName(browser = 'Safari') {
        if (/chrome/i.test(browser)) {
            return 'Google Chrome';
        }

        return 'Safari';
    }

    async getBrowserTabMetrics(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        let script;

        if (normalizedBrowser === 'Safari') {
            script = `
tell application "Safari"
    set windowCount to count of windows
    set tabCount to 0
    repeat with currentWindow in every window
        set tabCount to tabCount + (count of tabs of currentWindow)
    end repeat
    return (windowCount as text) & "|" & (tabCount as text)
end tell
`;
        } else if (normalizedBrowser === 'Google Chrome') {
            script = `
tell application "Google Chrome"
    set windowCount to count of windows
    set tabCount to 0
    repeat with currentWindow in every window
        set tabCount to tabCount + (count of tabs of currentWindow)
    end repeat
    return (windowCount as text) & "|" & (tabCount as text)
end tell
`;
        } else {
            throw new Error(`Metrics are not supported for ${normalizedBrowser}`);
        }

        const result = await macTool.executeAppleScript(script);
        const [windowCountText = '0', tabCountText = '0'] = String(result.stdout || '').trim().split('|');

        return {
            browser: normalizedBrowser,
            windowCount: Number.parseInt(windowCountText, 10) || 0,
            totalTabs: Number.parseInt(tabCountText, 10) || 0
        };
    }

    async runCloseCurrentTabCommand(browser = 'Safari', strategy = 'native') {
        const normalizedBrowser = this.normalizeBrowserName(browser);

        if (normalizedBrowser === 'Safari') {
            if (strategy === 'keystroke') {
                return await macTool.executeAppleScript(`
tell application "Safari"
    activate
end tell
tell application "System Events"
    keystroke "w" using command down
end tell
`);
            }

            return await macTool.executeAppleScript(`
tell application "Safari"
    activate
    if (count of windows) = 0 then error "No Safari window is open."
    tell front window
        if (count of tabs) = 0 then error "No Safari tab is open."
        set current tab to current tab
        close current tab
    end tell
end tell
`);
        }

        if (normalizedBrowser === 'Google Chrome') {
            if (strategy === 'keystroke') {
                return await macTool.executeAppleScript(`
tell application "Google Chrome"
    activate
end tell
tell application "System Events"
    keystroke "w" using command down
end tell
`);
            }

            return await macTool.executeAppleScript(`
tell application "Google Chrome"
    activate
    if (count of windows) = 0 then error "No Google Chrome window is open."
    tell front window
        if (count of tabs) = 0 then error "No Google Chrome tab is open."
        close active tab
    end tell
end tell
`);
        }

        throw new Error(`Closing the current tab is not supported for ${normalizedBrowser}`);
    }

    async runCloseAllTabsCommand(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);

        if (normalizedBrowser === 'Safari') {
            return await macTool.closeAllSafariTabs();
        }

        if (normalizedBrowser === 'Google Chrome') {
            return await macTool.executeAppleScript(`
tell application "Google Chrome"
    if (count of windows) = 0 then error "No Google Chrome window is open."
    close every window
end tell
`);
        }

        throw new Error(`Closing all tabs is not supported for ${normalizedBrowser}`);
    }

    didTabCountsDecrease(beforeMetrics, afterMetrics) {
        return (
            afterMetrics.totalTabs < beforeMetrics.totalTabs ||
            afterMetrics.windowCount < beforeMetrics.windowCount
        );
    }

    async waitForBrowserMetricsChange(browser, beforeMetrics, timeoutMs = 1500) {
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            const afterMetrics = await this.getBrowserTabMetrics(browser);
            if (this.didTabCountsDecrease(beforeMetrics, afterMetrics)) {
                return afterMetrics;
            }

            await new Promise(resolve => setTimeout(resolve, 120));
        }

        return await this.getBrowserTabMetrics(browser);
    }

    async getMatchingTabCount(url, browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        const urlMatchers = this.buildUrlMatchers(url);
        const titleMatchers = this.buildTitleMatchers(url);
        let script;

        if (normalizedBrowser === 'Safari') {
            script = `
tell application "Safari"
    if (count of windows) = 0 then return 0
    set matchCount to 0
    repeat with currentWindow in every window
        repeat with currentTab in every tab of currentWindow
            set tabURL to ""
            set tabTitle to ""
            try
                set tabURL to (URL of currentTab as text)
            end try
            try
                set tabTitle to (name of currentTab as text)
            end try
            if ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)} then
                set matchCount to matchCount + 1
            end if
        end repeat
    end repeat
    return matchCount
end tell
`;
        } else if (normalizedBrowser === 'Google Chrome') {
            script = `
tell application "Google Chrome"
    if (count of windows) = 0 then return 0
    set matchCount to 0
    repeat with currentWindow in every window
        repeat with currentTab in every tab of currentWindow
            set tabURL to ""
            set tabTitle to ""
            try
                set tabURL to (URL of currentTab as text)
            end try
            try
                set tabTitle to (title of currentTab as text)
            end try
            if ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)} then
                set matchCount to matchCount + 1
            end if
        end repeat
    end repeat
    return matchCount
end tell
`;
        } else {
            throw new Error(`Matching tab counts are not supported for ${normalizedBrowser}`);
        }

        const result = await macTool.executeAppleScript(script);
        return Number.parseInt(String(result.stdout || '').trim(), 10) || 0;
    }

    async waitForMatchingTabCountDecrease(url, browser, beforeCount, timeoutMs = 1500) {
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            const afterCount = await this.getMatchingTabCount(url, browser);
            if (afterCount < beforeCount) {
                return afterCount;
            }

            await new Promise(resolve => setTimeout(resolve, 120));
        }

        return await this.getMatchingTabCount(url, browser);
    }

    async waitForMatchingTabCountIncrease(url, browser, beforeCount, timeoutMs = 1500) {
        const startedAt = Date.now();

        while (Date.now() - startedAt < timeoutMs) {
            const afterCount = await this.getMatchingTabCount(url, browser);
            if (afterCount > beforeCount) {
                return afterCount;
            }

            await new Promise(resolve => setTimeout(resolve, 120));
        }

        return await this.getMatchingTabCount(url, browser);
    }

    async isFrontTabMatching(url, browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        const urlMatchers = this.buildUrlMatchers(url);
        const titleMatchers = this.buildTitleMatchers(url);
        let script;

        if (normalizedBrowser === 'Safari') {
            script = `
tell application "Safari"
    if (count of windows) = 0 then return false
    tell front window
        if (count of tabs) = 0 then return false
        set currentTab to current tab
        set tabURL to ""
        set tabTitle to ""
        try
            set tabURL to (URL of currentTab as text)
        end try
        try
            set tabTitle to (name of currentTab as text)
        end try
        return ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)}
    end tell
end tell
`;
        } else if (normalizedBrowser === 'Google Chrome') {
            script = `
tell application "Google Chrome"
    if (count of windows) = 0 then return false
    tell front window
        if (count of tabs) = 0 then return false
        set currentTab to active tab
        set tabURL to ""
        set tabTitle to ""
        try
            set tabURL to (URL of currentTab as text)
        end try
        try
            set tabTitle to (title of currentTab as text)
        end try
        return ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)}
    end tell
end tell
`;
        } else {
            throw new Error(`Front-tab matching is not supported for ${normalizedBrowser}`);
        }

        const result = await macTool.executeAppleScript(script);
        return /true/i.test(String(result.stdout || '').trim());
    }

    async closeCurrentTab(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        actionLogger.logAction('browser_close_current_tab', { browser: normalizedBrowser }, 'pending');

        try {
            const beforeMetrics = await this.getBrowserTabMetrics(normalizedBrowser);
            if (beforeMetrics.totalTabs === 0) {
                throw new Error(`No ${normalizedBrowser} tab is open.`);
            }

            await this.runCloseCurrentTabCommand(normalizedBrowser, 'native');
            let afterMetrics = await this.waitForBrowserMetricsChange(normalizedBrowser, beforeMetrics);

            if (!this.didTabCountsDecrease(beforeMetrics, afterMetrics)) {
                await this.runCloseCurrentTabCommand(normalizedBrowser, 'keystroke');
                afterMetrics = await this.waitForBrowserMetricsChange(normalizedBrowser, beforeMetrics);
            }

            if (!this.didTabCountsDecrease(beforeMetrics, afterMetrics)) {
                throw new Error(`The current tab in ${normalizedBrowser} did not close.`);
            }

            actionLogger.logAction('browser_close_current_tab', { browser: normalizedBrowser }, 'success');
            return {
                success: true,
                browser: normalizedBrowser,
                remainingTabs: afterMetrics.totalTabs
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    async closeAllTabs(browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        actionLogger.logAction('browser_close_all_tabs', { browser: normalizedBrowser }, 'pending');

        try {
            const beforeMetrics = await this.getBrowserTabMetrics(normalizedBrowser);
            if (beforeMetrics.totalTabs === 0) {
                throw new Error(`No ${normalizedBrowser} tabs are open.`);
            }

            await this.runCloseAllTabsCommand(normalizedBrowser);
            const afterMetrics = await this.waitForBrowserMetricsChange(normalizedBrowser, beforeMetrics);

            if (afterMetrics.totalTabs !== 0 || afterMetrics.windowCount !== 0) {
                throw new Error(`Some ${normalizedBrowser} tabs are still open.`);
            }

            actionLogger.logAction('browser_close_all_tabs', { browser: normalizedBrowser }, 'success');
            return {
                success: true,
                browser: normalizedBrowser,
                remainingTabs: afterMetrics.totalTabs
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    async closeUrlInBrowser(url, browser = 'Safari') {
        const normalizedBrowser = this.normalizeBrowserName(browser);
        const urlMatchers = this.buildUrlMatchers(url);
        const titleMatchers = this.buildTitleMatchers(url);
        actionLogger.logAction('browser_close_url', { url, browser: normalizedBrowser }, 'pending');

        try {
            const beforeMatchCount = await this.getMatchingTabCount(url, normalizedBrowser);
            if (beforeMatchCount === 0) {
                throw new Error(`No matching ${normalizedBrowser} tab found.`);
            }

            if (normalizedBrowser === 'Safari') {
                await macTool.executeAppleScript(`
tell application "Safari"
    activate
    if (count of windows) = 0 then error "No Safari window is open."
    set closedCount to 0
    repeat with windowIndex from (count of windows) to 1 by -1
        set currentWindow to window windowIndex
        repeat with tabIndex from (count of tabs of currentWindow) to 1 by -1
            set currentTab to tab tabIndex of currentWindow
            set tabURL to (URL of currentTab as text)
            set tabTitle to (name of currentTab as text)
            if ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)} then
                set current tab of currentWindow to currentTab
                close currentTab
                set closedCount to closedCount + 1
            end if
        end repeat
    end repeat
    if closedCount = 0 then error "No matching Safari tab found."
    return closedCount
end tell
`);
            } else if (normalizedBrowser === 'Google Chrome') {
                await macTool.executeAppleScript(`
tell application "Google Chrome"
    activate
    if (count of windows) = 0 then error "No Google Chrome window is open."
    set closedCount to 0
    repeat with windowIndex from (count of windows) to 1 by -1
        set currentWindow to window windowIndex
        repeat with tabIndex from (count of tabs of currentWindow) to 1 by -1
            set currentTab to tab tabIndex of currentWindow
            set tabURL to (URL of currentTab as text)
            set tabTitle to (title of currentTab as text)
            if ${this.buildAppleScriptCloseExpression(urlMatchers, titleMatchers)} then
                close currentTab
                set closedCount to closedCount + 1
            end if
        end repeat
    end repeat
    if closedCount = 0 then error "No matching Google Chrome tab found."
    return closedCount
end tell
`);
            } else {
                throw new Error(`Closing specific tabs is not supported for ${normalizedBrowser}`);
            }

            const afterMatchCount = await this.waitForMatchingTabCountDecrease(url, normalizedBrowser, beforeMatchCount);
            if (afterMatchCount >= beforeMatchCount) {
                throw new Error(`The matching ${normalizedBrowser} tab did not close.`);
            }

            actionLogger.logAction('browser_close_url', { url, browser: normalizedBrowser }, 'success');
            return {
                success: true,
                url,
                browser: normalizedBrowser
            };
        } catch (error) {
            const errorMessage = this.getErrorMessage(error);
            actionLogger.logError(new Error(errorMessage), { url, browser: normalizedBrowser });
            return {
                success: false,
                error: errorMessage
            };
        }
    }

    buildUrlMatchers(url) {
        const normalized = (url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/g, '');
        const hostname = normalized.split('/')[0];
        const matchers = [normalized, hostname].filter(Boolean);
        return Array.from(new Set(matchers));
    }

    buildTitleMatchers(url) {
        const normalized = (url || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/g, '');
        const hostname = normalized.split('/')[0];
        const titleTokens = hostname
            .split('.')
            .filter(Boolean)
            .filter(token => !['com', 'org', 'net', 'ai', 'io', 'app', 'co', 'www'].includes(token.toLowerCase()));

        return Array.from(new Set(titleTokens));
    }

    buildAppleScriptContainsExpression(variableName, matchers) {
        if (!matchers || matchers.length === 0) {
            return 'false';
        }

        return matchers
            .map((matcher) => `${variableName} contains "${matcher.replace(/"/g, '\\"')}"`)
            .join(' or ');
    }

    buildAppleScriptCloseExpression(urlMatchers, titleMatchers) {
        const urlExpression = this.buildAppleScriptContainsExpression('tabURL', urlMatchers);
        const titleExpression = this.buildAppleScriptContainsExpression('tabTitle', titleMatchers);
        return `(${urlExpression}) or (${titleExpression})`;
    }

    getErrorMessage(error) {
        return error?.error || error?.message || 'Browser automation failed';
    }
}

const browserTool = new BrowserTool();

module.exports = browserTool;
