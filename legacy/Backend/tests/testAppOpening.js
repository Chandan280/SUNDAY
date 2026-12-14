const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const macTool = require('../tools/macTool');
const rexAgent = require('../agents/rex');

function makeTempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function testNormalizeAppQuery() {
    assert.strictEqual(
        macTool.normalizeAppQuery('Cursor app from my desktop'),
        'Cursor',
        'Desktop phrasing should be stripped from app queries'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open "Visual Studio Code" application'),
        'Visual Studio Code',
        'Open/application filler words should be removed from app queries'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('quit Calculator app from my desktop'),
        'Calculator',
        'Close/quit filler words should be removed from app queries'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open App Store'),
        'App Store',
        'App Store should not be reduced to Store'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open TextEdit (or similar text editor) on macOS'),
        'TextEdit',
        'Planner guidance should be stripped from app queries'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('delete /tmp/Sunday Delete Test.app'),
        '/tmp/Sunday Delete Test.app',
        'Filesystem app paths should be preserved exactly'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open VS Code'),
        'Visual Studio Code',
        'VS Code alias should normalize to Visual Studio Code'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open Chrome'),
        'Google Chrome',
        'Chrome alias should normalize to Google Chrome'
    );

    assert.strictEqual(
        macTool.normalizeAppQuery('open Cursor'),
        'Cursor',
        'Cursor alias should normalize cleanly'
    );
}

function testResolveAppLaunchTarget() {
    const rootDir = makeTempDir('sunday-app-resolve-');
    const desktopDir = path.join(rootDir, 'Desktop');
    const applicationsDir = path.join(rootDir, 'Applications');
    const nestedDir = path.join(applicationsDir, 'Utilities');

    fs.mkdirSync(desktopDir, { recursive: true });
    fs.mkdirSync(nestedDir, { recursive: true });

    const desktopAppPath = path.join(desktopDir, 'Desktop Pilot.app');
    const nestedAppPath = path.join(nestedDir, 'Nested Utility.app');

    fs.mkdirSync(desktopAppPath);
    fs.mkdirSync(nestedAppPath);

    const desktopResolution = macTool.resolveAppLaunchTarget('Desktop Pilot app from my desktop', {
        roots: [desktopDir, applicationsDir],
        maxDepth: 3
    });

    assert.strictEqual(desktopResolution.method, 'path');
    assert.strictEqual(desktopResolution.path, desktopAppPath);
    assert.strictEqual(desktopResolution.appName, 'Desktop Pilot');

    const nestedResolution = macTool.resolveAppLaunchTarget('Nested Utility', {
        roots: [desktopDir, applicationsDir],
        maxDepth: 3
    });

    assert.strictEqual(nestedResolution.method, 'path');
    assert.strictEqual(nestedResolution.path, nestedAppPath);
    assert.strictEqual(nestedResolution.appName, 'Nested Utility');
}

function testInstalledAppInventory() {
    const rootDir = makeTempDir('sunday-app-inventory-');
    const downloadsDir = path.join(rootDir, 'Downloads');
    const applicationsDir = path.join(rootDir, 'Applications');
    const nestedDir = path.join(applicationsDir, 'Writing');

    fs.mkdirSync(downloadsDir, { recursive: true });
    fs.mkdirSync(nestedDir, { recursive: true });

    const pagesAppPath = path.join(applicationsDir, 'Pages.app');
    const superAppPath = path.join(downloadsDir, 'Future Utility.app');
    const nestedAppPath = path.join(nestedDir, 'Daily Notes.app');

    fs.mkdirSync(pagesAppPath);
    fs.mkdirSync(superAppPath);
    fs.mkdirSync(nestedAppPath);

    const apps = macTool.getInstalledApps({
        roots: [downloadsDir, applicationsDir],
        refresh: true,
        maxDepth: 3
    });

    assert.ok(apps.some(app => app.appName === 'Pages' && app.path === pagesAppPath));
    assert.ok(apps.some(app => app.appName === 'Future Utility' && app.path === superAppPath));

    const foundPages = macTool.findInstalledApp('open Pages', {
        roots: [downloadsDir, applicationsDir],
        refresh: true,
        maxDepth: 3
    });
    assert.ok(foundPages, 'Installed Pages app should be discoverable');
    assert.strictEqual(foundPages.appName, 'Pages');
    assert.strictEqual(foundPages.path, pagesAppPath);

    const foundFuture = macTool.findInstalledApp('Future Utility', {
        roots: [downloadsDir, applicationsDir],
        refresh: true,
        maxDepth: 3
    });
    assert.ok(foundFuture, 'Recently downloaded apps should be discoverable');
    assert.strictEqual(foundFuture.path, superAppPath);
}

function testPartialNameAndCategoryResolution() {
    const rootDir = makeTempDir('sunday-app-partial-');
    const applicationsDir = path.join(rootDir, 'Applications');

    fs.mkdirSync(applicationsDir, { recursive: true });
    fs.mkdirSync(path.join(applicationsDir, 'Cisco Packet Tracer 9.0.app'));
    fs.mkdirSync(path.join(applicationsDir, 'TextEdit.app'));
    fs.mkdirSync(path.join(applicationsDir, 'Google Chrome.app'));

    const foundPacketTracer = macTool.findInstalledApp('open packet tracer', {
        roots: [applicationsDir],
        refresh: true,
        maxDepth: 2
    });

    assert.ok(foundPacketTracer, 'Partial installed app names should resolve');
    assert.strictEqual(foundPacketTracer.appName, 'Cisco Packet Tracer 9.0');

    const textEditor = macTool.findInstalledAppByCategory('open a text editor', {
        roots: [applicationsDir],
        refresh: true,
        maxDepth: 2
    });
    assert.ok(textEditor, 'Category-based text editor requests should resolve');
    assert.strictEqual(textEditor.appName, 'TextEdit');

    const browser = macTool.findInstalledAppByCategory('open a browser', {
        roots: [applicationsDir],
        refresh: true,
        maxDepth: 2
    });
    assert.ok(browser, 'Category-based browser requests should resolve');
    assert.strictEqual(browser.appName, 'Google Chrome');
}

function testResolveLocalItems() {
    const rootDir = makeTempDir('sunday-local-items-');
    const workspaceDir = path.join(rootDir, 'Sunday Workspace');
    const reportsDir = path.join(rootDir, 'Reports');
    const pdfPath = path.join(rootDir, 'resume.pdf');
    const notesPath = path.join(workspaceDir, 'notes.txt');

    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(reportsDir, { recursive: true });
    fs.writeFileSync(pdfPath, 'pdf');
    fs.writeFileSync(notesPath, 'notes');

    const folderMatch = macTool.resolveLocalItemTarget('open Sunday Workspace', {
        roots: [rootDir],
        maxDepth: 3
    });
    const pdfMatch = macTool.resolveLocalItemTarget('resume.pdf', {
        roots: [rootDir],
        maxDepth: 3
    });
    const notesMatch = macTool.resolveLocalItemTarget('close notes.txt', {
        roots: [rootDir],
        maxDepth: 3
    });

    assert.ok(folderMatch, 'Folders should be resolved from local search roots');
    assert.strictEqual(folderMatch.kind, 'folder');
    assert.strictEqual(folderMatch.path, workspaceDir);

    assert.ok(pdfMatch, 'PDF files should be resolved from local search roots');
    assert.strictEqual(pdfMatch.kind, 'file');
    assert.strictEqual(pdfMatch.path, pdfPath);

    assert.ok(notesMatch, 'Generic local files should be resolved from local search roots');
    assert.strictEqual(notesMatch.kind, 'file');
    assert.strictEqual(notesMatch.path, notesPath);
}

function testRexLocalItemParsing() {
    const originalResolveLocalItemTarget = macTool.resolveLocalItemTarget;

    try {
        macTool.resolveLocalItemTarget = (target) => {
            if (/sunday workspace/i.test(target)) {
                return {
                    path: '/Users/channaaa/Desktop/Sunday Workspace',
                    name: 'Sunday Workspace',
                    kind: 'folder'
                };
            }

            if (/resume\.pdf/i.test(target)) {
                return {
                    path: '/Users/channaaa/Desktop/resume.pdf',
                    name: 'resume.pdf',
                    kind: 'file'
                };
            }

            if (/notes\.txt/i.test(target)) {
                return {
                    path: '/Users/channaaa/Desktop/notes.txt',
                    name: 'notes.txt',
                    kind: 'file'
                };
            }

            return null;
        };

        const openFolder = rexAgent.parseAction('open Sunday Workspace');
        const openPdf = rexAgent.parseAction('open resume.pdf');
        const closeFile = rexAgent.parseAction('close notes.txt');
        const closeCurrentPdf = rexAgent.parseAction('close this pdf');

        assert.strictEqual(openFolder.type, 'openFolder');
        assert.strictEqual(openFolder.path, '/Users/channaaa/Desktop/Sunday Workspace');
        assert.strictEqual(openPdf.type, 'openFile');
        assert.strictEqual(openPdf.path, '/Users/channaaa/Desktop/resume.pdf');
        assert.strictEqual(closeFile.type, 'closeLocalItem');
        assert.strictEqual(closeFile.path, '/Users/channaaa/Desktop/notes.txt');
        assert.strictEqual(closeCurrentPdf.type, 'closeCurrentLocalWindow');
    } finally {
        macTool.resolveLocalItemTarget = originalResolveLocalItemTarget;
    }
}

async function testRexAppResponses() {
    const originalOpenApp = macTool.openApp;
    const originalQuitApp = macTool.quitApp;

    try {
        macTool.openApp = async () => ({
            success: true,
            appName: 'Desktop Pilot'
        });

        const successResult = await rexAgent.process('open Desktop Pilot app from my desktop');
        assert.strictEqual(successResult.success, true, 'Successful app launches should report success');
        assert.strictEqual(successResult.action.type, 'openApp');
        assert.strictEqual(successResult.response, 'Opened Desktop Pilot.');

        macTool.openApp = async () => ({
            success: false,
            error: 'The application could not be found.'
        });

        const failureResult = await rexAgent.process('open Desktop Pilot app from my desktop');
        assert.strictEqual(failureResult.success, false, 'Failed app launches should report failure');
        assert.match(
            failureResult.response,
            /I couldn't open Desktop Pilot: The application could not be found\./
        );

        macTool.quitApp = async () => ({
            success: true,
            appName: 'Calculator'
        });

        const closeResult = await rexAgent.process('close Calculator');
        assert.strictEqual(closeResult.success, true, 'Successful app closes should report success');
        assert.strictEqual(closeResult.action.type, 'closeApp');
        assert.strictEqual(closeResult.response, 'Closed Calculator.');

        macTool.quitApp = async () => ({
            success: false,
            error: 'The application is not running.'
        });

        const closeFailureResult = await rexAgent.process('quit Calculator app from my desktop');
        assert.strictEqual(closeFailureResult.success, false, 'Failed app closes should report failure');
        assert.match(
            closeFailureResult.response,
            /I couldn't close Calculator: The application is not running\./
        );
    } finally {
        macTool.openApp = originalOpenApp;
        macTool.quitApp = originalQuitApp;
    }
}

async function run() {
    testNormalizeAppQuery();
    testResolveAppLaunchTarget();
    testInstalledAppInventory();
    testPartialNameAndCategoryResolution();
    testResolveLocalItems();
    testRexLocalItemParsing();
    await testRexAppResponses();
    console.log('App opening tests passed.');
}

run().catch((error) => {
    console.error('App opening tests failed:', error);
    process.exit(1);
});
