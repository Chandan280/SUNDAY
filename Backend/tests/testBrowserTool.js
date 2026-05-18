const assert = require('assert');

const browserTool = require('../tools/browserTool');
const macTool = require('../tools/macTool');

async function testCloseBrowserAppUsesMacQuit() {
    const originalQuitApp = macTool.quitApp;

    try {
        let quitTarget = null;
        macTool.quitApp = async (appName) => {
            quitTarget = appName;
            return { success: true, appName };
        };

        const result = await browserTool.closeBrowserApp('Safari');
        assert.strictEqual(result.success, true, 'Closing a browser app should succeed when quitApp succeeds');
        assert.strictEqual(quitTarget, 'Safari');
    } finally {
        macTool.quitApp = originalQuitApp;
    }
}

async function testOpenUrlVerifiesMatchingTabCountsIncrease() {
    const originalOpenSafariURL = macTool.openSafariURL;
    const originalGetMatchingTabCount = browserTool.getMatchingTabCount;
    const originalWaitForMatchingTabCountIncrease = browserTool.waitForMatchingTabCountIncrease;
    const originalIsFrontTabMatching = browserTool.isFrontTabMatching;

    try {
        let matchingCountCalls = 0;
        let openedUrl = null;

        macTool.openSafariURL = async (url) => {
            openedUrl = url;
            return { success: true };
        };
        browserTool.getMatchingTabCount = async () => {
            matchingCountCalls += 1;
            return 0;
        };
        browserTool.waitForMatchingTabCountIncrease = async () => 1;
        browserTool.isFrontTabMatching = async () => false;

        const result = await browserTool.openUrlInBrowser('https://wikipedia.org', 'Safari');
        assert.strictEqual(result.success, true, 'Open-url should succeed when a matching tab count increases');
        assert.strictEqual(openedUrl, 'https://wikipedia.org');
        assert.strictEqual(matchingCountCalls, 1, 'Matching tabs should be counted before opening the URL');
    } finally {
        macTool.openSafariURL = originalOpenSafariURL;
        browserTool.getMatchingTabCount = originalGetMatchingTabCount;
        browserTool.waitForMatchingTabCountIncrease = originalWaitForMatchingTabCountIncrease;
        browserTool.isFrontTabMatching = originalIsFrontTabMatching;
    }
}

async function testOpenUrlAcceptsFrontTabReuse() {
    const originalOpenSafariURL = macTool.openSafariURL;
    const originalGetMatchingTabCount = browserTool.getMatchingTabCount;
    const originalWaitForMatchingTabCountIncrease = browserTool.waitForMatchingTabCountIncrease;
    const originalIsFrontTabMatching = browserTool.isFrontTabMatching;

    try {
        macTool.openSafariURL = async () => ({ success: true });
        browserTool.getMatchingTabCount = async () => 1;
        browserTool.waitForMatchingTabCountIncrease = async () => 1;
        browserTool.isFrontTabMatching = async () => true;

        const result = await browserTool.openUrlInBrowser('https://www.google.com/search?q=pricing%20site%3Aopenai.com', 'Safari');
        assert.strictEqual(result.success, true, 'Open-url should succeed when Safari reuses the current front tab');
    } finally {
        macTool.openSafariURL = originalOpenSafariURL;
        browserTool.getMatchingTabCount = originalGetMatchingTabCount;
        browserTool.waitForMatchingTabCountIncrease = originalWaitForMatchingTabCountIncrease;
        browserTool.isFrontTabMatching = originalIsFrontTabMatching;
    }
}

async function testCloseUrlInSafariUsesReverseIterationScript() {
    const originalExecuteAppleScript = macTool.executeAppleScript;
    const originalGetMatchingTabCount = browserTool.getMatchingTabCount;
    const originalWaitForMatchingTabCountDecrease = browserTool.waitForMatchingTabCountDecrease;

    try {
        let capturedScript = '';
        browserTool.getMatchingTabCount = async () => 1;
        browserTool.waitForMatchingTabCountDecrease = async () => 0;
        macTool.executeAppleScript = async (script) => {
            capturedScript = script;
            return { success: true, stdout: '1' };
        };

        const result = await browserTool.closeUrlInBrowser('https://youtube.com', 'Safari');
        assert.strictEqual(result.success, true, 'Closing a Safari URL should succeed when AppleScript succeeds');
        assert.match(capturedScript, /set closedCount to 0/);
        assert.match(capturedScript, /repeat with windowIndex from \(count of windows\) to 1 by -1/);
        assert.match(capturedScript, /close currentTab/);
        assert.match(capturedScript, /No matching Safari tab found/);
    } finally {
        macTool.executeAppleScript = originalExecuteAppleScript;
        browserTool.getMatchingTabCount = originalGetMatchingTabCount;
        browserTool.waitForMatchingTabCountDecrease = originalWaitForMatchingTabCountDecrease;
    }
}

async function testCloseUrlVerifiesMatchingTabCountsDecrease() {
    const originalExecuteAppleScript = macTool.executeAppleScript;
    const originalGetMatchingTabCount = browserTool.getMatchingTabCount;
    const originalWaitForMatchingTabCountDecrease = browserTool.waitForMatchingTabCountDecrease;

    try {
        let matchingCountCalls = 0;
        macTool.executeAppleScript = async () => ({ success: true, stdout: '1' });
        browserTool.getMatchingTabCount = async () => {
            matchingCountCalls += 1;
            return 1;
        };
        browserTool.waitForMatchingTabCountDecrease = async () => 1;

        const result = await browserTool.closeUrlInBrowser('https://youtube.com', 'Safari');
        assert.strictEqual(result.success, false, 'Close-url should fail if matching tab counts do not decrease');
        assert.match(result.error, /did not close/i);
        assert.strictEqual(matchingCountCalls, 1, 'Matching tabs should be counted before the close attempt');
    } finally {
        macTool.executeAppleScript = originalExecuteAppleScript;
        browserTool.getMatchingTabCount = originalGetMatchingTabCount;
        browserTool.waitForMatchingTabCountDecrease = originalWaitForMatchingTabCountDecrease;
    }
}

async function testCloseCurrentTabFallsBackAndVerifiesMetrics() {
    const originalGetBrowserTabMetrics = browserTool.getBrowserTabMetrics;
    const originalRunCloseCurrentTabCommand = browserTool.runCloseCurrentTabCommand;
    const originalWaitForBrowserMetricsChange = browserTool.waitForBrowserMetricsChange;

    try {
        const strategies = [];

        browserTool.getBrowserTabMetrics = async () => ({ browser: 'Safari', windowCount: 1, totalTabs: 2 });

        browserTool.runCloseCurrentTabCommand = async (_browser, strategy) => {
            strategies.push(strategy);
            return { success: true };
        };

        browserTool.waitForBrowserMetricsChange = async () => (
            strategies.length === 1
                ? { browser: 'Safari', windowCount: 1, totalTabs: 2 }
                : { browser: 'Safari', windowCount: 1, totalTabs: 1 }
        );

        const result = await browserTool.closeCurrentTab('Safari');
        assert.strictEqual(result.success, true, 'Current-tab close should succeed once tab counts decrease');
        assert.deepStrictEqual(strategies, ['native', 'keystroke']);
        assert.strictEqual(result.remainingTabs, 1);
    } finally {
        browserTool.getBrowserTabMetrics = originalGetBrowserTabMetrics;
        browserTool.runCloseCurrentTabCommand = originalRunCloseCurrentTabCommand;
        browserTool.waitForBrowserMetricsChange = originalWaitForBrowserMetricsChange;
    }
}

async function testCloseAllTabsVerifiesNothingRemains() {
    const originalGetBrowserTabMetrics = browserTool.getBrowserTabMetrics;
    const originalRunCloseAllTabsCommand = browserTool.runCloseAllTabsCommand;

    try {
        let metricCallCount = 0;

        browserTool.getBrowserTabMetrics = async () => {
            metricCallCount += 1;
            if (metricCallCount === 1) {
                return { browser: 'Google Chrome', windowCount: 2, totalTabs: 5 };
            }
            return { browser: 'Google Chrome', windowCount: 0, totalTabs: 0 };
        };

        browserTool.runCloseAllTabsCommand = async () => ({ success: true });

        const result = await browserTool.closeAllTabs('Chrome');
        assert.strictEqual(result.success, true, 'Close-all-tabs should succeed when all tabs are gone');
        assert.strictEqual(result.remainingTabs, 0);
    } finally {
        browserTool.getBrowserTabMetrics = originalGetBrowserTabMetrics;
        browserTool.runCloseAllTabsCommand = originalRunCloseAllTabsCommand;
    }
}

async function testPlayYouTubeVideoSearchesClicksAndVerifiesWatchPage() {
    const originalOpenUrlInBrowser = browserTool.openUrlInBrowser;
    const originalExecuteJavaScriptInFrontTab = browserTool.executeJavaScriptInFrontTab;
    const originalWaitForYouTubeWatchPage = browserTool.waitForYouTubeWatchPage;
    const originalResolveYouTubeVideoFromSearch = browserTool.resolveYouTubeVideoFromSearch;

    try {
        let openedUrl = null;
        const scripts = [];

        browserTool.resolveYouTubeVideoFromSearch = async () => null;
        browserTool.openUrlInBrowser = async (url, browser) => {
            openedUrl = url;
            return { success: true, url, browser };
        };
        browserTool.executeJavaScriptInFrontTab = async (_browser, script) => {
            scripts.push(script);
            if (script.includes('a#video-title')) {
                return {
                    success: true,
                    stdout: JSON.stringify({
                        success: true,
                        title: 'Justin Bieber - Sorry',
                        href: 'https://www.youtube.com/watch?v=fRh_vgS2dFE'
                    })
                };
            }
            return {
                success: true,
                stdout: JSON.stringify({
                    success: true,
                    url: 'https://www.youtube.com/watch?v=fRh_vgS2dFE',
                    title: 'Justin Bieber - Sorry - YouTube',
                    paused: false
                })
            };
        };
        browserTool.waitForYouTubeWatchPage = async () => ({
            url: 'https://www.youtube.com/watch?v=fRh_vgS2dFE',
            title: 'Justin Bieber - Sorry - YouTube'
        });

        const result = await browserTool.playYouTubeVideo('sorry by justin bieber', 'Safari');
        assert.strictEqual(result.success, true, 'YouTube play should succeed after click and watch-page verification');
        assert.strictEqual(openedUrl, 'https://www.youtube.com/results?search_query=sorry%20by%20justin%20bieber');
        assert.match(result.url, /youtube\.com\/watch/);
        assert.strictEqual(result.paused, false);
        assert.ok(scripts.some((script) => script.includes('a#video-title')), 'First script should click a visible video result');
        assert.ok(scripts.some((script) => script.includes('video.play')), 'Second script should attempt to start playback');
    } finally {
        browserTool.openUrlInBrowser = originalOpenUrlInBrowser;
        browserTool.executeJavaScriptInFrontTab = originalExecuteJavaScriptInFrontTab;
        browserTool.waitForYouTubeWatchPage = originalWaitForYouTubeWatchPage;
        browserTool.resolveYouTubeVideoFromSearch = originalResolveYouTubeVideoFromSearch;
    }
}

async function testPlayYouTubeVideoUsesDirectWatchUrlWhenResolvable() {
    const originalOpenUrlInBrowser = browserTool.openUrlInBrowser;
    const originalResolveYouTubeVideoFromSearch = browserTool.resolveYouTubeVideoFromSearch;
    const originalExecuteJavaScriptInFrontTab = browserTool.executeJavaScriptInFrontTab;

    try {
        let openedUrl = null;
        let scriptCalled = false;

        browserTool.resolveYouTubeVideoFromSearch = async () => ({
            videoId: 'fRh_vgS2dFE',
            url: 'https://www.youtube.com/watch?v=fRh_vgS2dFE&autoplay=1',
            searchUrl: 'https://www.youtube.com/results?search_query=sorry%20by%20justin%20bieber'
        });
        browserTool.openUrlInBrowser = async (url, browser) => {
            openedUrl = url;
            return { success: true, url, browser };
        };
        browserTool.executeJavaScriptInFrontTab = async () => {
            scriptCalled = true;
            return { success: true, stdout: '{}' };
        };

        const result = await browserTool.playYouTubeVideo('sorry by justin bieber', 'Safari');
        assert.strictEqual(result.success, true, 'YouTube play should use direct watch URLs when search HTML resolves a video');
        assert.strictEqual(openedUrl, 'https://www.youtube.com/watch?v=fRh_vgS2dFE&autoplay=1');
        assert.strictEqual(result.strategy, 'direct_watch_url');
        assert.strictEqual(scriptCalled, false, 'Direct watch strategy should not require Safari JavaScript-from-Apple-Events permission');
    } finally {
        browserTool.openUrlInBrowser = originalOpenUrlInBrowser;
        browserTool.resolveYouTubeVideoFromSearch = originalResolveYouTubeVideoFromSearch;
        browserTool.executeJavaScriptInFrontTab = originalExecuteJavaScriptInFrontTab;
    }
}

async function run() {
    await testOpenUrlVerifiesMatchingTabCountsIncrease();
    await testOpenUrlAcceptsFrontTabReuse();
    await testCloseBrowserAppUsesMacQuit();
    await testCloseUrlInSafariUsesReverseIterationScript();
    await testCloseUrlVerifiesMatchingTabCountsDecrease();
    await testCloseCurrentTabFallsBackAndVerifiesMetrics();
    await testCloseAllTabsVerifiesNothingRemains();
    await testPlayYouTubeVideoUsesDirectWatchUrlWhenResolvable();
    await testPlayYouTubeVideoSearchesClicksAndVerifiesWatchPage();
    console.log('Browser tool tests passed.');
}

run().catch((error) => {
    console.error('Browser tool tests failed:', error);
    process.exit(1);
});
