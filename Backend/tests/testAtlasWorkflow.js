const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const atlasWorkflow = require('../workflows/atlas');
const miloAgent = require('../agents/milo');
const router = require('../core/router');

function createTempWorkspace() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'sunday-atlas-'));
}

async function testAtlasRequestDetection() {
    assert.strictEqual(
        atlasWorkflow.isWebsiteRequest('Build a portfolio website for a product designer'),
        true,
        'Atlas should detect website-building requests'
    );
    assert.strictEqual(
        atlasWorkflow.isWebsiteRequest('Write a python function to add numbers'),
        false,
        'Atlas should ignore normal coding requests'
    );
    assert.strictEqual(
        router.detectIntent('Create a landing page website for Atlas Coffee'),
        'multiStep',
        'Website requests should route to Milo instead of Dex'
    );
}

async function testAtlasGeneratesWebsiteProject() {
    const tempWorkspace = createTempWorkspace();
    const previousWorkspace = process.env.SUNDAY_WORKSPACE_DIR;
    const events = [];

    process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;

    try {
        const result = await atlasWorkflow.run(
            'Create a portfolio website for a motion designer named Sunday Studio',
            {},
            {
                emitEvent(event, content, extra = {}) {
                    events.push({ event, content, extra });
                }
            }
        );

        assert.strictEqual(result.success, true, 'Atlas workflow should succeed');
        assert.strictEqual(result.workflow, 'atlas', 'Atlas workflow should identify itself');
        assert.ok(result.project?.path, 'Atlas should return the created project path');
        assert.ok(fs.existsSync(result.project.path), 'Atlas project directory should exist');

        const expectedFiles = ['index.html', 'styles.css', 'script.js', 'README.md', 'preview.command'];
        expectedFiles.forEach((fileName) => {
            assert.ok(
                fs.existsSync(path.join(result.project.path, fileName)),
                `Atlas should create ${fileName}`
            );
        });

        const html = fs.readFileSync(path.join(result.project.path, 'index.html'), 'utf8');
        assert.ok(html.includes('Sunday Studio'), 'Generated HTML should include the inferred project name');

        assert.ok(events.some(entry => entry.content.includes('collecting website requirements')), 'Atlas should stream requirement progress');
        assert.ok(events.some(entry => entry.content.includes('generating the website files')), 'Atlas should stream generation progress');
        assert.ok(events.some(entry => entry.content.includes('finished the first website draft')), 'Atlas should stream completion progress');
    } finally {
        if (previousWorkspace) {
            process.env.SUNDAY_WORKSPACE_DIR = previousWorkspace;
        } else {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        }
    }
}

async function testMiloUsesAtlasForWebsiteRequests() {
    const tempWorkspace = createTempWorkspace();
    const previousWorkspace = process.env.SUNDAY_WORKSPACE_DIR;

    process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;

    try {
        const result = await miloAgent.process('Build a landing page website for Atlas Coffee');

        assert.strictEqual(result.success, true, 'Milo should succeed for website workflow requests');
        assert.strictEqual(result.workflow, 'atlas', 'Milo should route website workflow requests to Atlas');
        assert.ok(result.project?.path, 'Milo should return the Atlas project path');
        assert.ok(fs.existsSync(path.join(result.project.path, 'index.html')), 'Milo+Atlas should create website files');
    } finally {
        if (previousWorkspace) {
            process.env.SUNDAY_WORKSPACE_DIR = previousWorkspace;
        } else {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        }
    }
}

async function run() {
    await testAtlasRequestDetection();
    await testAtlasGeneratesWebsiteProject();
    await testMiloUsesAtlasForWebsiteRequests();
    console.log('Atlas workflow tests passed.');
}

run().catch((error) => {
    console.error('Atlas workflow tests failed:', error);
    process.exit(1);
});
