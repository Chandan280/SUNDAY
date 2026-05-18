const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

function read(relativePath) {
    return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function assertContains(file, patterns) {
    const source = read(file);
    for (const pattern of patterns) {
        assert.ok(
            pattern.test(source),
            `${file} is missing expected V2 feature marker: ${pattern}`
        );
    }
}

function assertFile(relativePath) {
    assert.ok(fs.existsSync(path.join(ROOT, relativePath)), `${relativePath} should exist`);
}

function run() {
    [
        'Backend/core/reliabilityOS.js',
        'Backend/core/v2Diagnostics.js',
        'Backend/core/pluginManager.js',
        'Backend/core/knowledgeBase.js',
        'Backend/core/browserFlow.js',
        'Backend/core/memoryContextService.js',
        'frontend/src/component/V2ControlCenter/V2ControlCenter.js'
    ].forEach(assertFile);

    assertContains('Backend/server.js', [
        /\/api\/diagnostics\/v2/,
        /\/api\/knowledge\/import/,
        /\/api\/knowledge\/query/,
        /\/api\/browser\/flow/,
        /\/api\/screen\/read/,
        /\/api\/plugins/,
        /\/api\/cache\/clear/,
        /\/api\/memory\/profile/,
        /\/api\/tasks\/:taskId\/resume/,
        /\/api\/math\/convert/
    ]);

    assertContains('frontend/src/App.js', [
        /SUNDAY_VOICE_PROFILE/,
        /postVoiceFlightEvent/,
        /sunday-voice-barge-in/,
        /getInstantKokoroReply/,
        /wake up\|wake\|listen/
    ]);

    assertContains('frontend/src/component/Navbar/blob.js', [
        /noiseFloor/,
        /dispatchVoiceBargeIn/,
        /readScreenContext|Voice Input Armed/
    ]);

    assertContains('Backend/memory/db.js', [
        /getPersonalizationProfile/,
        /runMemoryHygiene/,
        /pinMemoryEntry/,
        /resetPersonalMemory/
    ]);

    assertContains('Backend/core/knowledgeBase.js', [
        /importFolder/,
        /chunkText/,
        /source-aware|chunkIndex|charStart/
    ]);

    assertContains('Backend/core/browserFlow.js', [
        /click_text/,
        /read_page/,
        /fill/,
        /summary/
    ]);

    assertContains('Backend/tools/screenTool.js', [
        /readScreenContext/,
        /visibleText/,
        /boundsRect/
    ]);

    assertContains('Backend/tools/mathTool.js', [
        /convertUnits/,
        /percentage/,
        /convertTemperature/
    ]);

    assertContains('frontend/src/component/V2ControlCenter/V2ControlCenter.js', [
        /Memory Control/,
        /Clear cache/,
        /Voice Flight Recorder/,
        /togglePlugin/
    ]);

    console.log('V2 completion audit passed.');
}

run();
