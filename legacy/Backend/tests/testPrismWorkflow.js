const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const prismWorkflow = require('../workflows/prism');
const miloAgent = require('../agents/milo');
const router = require('../core/router');

function createTempWorkspace() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'sunday-prism-'));
}

async function testPrismRequestDetection() {
    assert.strictEqual(
        prismWorkflow.isPresentationRequest('Create a presentation on machine learning'),
        true,
        'Prism should detect presentation-building requests'
    );
    assert.strictEqual(
        prismWorkflow.isPresentationRequest('Write a python function to add numbers'),
        false,
        'Prism should ignore normal coding requests'
    );
    assert.strictEqual(
        router.detectIntent('Create a presentation on machine learning'),
        'multiStep',
        'Presentation requests should route to Milo'
    );
}

async function testPrismGeneratesPresentationProject() {
    const tempWorkspace = createTempWorkspace();
    const previousWorkspace = process.env.SUNDAY_WORKSPACE_DIR;
    const events = [];

    process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;

    try {
        const result = await prismWorkflow.run(
            'Create an 8 slides presentation on machine learning for executives',
            {},
            {
                emitEvent(event, content, extra = {}) {
                    events.push({ event, content, extra });
                }
            }
        );

        assert.strictEqual(result.success, true, 'Prism workflow should succeed');
        assert.strictEqual(result.workflow, 'prism', 'Prism workflow should identify itself');
        assert.ok(result.project?.path, 'Prism should return the created project path');
        assert.ok(fs.existsSync(result.project.path), 'Prism project directory should exist');

        const expectedFiles = ['index.html', 'slides.css', 'slides.js', 'content.json', 'README.md', 'preview.command'];
        expectedFiles.forEach((fileName) => {
            assert.ok(fs.existsSync(path.join(result.project.path, fileName)), `Prism should create ${fileName}`);
        });

        const html = fs.readFileSync(path.join(result.project.path, 'index.html'), 'utf8');
        assert.ok(html.includes('Machine Learning'), 'Generated HTML should include the inferred project name');
        assert.ok(events.some((entry) => entry.content.includes('collecting presentation requirements')), 'Prism should emit requirement progress');
        assert.ok(events.some((entry) => entry.content.includes('generating the outline')), 'Prism should emit outline progress');
        assert.ok(events.some((entry) => entry.content.includes('finished the first presentation draft')), 'Prism should emit completion progress');
    } finally {
        if (previousWorkspace) {
            process.env.SUNDAY_WORKSPACE_DIR = previousWorkspace;
        } else {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        }
    }
}

async function testMiloUsesPrismForPresentationRequests() {
    const tempWorkspace = createTempWorkspace();
    const previousWorkspace = process.env.SUNDAY_WORKSPACE_DIR;

    process.env.SUNDAY_WORKSPACE_DIR = tempWorkspace;

    try {
        const result = await miloAgent.process('Build a presentation on AI ethics for students');
        assert.strictEqual(result.success, true, 'Milo should succeed for presentation workflow requests');
        assert.strictEqual(result.workflow, 'prism', 'Milo should route presentation workflow requests to Prism');
        assert.ok(result.project?.path, 'Milo should return the Prism project path');
        assert.ok(fs.existsSync(path.join(result.project.path, 'index.html')), 'Milo+Prism should create presentation files');
    } finally {
        if (previousWorkspace) {
            process.env.SUNDAY_WORKSPACE_DIR = previousWorkspace;
        } else {
            delete process.env.SUNDAY_WORKSPACE_DIR;
        }
    }
}

async function run() {
    await testPrismRequestDetection();
    await testPrismGeneratesPresentationProject();
    await testMiloUsesPrismForPresentationRequests();
    console.log('Prism workflow tests passed.');
}

run().catch((error) => {
    console.error('Prism workflow tests failed:', error);
    process.exit(1);
});
