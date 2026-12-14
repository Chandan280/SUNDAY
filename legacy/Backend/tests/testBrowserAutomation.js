const assert = require('assert');

const router = require('../core/router');
const rexAgent = require('../agents/rex');

function testIntentRouting() {
    assert.strictEqual(
        router.detectIntent('open youtube.com'),
        'macControl',
        'Plain domain open commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('open Safari and go to youtube.com'),
        'macControl',
        'Explicit Safari navigation should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('close youtube.com'),
        'macControl',
        'Plain domain close commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('closeyoutube.com'),
        'macControl',
        'Compact close-domain commands should still route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('openyoutube'),
        'macControl',
        'Compact website alias open commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('closegmail'),
        'macControl',
        'Compact website alias close commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('closethistab'),
        'macControl',
        'Compact current-tab close commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('close this website'),
        'macControl',
        'Website close commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('open youtube and search for carryminati'),
        'macControl',
        'Open-and-search browser commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('search youtube for history videos'),
        'macControl',
        'Search commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('open google.com and search for sunday'),
        'macControl',
        'Domain search commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('search wikipedia.org for dehradun'),
        'macControl',
        'Known domain search commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('search openai.com for pricing'),
        'macControl',
        'Arbitrary domain search commands should route to macControl'
    );

    assert.strictEqual(
        router.detectIntent('search persian cat on google.com'),
        'macControl',
        'Search query on google.com should route to macControl'
    );
}

function testBrowserParsing() {
    assert.deepStrictEqual(
        rexAgent.parseAction('open youtube.com'),
        {
            type: 'openUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'open youtube.com should normalize to a Safari URL action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('open Safari and go to youtube.com'),
        {
            type: 'openUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'Explicit Safari navigation should preserve Safari as the target browser'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('open Chrome and go to openai.com/research'),
        {
            type: 'openUrl',
            browser: 'Google Chrome',
            url: 'https://openai.com/research'
        },
        'Chrome commands should normalize to Google Chrome with https URLs'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close youtube.com'),
        {
            type: 'closeUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'close youtube.com should normalize to a Safari close-url action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('closeyoutube.com'),
        {
            type: 'closeUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'closeyoutube.com should normalize to a Safari close-url action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('openyoutube'),
        {
            type: 'openUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'openyoutube should normalize to a Safari open-url action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('closegmail'),
        {
            type: 'closeUrl',
            browser: 'Safari',
            url: 'https://mail.google.com'
        },
        'closegmail should normalize to a Safari close-url action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close YouTube'),
        {
            type: 'closeUrl',
            browser: 'Safari',
            url: 'https://youtube.com'
        },
        'close YouTube should map to closing the YouTube tab in Safari'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close this website'),
        {
            type: 'closeCurrentBrowserTab',
            browser: 'Safari'
        },
        'close this website should map to closing the current browser tab'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('closethistab'),
        {
            type: 'closeCurrentBrowserTab',
            browser: 'Safari'
        },
        'closethistab should map to closing the current browser tab'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close current page'),
        {
            type: 'closeCurrentBrowserTab',
            browser: 'Safari'
        },
        'close current page should map to closing the current browser tab'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close this tab in Chrome'),
        {
            type: 'closeCurrentBrowserTab',
            browser: 'Google Chrome'
        },
        'close this tab in Chrome should target the Chrome current tab'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('close all Safari tabs'),
        {
            type: 'closeAllBrowserTabs',
            browser: 'Safari'
        },
        'close all Safari tabs should map to a close-all-tabs action'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('open youtube and search for carryminati'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'youtube',
            siteLabel: 'youtube',
            query: 'carryminati',
            url: 'https://www.youtube.com/results?search_query=carryminati',
            searchMode: 'native'
        },
        'open youtube and search for carryminati should map to a YouTube browser search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('search youtube for history videos'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'youtube',
            siteLabel: 'youtube',
            query: 'history videos',
            url: 'https://www.youtube.com/results?search_query=history%20videos',
            searchMode: 'native'
        },
        'search youtube for history videos should map to a YouTube browser search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('open google.com and search for sunday'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'google',
            siteLabel: 'google.com',
            query: 'sunday',
            url: 'https://www.google.com/search?q=sunday',
            searchMode: 'native'
        },
        'open google.com and search for sunday should use native Google search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('search wikipedia.org for dehradun'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'wikipedia',
            siteLabel: 'wikipedia.org',
            query: 'dehradun',
            url: 'https://en.wikipedia.org/w/index.php?search=dehradun',
            searchMode: 'native'
        },
        'search wikipedia.org for dehradun should use native Wikipedia search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('search persian cat on google.com'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'google',
            siteLabel: 'google.com',
            query: 'persian cat',
            searchMode: 'native',
            url: 'https://www.google.com/search?q=persian%20cat'
        },
        'search persian cat on google.com should use native Google search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('search openai.com for pricing'),
        {
            type: 'searchInBrowser',
            browser: 'Safari',
            site: 'openai.com',
            siteLabel: 'openai.com',
            query: 'pricing',
            url: 'https://www.google.com/search?q=pricing%20site%3Aopenai.com',
            searchMode: 'site_fallback'
        },
        'search openai.com for pricing should fall back to a Google site search'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('open youtube.com and start playing sorry by justin bieber'),
        {
            type: 'playYoutube',
            browser: 'Safari',
            site: 'youtube',
            siteLabel: 'YouTube',
            query: 'sorry by justin bieber',
            url: 'https://www.youtube.com/results?search_query=sorry%20by%20justin%20bieber'
        },
        'YouTube play commands should search and start the requested video, not just open YouTube'
    );

    assert.deepStrictEqual(
        rexAgent.parseAction('play despacito on youtube'),
        {
            type: 'playYoutube',
            browser: 'Safari',
            site: 'youtube',
            siteLabel: 'YouTube',
            query: 'despacito',
            url: 'https://www.youtube.com/results?search_query=despacito'
        },
        'Play-on-YouTube phrasing should map to a YouTube play action'
    );
}

async function testProcessResponses() {
    const originalExecuteAction = rexAgent.executeAction;

    try {
        rexAgent.executeAction = async (action) => ({
            success: true,
            browser: action.browser,
            url: action.url
        });

        const successResult = await rexAgent.process('open youtube.com');
        assert.strictEqual(successResult.success, true, 'Successful browser actions should report success');
        assert.strictEqual(successResult.action.type, 'openUrl');
        assert.strictEqual(successResult.response, 'Opened youtube.com in Safari.');

        const closeResult = await rexAgent.process('close youtube.com');
        assert.strictEqual(closeResult.success, true, 'Successful close-url actions should report success');
        assert.strictEqual(closeResult.action.type, 'closeUrl');
        assert.strictEqual(closeResult.response, 'Closed youtube.com in Safari.');

        const compactCloseResult = await rexAgent.process('closeyoutube.com');
        assert.strictEqual(compactCloseResult.success, true, 'Compact close-url actions should report success');
        assert.strictEqual(compactCloseResult.action.type, 'closeUrl');
        assert.strictEqual(compactCloseResult.response, 'Closed youtube.com in Safari.');

        const compactOpenAliasResult = await rexAgent.process('openyoutube');
        assert.strictEqual(compactOpenAliasResult.success, true, 'Compact open-url alias actions should report success');
        assert.strictEqual(compactOpenAliasResult.action.type, 'openUrl');
        assert.strictEqual(compactOpenAliasResult.response, 'Opened youtube.com in Safari.');

        const youtubeSearchResult = await rexAgent.process('open youtube and search for carryminati');
        assert.strictEqual(youtubeSearchResult.success, true, 'Open-and-search actions should report success');
        assert.strictEqual(youtubeSearchResult.action.type, 'searchInBrowser');
        assert.strictEqual(youtubeSearchResult.response, 'Opened YouTube and searched for carryminati.');

        const historySearchResult = await rexAgent.process('search youtube for history videos');
        assert.strictEqual(historySearchResult.success, true, 'Search actions should report success');
        assert.strictEqual(historySearchResult.action.type, 'searchInBrowser');
        assert.strictEqual(historySearchResult.response, 'Opened YouTube and searched for history videos.');

        const youtubePlayResult = await rexAgent.process('open youtube.com and start playing sorry by justin bieber');
        assert.strictEqual(youtubePlayResult.success, true, 'YouTube play actions should report success');
        assert.strictEqual(youtubePlayResult.action.type, 'playYoutube');
        assert.strictEqual(youtubePlayResult.response, 'Playing sorry by justin bieber on YouTube.');

        const googleSearchResult = await rexAgent.process('open google.com and search for sunday');
        assert.strictEqual(googleSearchResult.success, true, 'Known domain search actions should report success');
        assert.strictEqual(googleSearchResult.action.type, 'searchInBrowser');
        assert.strictEqual(googleSearchResult.response, 'Opened google.com and searched for sunday.');

        const fallbackSearchResult = await rexAgent.process('search openai.com for pricing');
        assert.strictEqual(fallbackSearchResult.success, true, 'Fallback site-search actions should report success');
        assert.strictEqual(fallbackSearchResult.action.type, 'searchInBrowser');
        assert.strictEqual(fallbackSearchResult.response, 'Opened a Google site search for pricing on openai.com.');

        const compactCloseAliasResult = await rexAgent.process('closegmail');
        assert.strictEqual(compactCloseAliasResult.success, true, 'Compact close-url alias actions should report success');
        assert.strictEqual(compactCloseAliasResult.action.type, 'closeUrl');
        assert.strictEqual(compactCloseAliasResult.response, 'Closed mail.google.com in Safari.');

        const closeAliasResult = await rexAgent.process('close YouTube');
        assert.strictEqual(closeAliasResult.success, true, 'Named website closes should report success');
        assert.strictEqual(closeAliasResult.action.type, 'closeUrl');
        assert.strictEqual(closeAliasResult.response, 'Closed youtube.com in Safari.');

        const closeCurrentResult = await rexAgent.process('close this website');
        assert.strictEqual(closeCurrentResult.success, true, 'Successful close-current-tab actions should report success');
        assert.strictEqual(closeCurrentResult.action.type, 'closeCurrentBrowserTab');
        assert.strictEqual(closeCurrentResult.response, 'Closed the current tab in Safari.');

        const compactCloseCurrentResult = await rexAgent.process('closethistab');
        assert.strictEqual(compactCloseCurrentResult.success, true, 'Compact close-current-tab actions should report success');
        assert.strictEqual(compactCloseCurrentResult.action.type, 'closeCurrentBrowserTab');
        assert.strictEqual(compactCloseCurrentResult.response, 'Closed the current tab in Safari.');

        const closeCurrentPageResult = await rexAgent.process('close current page');
        assert.strictEqual(closeCurrentPageResult.success, true, 'Current-page close actions should report success');
        assert.strictEqual(closeCurrentPageResult.action.type, 'closeCurrentBrowserTab');
        assert.strictEqual(closeCurrentPageResult.response, 'Closed the current tab in Safari.');

        rexAgent.executeAction = async () => ({
            success: false,
            error: 'Application isn\'t allowed to send Apple events to Safari.'
        });

        const failureResult = await rexAgent.process('open youtube.com');
        assert.strictEqual(failureResult.success, false, 'Failed browser actions should report failure');
        assert.match(
            failureResult.response,
            /I couldn't open youtube\.com in Safari: Application isn't allowed to send Apple events to Safari\./
        );

        const closeFailureResult = await rexAgent.process('close youtube.com');
        assert.strictEqual(closeFailureResult.success, false, 'Failed close-url actions should report failure');
        assert.match(
            closeFailureResult.response,
            /I couldn't close youtube\.com in Safari: Application isn't allowed to send Apple events to Safari\./
        );
    } finally {
        rexAgent.executeAction = originalExecuteAction;
    }
}

async function run() {
    testIntentRouting();
    testBrowserParsing();
    await testProcessResponses();
    console.log('Browser automation tests passed.');
}

run().catch((error) => {
    console.error('Browser automation tests failed:', error);
    process.exit(1);
});
