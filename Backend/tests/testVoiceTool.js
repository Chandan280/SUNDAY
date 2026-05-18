const assert = require('assert');
process.env.SUNDAY_DISABLE_VOICE_BACKGROUND_WARMUP = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const actionLogger = require('../logs/actionLogger');
const voiceTool = require('../tools/voiceTool');

const originalExecFile = childProcess.execFile;
const originalExistsSync = fs.existsSync;
const originalLogAction = actionLogger.logAction;
const originalLogError = actionLogger.logError;

function stubLogging() {
    actionLogger.logAction = () => {};
    actionLogger.logError = () => {};
}

function restoreLogging() {
    actionLogger.logAction = originalLogAction;
    actionLogger.logError = originalLogError;
}

function withExecFileStub(stub) {
    childProcess.execFile = stub;
}

function restoreExecFile() {
    childProcess.execFile = originalExecFile;
}

function stubExistsSync(stub) {
    fs.existsSync = stub;
}

function restoreExistsSync() {
    fs.existsSync = originalExistsSync;
}

async function testSpeakTextUsesSafeExecFileArgs() {
    console.log('Testing voice speak path...');

    const spokenText = 'She said "hello"; rm -rf /';
    let capturedCall = null;

    stubLogging();
    stubExistsSync((targetPath) => targetPath === voiceTool.sayPath);
    withExecFileStub((file, args, options, callback) => {
        capturedCall = { file, args };
        callback(null, '', '');
    });

    try {
        const result = await voiceTool.speakText(spokenText, 'Samantha');
        assert.strictEqual(result.success, true);
        assert.deepStrictEqual(capturedCall, {
            file: '/usr/bin/say',
            args: ['-v', 'Samantha', spokenText]
        });
        console.log('PASS voice speak path');
    } finally {
        restoreExecFile();
        restoreExistsSync();
        restoreLogging();
    }
}

async function testListAvailableVoicesParsesSayOutput() {
    console.log('Testing voice list parsing...');

    const sampleOutput = [
        'Samantha            en_US    # Hello, my name is Samantha.',
        'Karen               en_AU    # Hello, my name is Karen.'
    ].join('\n');

    stubLogging();
    stubExistsSync((targetPath) => targetPath === voiceTool.sayPath);
    withExecFileStub((file, args, options, callback) => {
        callback(null, sampleOutput, '');
    });

    try {
        const result = await voiceTool.listAvailableVoices();
        assert.strictEqual(result.success, true);
        assert.deepStrictEqual(result.voices, ['Samantha', 'Karen']);
        assert.strictEqual(result.voiceDetails[0].locale, 'en_US');
        console.log('PASS voice list parsing');
    } finally {
        restoreExecFile();
        restoreExistsSync();
        restoreLogging();
    }
}

async function testCheckDependenciesUsesResolvedPaths() {
    console.log('Testing voice dependency detection...');

    stubLogging();
    stubExistsSync((targetPath) => targetPath === voiceTool.sayPath);
    voiceTool.whisperCliPath = null;
    voiceTool.recPath = null;

    withExecFileStub((file, args, options, callback) => {
        const command = args[0];
        if (command === 'whisper-cli') {
            callback(null, '/opt/homebrew/bin/whisper-cli\n', '');
            return;
        }

        if (command === 'rec') {
            callback(null, '/opt/homebrew/bin/rec\n', '');
            return;
        }

        callback(new Error(`Unexpected command lookup: ${command}`));
    });

    try {
        const result = await voiceTool.checkDependencies();
        assert.strictEqual(result.whisper, true);
        assert.strictEqual(result.sox, true);
        assert.strictEqual(result.say, true);
        assert.strictEqual(result.whisperPath, '/opt/homebrew/bin/whisper-cli');
        assert.strictEqual(result.soxPath, '/opt/homebrew/bin/rec');
        console.log('PASS voice dependency detection');
    } finally {
        restoreExecFile();
        restoreExistsSync();
        restoreLogging();
    }
}

async function testTranscribeReadsWhisperOutputFile() {
    console.log('Testing voice transcription flow...');

    const audioPath = path.join(os.tmpdir(), `voice-tool-audio-${Date.now()}.wav`);
    const whisperPath = '/opt/homebrew/bin/whisper-cli';
    const transcription = 'Sunday, open Safari.';

    stubLogging();
    voiceTool.modelPath = '/tmp/fake-whisper-model.bin';
    voiceTool.whisperCliPath = whisperPath;
    fs.writeFileSync(audioPath, 'audio');

    withExecFileStub((file, args, options, callback) => {
        assert.strictEqual(file, whisperPath);
        const outputIndex = args.indexOf('-of');
        const outputBase = args[outputIndex + 1];
        fs.writeFileSync(`${outputBase}.txt`, transcription);
        callback(null, '', '');
    });

    try {
        const result = await voiceTool.transcribe(audioPath, { language: 'en' });
        assert.strictEqual(result.success, true);
        assert.strictEqual(result.transcription, transcription);
        assert.strictEqual(result.language, 'en');
        console.log('PASS voice transcription flow');
    } finally {
        restoreExecFile();
        fs.rmSync(audioPath, { force: true });
        restoreLogging();
    }
}

async function run() {
    try {
        await testSpeakTextUsesSafeExecFileArgs();
        await testListAvailableVoicesParsesSayOutput();
        await testCheckDependenciesUsesResolvedPaths();
        await testTranscribeReadsWhisperOutputFile();
        console.log('Passed: 4/4');
    } finally {
        voiceTool.cleanupLocalVoiceRuntime();
    }
}

if (require.main === module) {
    run().catch((error) => {
        voiceTool.cleanupLocalVoiceRuntime();
        restoreExecFile();
        restoreExistsSync();
        restoreLogging();
        console.error(`Voice tool tests failed: ${error.message}`);
        process.exit(1);
    });
}

module.exports = {
    run,
    testSpeakTextUsesSafeExecFileArgs,
    testListAvailableVoicesParsesSayOutput,
    testCheckDependenciesUsesResolvedPaths,
    testTranscribeReadsWhisperOutputFile
};
