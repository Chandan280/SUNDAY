const assert = require('assert');

const rexAgent = require('../agents/rex');
const macTool = require('../tools/macTool');

function resetPendingConfirmation() {
    rexAgent.clearPendingConfirmation();
}

function testOpenAppParsingWithoutKeyword() {
    const action = rexAgent.parseAction('open Calculator');
    assert.strictEqual(action.type, 'openApp', 'Plain "open Calculator" should be treated as an app launch');
    assert.strictEqual(action.appName, 'Calculator');
}

function testKnownAppBeatsGenericWord() {
    const originalFindInstalledApp = macTool.findInstalledApp;
    const originalFindInstalledAppByCategory = macTool.findInstalledAppByCategory;

    try {
        macTool.findInstalledApp = (appName) => {
            if (/pages/i.test(appName)) {
                return {
                    appName: 'Pages',
                    path: '/Applications/Pages.app'
                };
            }
            return null;
        };
        macTool.findInstalledAppByCategory = () => null;

        const openAction = rexAgent.parseAction('open Pages');
        const closeAction = rexAgent.parseAction('close Pages');

        assert.strictEqual(openAction.type, 'openApp', 'Installed app names like Pages should not fall through to file opens');
        assert.strictEqual(openAction.appName, 'Pages');
        assert.strictEqual(closeAction.type, 'closeApp', 'Installed app names like Pages should not be treated as website/page commands');
        assert.strictEqual(closeAction.appName, 'Pages');
    } finally {
        macTool.findInstalledApp = originalFindInstalledApp;
        macTool.findInstalledAppByCategory = originalFindInstalledAppByCategory;
    }
}

function testInstalledAppBeatsWebsiteAlias() {
    const originalFindInstalledApp = macTool.findInstalledApp;
    const originalFindInstalledAppByCategory = macTool.findInstalledAppByCategory;

    try {
        macTool.findInstalledApp = (appName) => {
            if (/chatgpt/i.test(appName)) {
                return {
                    appName: 'ChatGPT',
                    path: '/Applications/ChatGPT.app'
                };
            }
            return null;
        };
        macTool.findInstalledAppByCategory = () => null;

        const appAction = rexAgent.parseAction('open ChatGPT');
        const websiteAction = rexAgent.parseAction('open chatgpt.com');

        assert.strictEqual(appAction.type, 'openApp', 'Installed desktop apps should beat website aliases');
        assert.strictEqual(appAction.appName, 'ChatGPT');
        assert.strictEqual(websiteAction.type, 'openUrl', 'Explicit domains should still open as websites');
        assert.strictEqual(websiteAction.url, 'https://chatgpt.com');
    } finally {
        macTool.findInstalledApp = originalFindInstalledApp;
        macTool.findInstalledAppByCategory = originalFindInstalledAppByCategory;
    }
}

function testPartialAppAndCategoryParsing() {
    const originalFindInstalledApp = macTool.findInstalledApp;
    const originalFindInstalledAppByCategory = macTool.findInstalledAppByCategory;

    try {
        macTool.findInstalledApp = (appName) => {
            if (/packet tracer/i.test(appName)) {
                return {
                    appName: 'Cisco Packet Tracer 9.0',
                    path: '/Applications/Cisco Packet Tracer 9.0.app'
                };
            }
            return null;
        };
        macTool.findInstalledAppByCategory = (category) => {
            if (/text editor/i.test(category)) {
                return {
                    appName: 'TextEdit',
                    path: '/Applications/TextEdit.app'
                };
            }
            return null;
        };

        const partialAction = rexAgent.parseAction('open packet tracer');
        const categoryAction = rexAgent.parseAction('open a text editor');

        assert.strictEqual(partialAction.type, 'openApp');
        assert.strictEqual(partialAction.appName, 'Cisco Packet Tracer 9.0');
        assert.strictEqual(categoryAction.type, 'openApp');
        assert.strictEqual(categoryAction.appName, 'TextEdit');
    } finally {
        macTool.findInstalledApp = originalFindInstalledApp;
        macTool.findInstalledAppByCategory = originalFindInstalledAppByCategory;
    }
}

function testInstalledAppListingParsing() {
    const action = rexAgent.parseAction('list all installed apps');
    assert.strictEqual(action.type, 'listInstalledApps');
}

function testBrowserCloseBeatsLocalPathMatches() {
    const originalFindInstalledApp = macTool.findInstalledApp;
    const originalResolveLocalItemTarget = macTool.resolveLocalItemTarget;

    try {
        macTool.findInstalledApp = () => null;
        macTool.resolveLocalItemTarget = (target) => {
            if (/safari/i.test(target)) {
                return {
                    kind: 'folder',
                    path: '/tmp/plugin-bugfix-safari-class-field-initializer-scope',
                    name: 'plugin-bugfix-safari-class-field-initializer-scope'
                };
            }
            return null;
        };

        const safariAction = rexAgent.parseAction('close safari');
        const tabAction = rexAgent.parseAction('close current tab');

        assert.strictEqual(safariAction.type, 'closeBrowser', 'Browser close commands should not be stolen by local path matches');
        assert.strictEqual(safariAction.browser, 'Safari');
        assert.strictEqual(tabAction.type, 'closeCurrentBrowserTab');
    } finally {
        macTool.findInstalledApp = originalFindInstalledApp;
        macTool.resolveLocalItemTarget = originalResolveLocalItemTarget;
    }
}

function testAppleMusicParsing() {
    const playMusic = rexAgent.parseAction('play music');
    assert.strictEqual(playMusic.type, 'playAppleMusic', 'Generic music playback should prefer Apple Music');
    assert.strictEqual(playMusic.query, '');

    const playSong = rexAgent.parseAction('play Shape of You on Apple Music');
    assert.strictEqual(playSong.type, 'playAppleMusic');
    assert.strictEqual(playSong.query, 'Shape of You');

    const pauseMusic = rexAgent.parseAction('pause music');
    assert.strictEqual(pauseMusic.type, 'appleMusicControl');
    assert.strictEqual(pauseMusic.command, 'pause');

    const youtubeExplicit = rexAgent.parseAction('play lo-fi music on YouTube');
    assert.strictEqual(youtubeExplicit.type, 'playYoutube', 'Explicit YouTube requests should still use YouTube');
}

function testAppStoreInstallPreparation() {
    const action = rexAgent.parseAction('download Notion from App Store');
    assert.strictEqual(action.type, 'prepareAppStoreInstall');
    assert.strictEqual(action.appName, 'Notion');
    const request = rexAgent.buildToolRequest(action, {});
    assert.match(request.args.script, /open location targetUrl/, 'App Store automation should open the search URL directly');
    assert.match(request.args.script, /SUNDAY_APPSTORE_OPENED/, 'App Store automation should verify the app opened');
    assert.match(
        rexAgent.buildResponse(action, { success: true, data: { appName: 'Notion' } }),
        /will not click Get, install, purchase, or enter account details without your confirmation/
    );

    const searchAction = rexAgent.parseAction('open App Store and search Instagram');
    assert.strictEqual(searchAction.type, 'prepareAppStoreInstall', 'App Store search should prepare the app page');
    assert.strictEqual(searchAction.appName, 'Instagram');
}

function testChatGptDesktopParsing() {
    const action = rexAgent.parseAction('ask ChatGPT explain this architecture problem');
    assert.strictEqual(action.type, 'askChatGPTDesktop');
    assert.strictEqual(action.query, 'explain this architecture problem');
    assert.strictEqual(action.returnMode, 'as_is');

    const request = rexAgent.buildToolRequest(action, {});
    assert.strictEqual(request.tool, 'mac');
    assert.strictEqual(request.action, 'executeAppleScript');
    assert.match(request.args.script, /com\.openai\.chat/);
    assert.match(request.args.script, /SUNDAY_CHATGPT_OPEN_FAILED/);
    assert.match(request.args.script, /Send message/, 'ChatGPT automation should try the visible send button');
    assert.match(request.args.script, /AXPosition/, 'ChatGPT automation should have a coordinate fallback for unlabeled Mac app controls');
    assert.match(request.args.script, /SUNDAY_CHATGPT_SUBMITTED/, 'ChatGPT automation should return a submission sentinel');
    assert.match(request.args.script, /key code 36/, 'ChatGPT automation should fall back to Return');

    const searchAction = rexAgent.parseAction('open ChatGPT and search for best way to learn React');
    assert.strictEqual(searchAction.type, 'askChatGPTDesktop');
    assert.strictEqual(searchAction.query, 'best way to learn React');
    assert.strictEqual(
        rexAgent.buildResponse(searchAction, { success: true, data: { reply: 'React answer from ChatGPT.' } }),
        'React answer from ChatGPT.'
    );

    assert.strictEqual(
        rexAgent.extractReadableChatGptReply('Message ChatGPT 42 Send message', searchAction.query, { asIs: true }),
        '42'
    );
    assert.strictEqual(
        rexAgent.extractReadableChatGptReply('SUNDAY_CHATGPT_SUBMITTED|Message ChatGPT answer text Send message', searchAction.query, { asIs: true }),
        'answer text'
    );

    const blockedResponse = rexAgent.buildResponse(searchAction, {
        success: false,
        error: 'Command failed: osascript -e tell application "System Events" to keystroke "v" osascript is not allowed to send keystrokes. (1002)'
    });
    assert.match(blockedResponse, /macOS opened ChatGPT, but blocked SUNDAY from typing there/i);
    assert.ok(!blockedResponse.includes('osascript -e'), 'ChatGPT permission failures should not expose raw automation scripts');
}

async function testDeleteAppConfirmationFlow() {
    const originalDeleteApp = macTool.deleteApp;

    try {
        resetPendingConfirmation();

        const initialResult = await rexAgent.process('delete Calculator app');
        assert.strictEqual(initialResult.success, true, 'Delete requests should ask for confirmation instead of failing');
        assert.strictEqual(initialResult.result.requiresConfirmation, true, 'Delete requests should mark confirmation as required');
        assert.match(
            initialResult.response,
            /Are you sure you want to delete Calculator\? Reply yes to confirm or no to cancel\./
        );

        let deletedAppName = null;
        macTool.deleteApp = async (appName) => {
            deletedAppName = appName;
            return {
                success: true,
                appName
            };
        };

        const confirmResult = await rexAgent.process('yes');
        assert.strictEqual(confirmResult.success, true, 'Confirmed delete requests should succeed');
        assert.strictEqual(deletedAppName, 'Calculator', 'Confirmed delete should target the pending app');
        assert.strictEqual(confirmResult.response, 'Deleted Calculator.');
    } finally {
        macTool.deleteApp = originalDeleteApp;
        resetPendingConfirmation();
    }
}

async function testDeleteAppCancellationFlow() {
    try {
        resetPendingConfirmation();

        await rexAgent.process('remove Notes app');
        const cancelResult = await rexAgent.process('no');

        assert.strictEqual(cancelResult.success, true, 'Cancelling a pending delete should succeed');
        assert.strictEqual(cancelResult.response, 'Cancelled deleting Notes.');
    } finally {
        resetPendingConfirmation();
    }
}

async function run() {
    testOpenAppParsingWithoutKeyword();
    testKnownAppBeatsGenericWord();
    testInstalledAppBeatsWebsiteAlias();
    testPartialAppAndCategoryParsing();
    testInstalledAppListingParsing();
    testBrowserCloseBeatsLocalPathMatches();
    testAppleMusicParsing();
    testAppStoreInstallPreparation();
    testChatGptDesktopParsing();
    await testDeleteAppConfirmationFlow();
    await testDeleteAppCancellationFlow();
    console.log('Rex automation tests passed.');
}

run().catch((error) => {
    console.error('Rex automation tests failed:', error);
    process.exit(1);
});
