const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const actionLogger = require('../logs/actionLogger');

function execFileAsync(file, args = [], options = {}) {
    return new Promise((resolve, reject) => {
        childProcess.execFile(file, args, options, (error, stdout, stderr) => {
            if (error) {
                error.stdout = stdout;
                error.stderr = stderr;
                reject(error);
                return;
            }

            resolve({ stdout, stderr });
        });
    });
}

class VoiceTool {
    constructor() {
        this.name = 'voiceTool';
        this.modelPath = null;
        this.tempDir = os.tmpdir();
        this.runtimeDir = path.join(__dirname, '..', '.runtime');
        this.fasterWhisperDir = path.join(this.runtimeDir, 'faster-whisper');
        this.pythonVoiceEnv = path.join(__dirname, '..', '.venv-voice312', 'bin', 'python');
        this.localVoiceScript = path.join(__dirname, 'local_voice_runtime.py');
        this.sayPath = '/usr/bin/say';
        this.defaultWhisperPath = '/opt/homebrew/bin/whisper-cli';
        this.defaultRecPath = '/opt/homebrew/bin/rec';
        this.defaultCurlPath = '/usr/bin/curl';
        this.whisperCliPath = null;
        this.recPath = null;
        this.curlPath = null;
        this.localVoiceProcess = null;
        this.localVoiceStdoutBuffer = '';
        this.localVoicePending = new Map();
        this.localVoiceNextId = 0;
        this.localVoiceStarting = null;
        this.localVoiceQueue = Promise.resolve();
        this.localVoiceWarmup = null;
        this.synthesisCache = new Map();
        this.synthesisCacheLimit = 48;
        this.commonPhrasesWarmup = null;

        process.once('exit', () => this.cleanupLocalVoiceRuntime());
    }

    getSynthesisCacheKey(text = '', options = {}) {
        const voice = options.voice || 'af_bella';
        const speed = Number(options.speed) || 1;
        return crypto.createHash('sha256').update(JSON.stringify({
            text: String(text || ''),
            voice,
            speed
        })).digest('hex');
    }

    getCachedSynthesis(text = '', options = {}) {
        const key = this.getSynthesisCacheKey(text, options);
        const cached = this.synthesisCache.get(key);
        if (!cached) {
            return null;
        }

        this.synthesisCache.delete(key);
        this.synthesisCache.set(key, cached);
        return cached;
    }

    cacheSynthesis(text = '', options = {}, result = null) {
        if (!result?.success || !result.audioBase64) {
            return;
        }

        const key = this.getSynthesisCacheKey(text, options);
        this.synthesisCache.delete(key);
        this.synthesisCache.set(key, result);

        while (this.synthesisCache.size > this.synthesisCacheLimit) {
            const oldestKey = this.synthesisCache.keys().next().value;
            this.synthesisCache.delete(oldestKey);
        }
    }

    backgroundWarmupEnabled() {
        return process.env.SUNDAY_DISABLE_VOICE_BACKGROUND_WARMUP !== '1';
    }

    prewarmCommonSynthesisPhrases() {
        if (!this.backgroundWarmupEnabled()) {
            return Promise.resolve();
        }

        if (this.commonPhrasesWarmup) {
            return this.commonPhrasesWarmup;
        }

        const phraseProfiles = [
            { text: 'On it.', speed: 1.38 },
            { text: 'Checking now.', speed: 1.38 },
            { text: 'Working on it.', speed: 1.38 },
            { text: 'I am listening.', speed: 1.38 },
            { text: 'I am doing well and I am ready to help.', speed: 1.26 },
            { text: 'I am here with you. Tell me what you need.', speed: 1.26 },
            { text: 'Always. I am right here when you need me.', speed: 1.26 }
        ];

        this.commonPhrasesWarmup = (async () => {
            for (const phraseProfile of phraseProfiles) {
                if (this.getCachedSynthesis(phraseProfile.text, { voice: 'af_bella', speed: phraseProfile.speed })) {
                    continue;
                }

                const result = await this.runLocalVoiceCommand('synthesize', {
                    text: phraseProfile.text,
                    voice: 'af_bella',
                    speed: phraseProfile.speed
                });
                if (result?.success) {
                    this.cacheSynthesis(phraseProfile.text, { voice: 'af_bella', speed: phraseProfile.speed }, result);
                }
            }
        })().catch((error) => {
            actionLogger.logError(error, { action: 'voice_phrase_prewarm' });
        }).finally(() => {
            this.commonPhrasesWarmup = null;
        });

        return this.commonPhrasesWarmup;
    }

    async getPythonVoiceRuntime() {
        if (fs.existsSync(this.pythonVoiceEnv) && fs.existsSync(this.localVoiceScript)) {
            return {
                pythonPath: this.pythonVoiceEnv,
                scriptPath: this.localVoiceScript
            };
        }

        return null;
    }

    cleanupLocalVoiceRuntime() {
        const activeProcess = this.localVoiceProcess;
        this.localVoiceProcess = null;
        this.localVoiceStarting = null;
        this.localVoiceStdoutBuffer = '';

        for (const [, pending] of this.localVoicePending.entries()) {
            clearTimeout(pending.timeout);
            pending.reject(new Error('Local voice runtime stopped.'));
        }
        this.localVoicePending.clear();

        if (activeProcess && !activeProcess.killed) {
            try {
                activeProcess.stdin?.end();
            } catch (error) {}
            try {
                activeProcess.stdout?.destroy();
            } catch (error) {}
            try {
                activeProcess.stderr?.destroy();
            } catch (error) {}
            try {
                activeProcess.unref();
            } catch (error) {}
            try {
                activeProcess.kill('SIGTERM');
            } catch (error) {}
            const forceKill = setTimeout(() => {
                if (!activeProcess.killed) {
                    try {
                        activeProcess.kill('SIGKILL');
                    } catch (error) {}
                }
            }, 1500);
            forceKill.unref?.();
        }
    }

    handleLocalVoiceStdout(chunk) {
        this.localVoiceStdoutBuffer += String(chunk || '');

        let newlineIndex = this.localVoiceStdoutBuffer.indexOf('\n');
        while (newlineIndex >= 0) {
            const line = this.localVoiceStdoutBuffer.slice(0, newlineIndex).trim();
            this.localVoiceStdoutBuffer = this.localVoiceStdoutBuffer.slice(newlineIndex + 1);

            if (line) {
                try {
                    const payload = JSON.parse(line);
                    const requestId = payload.id;
                    if (requestId && this.localVoicePending.has(requestId)) {
                        const pending = this.localVoicePending.get(requestId);
                        this.localVoicePending.delete(requestId);
                        clearTimeout(pending.timeout);
                        pending.resolve(payload);
                    }
                } catch (error) {
                    actionLogger.logError(error, { source: 'local_voice_stdout_parse', line });
                }
            }

            newlineIndex = this.localVoiceStdoutBuffer.indexOf('\n');
        }
    }

    isIgnorableRuntimeStderr(line = '') {
        const text = String(line || '').trim();
        if (!text) {
            return true;
        }

        return /dropout option adds dropout after all but last recurrent layer/i.test(text)
            || /torch\.nn\.utils\.weight_norm.*deprecated/i.test(text)
            || /You are sending unauthenticated requests to the HF Hub/i.test(text);
    }

    async ensureLocalVoiceRuntime() {
        const runtime = await this.getPythonVoiceRuntime();
        if (!runtime) {
            throw new Error('Local Python voice runtime is not installed.');
        }

        if (this.localVoiceProcess && this.localVoiceProcess.exitCode === null && !this.localVoiceProcess.killed) {
            return;
        }

        if (this.localVoiceStarting) {
            return this.localVoiceStarting;
        }

        fs.mkdirSync(this.runtimeDir, { recursive: true });
        fs.mkdirSync(this.fasterWhisperDir, { recursive: true });

        this.localVoiceStarting = new Promise((resolve, reject) => {
            const spawned = childProcess.spawn(runtime.pythonPath, [
                runtime.scriptPath,
                'serve'
            ], {
                env: {
                    ...process.env,
                    SUNDAY_VOICE_RUNTIME_DIR: this.runtimeDir,
                    SUNDAY_FASTER_WHISPER_DIR: this.fasterWhisperDir
                },
                stdio: ['pipe', 'pipe', 'pipe']
            });

            let settled = false;
            const settleReady = () => {
                if (settled) return;
                settled = true;
                this.localVoiceStarting = null;
                resolve();
            };
            const failStartup = (error) => {
                if (settled) return;
                settled = true;
                this.localVoiceStarting = null;
                reject(error);
            };

            this.localVoiceProcess = spawned;
            this.localVoiceStdoutBuffer = '';

            spawned.stdout.on('data', (stdoutChunk) => this.handleLocalVoiceStdout(stdoutChunk));
            spawned.stderr.on('data', (stderrChunk) => {
                const stderrLine = String(stderrChunk || '').trim();
                if (stderrLine && !this.isIgnorableRuntimeStderr(stderrLine)) {
                    actionLogger.logError(new Error(stderrLine), { source: 'local_voice_runtime_stderr' });
                }
            });
            spawned.once('spawn', settleReady);
            spawned.once('error', failStartup);
            spawned.once('exit', (code, signal) => {
                const message = `Local voice runtime exited${code !== null ? ` with code ${code}` : ''}${signal ? ` (${signal})` : ''}.`;
                const activePending = Array.from(this.localVoicePending.values());
                this.localVoiceProcess = null;
                this.localVoiceStarting = null;
                this.localVoiceStdoutBuffer = '';
                this.localVoicePending.clear();
                for (const pending of activePending) {
                    clearTimeout(pending.timeout);
                    pending.reject(new Error(message));
                }
                if (!settled) {
                    failStartup(new Error(message));
                }
            });
        });

        return this.localVoiceStarting;
    }

    async runLocalVoiceCommandOnce(command, payload = {}) {
        const runtime = await this.getPythonVoiceRuntime();
        if (!runtime) {
            return {
                success: false,
                error: 'Local Python voice runtime is not installed.'
            };
        }

        fs.mkdirSync(this.runtimeDir, { recursive: true });
        fs.mkdirSync(this.fasterWhisperDir, { recursive: true });

        const tempPayloadPath = path.join(this.tempDir, `sunday_voice_payload_${Date.now()}_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(tempPayloadPath, JSON.stringify(payload), 'utf8');

        try {
            const { stdout } = await execFileAsync(runtime.pythonPath, [
                runtime.scriptPath,
                command,
                tempPayloadPath
            ], {
                env: {
                    ...process.env,
                    SUNDAY_VOICE_RUNTIME_DIR: this.runtimeDir,
                    SUNDAY_FASTER_WHISPER_DIR: this.fasterWhisperDir
                },
                maxBuffer: 1024 * 1024 * 20
            });

            const parsed = JSON.parse(String(stdout || '').trim() || '{}');
            return parsed;
        } catch (error) {
            actionLogger.logError(error, { command, mode: 'one_shot', payloadKeys: Object.keys(payload || {}) });
            return {
                success: false,
                error: error.stderr || error.stdout || error.message
            };
        } finally {
            try {
                fs.rmSync(tempPayloadPath, { force: true });
            } catch (error) {}
        }
    }

    async runLocalVoiceCommandPersistent(command, payload = {}) {
        await this.ensureLocalVoiceRuntime();

        return new Promise((resolve, reject) => {
            if (!this.localVoiceProcess || this.localVoiceProcess.exitCode !== null || this.localVoiceProcess.killed) {
                reject(new Error('Local voice runtime is unavailable.'));
                return;
            }

            const requestId = ++this.localVoiceNextId;
            const timeout = setTimeout(() => {
                this.localVoicePending.delete(requestId);
                try {
                    this.localVoiceProcess?.kill('SIGTERM');
                } catch (error) {}
                reject(new Error(`Local voice command timed out: ${command}`));
            }, command === 'warmup' ? 120000 : 60000);

            this.localVoicePending.set(requestId, { resolve, reject, timeout });

            this.localVoiceProcess.stdin.write(`${JSON.stringify({
                id: requestId,
                command,
                payload
            })}\n`, 'utf8', (error) => {
                if (error) {
                    clearTimeout(timeout);
                    this.localVoicePending.delete(requestId);
                    reject(error);
                }
            });
        });
    }

    async runLocalVoiceCommand(command, payload = {}) {
        const queued = this.localVoiceQueue.then(async () => {
            try {
                return await this.runLocalVoiceCommandPersistent(command, payload);
            } catch (error) {
                actionLogger.logError(error, { command, mode: 'persistent', payloadKeys: Object.keys(payload || {}) });
                return this.runLocalVoiceCommandOnce(command, payload);
            }
        });

        this.localVoiceQueue = queued.catch(() => null);
        return queued;
    }

    primeLocalVoiceStack(components = ['kokoro', 'fasterWhisper']) {
        if (!this.backgroundWarmupEnabled()) {
            return Promise.resolve({ success: true, skipped: true });
        }

        if (this.localVoiceWarmup) {
            return this.localVoiceWarmup;
        }

        this.localVoiceWarmup = this.runLocalVoiceCommand('warmup', {
            components,
            modelSize: 'small'
        }).catch((error) => {
            actionLogger.logError(error, { action: 'voice_warmup', components });
            return { success: false, error: error.message };
        }).finally(() => {
            this.localVoiceWarmup = null;
        });

        return this.localVoiceWarmup;
    }

    async findExecutable(command, preferredPath = null) {
        if (preferredPath && fs.existsSync(preferredPath)) {
            return preferredPath;
        }

        try {
            const { stdout } = await execFileAsync('/usr/bin/which', [command]);
            const resolved = stdout.trim();
            return resolved || null;
        } catch (error) {
            return null;
        }
    }

    async getWhisperPath() {
        if (this.whisperCliPath && fs.existsSync(this.whisperCliPath)) {
            return this.whisperCliPath;
        }

        this.whisperCliPath = await this.findExecutable('whisper-cli', this.defaultWhisperPath);
        return this.whisperCliPath;
    }

    async getRecPath() {
        if (this.recPath && fs.existsSync(this.recPath)) {
            return this.recPath;
        }

        this.recPath = await this.findExecutable('rec', this.defaultRecPath);
        return this.recPath;
    }

    async getCurlPath() {
        if (this.curlPath && fs.existsSync(this.curlPath)) {
            return this.curlPath;
        }

        this.curlPath = await this.findExecutable('curl', this.defaultCurlPath);
        return this.curlPath;
    }

    sanitizeDuration(duration, fallback = 5) {
        const numeric = Number(duration);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            return fallback;
        }

        return Math.min(Math.max(numeric, 1), 60);
    }

    async initModel(modelSize = 'base') {
        actionLogger.logAction('voice_init', { modelSize }, 'pending');

        if (!/^[a-z0-9._-]+$/i.test(modelSize)) {
            return {
                success: false,
                error: 'Invalid Whisper model size'
            };
        }

        const modelFile = `ggml-${modelSize}.bin`;
        const modelDir = path.join(os.homedir(), '.cache', 'whisper');
        this.modelPath = path.join(modelDir, modelFile);

        if (fs.existsSync(this.modelPath)) {
            actionLogger.logAction('voice_init', { modelSize }, 'success');
            return {
                success: true,
                modelPath: this.modelPath,
                message: 'Model already downloaded'
            };
        }

        const curlPath = await this.getCurlPath();
        if (!curlPath) {
            return {
                success: false,
                error: 'curl is not installed'
            };
        }

        actionLogger.logAction('voice_download_model', { modelSize }, 'pending');

        try {
            fs.mkdirSync(modelDir, { recursive: true });
            await execFileAsync(curlPath, [
                '-L',
                '-o',
                this.modelPath,
                `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${modelFile}`
            ]);

            actionLogger.logAction('voice_download_model', { modelSize }, 'success');
            actionLogger.logAction('voice_init', { modelSize }, 'success');

            return {
                success: true,
                modelPath: this.modelPath
            };
        } catch (error) {
            actionLogger.logError(error, { modelSize });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async transcribe(audioPath, options = {}) {
        actionLogger.logAction('voice_transcribe', { audioPath }, 'pending');
        if (this.backgroundWarmupEnabled()) {
            this.primeLocalVoiceStack(['fasterWhisper']).catch(() => null);
        }

        if (!audioPath || !fs.existsSync(audioPath)) {
            return {
                success: false,
                error: 'Audio file not found'
            };
        }

        const requestedModelSize = options.modelSize || 'small';
        const localResult = await this.runLocalVoiceCommand('transcribe', {
            audioPath,
            language: options.language || 'auto',
            modelSize: requestedModelSize
        });
        const localText = String(localResult.transcription || '').trim();
        if (localResult.success && localText) {
            actionLogger.logAction('voice_transcribe', { audioPath, textLength: localText.length, modelSize: requestedModelSize }, 'success');
            return localResult;
        }

        const retryModelSize = requestedModelSize === 'tiny' || requestedModelSize === 'base'
            ? 'small'
            : null;

        if (localResult.success && !localText && retryModelSize) {
            const retryResult = await this.runLocalVoiceCommand('transcribe', {
                audioPath,
                language: options.language || 'auto',
                modelSize: retryModelSize
            });
            const retryText = String(retryResult.transcription || '').trim();
            if (retryResult.success && retryText) {
                actionLogger.logAction('voice_transcribe', { audioPath, textLength: retryText.length, modelSize: retryModelSize, retriedFrom: requestedModelSize }, 'success');
                return {
                    ...retryResult,
                    retriedFromModelSize: requestedModelSize
                };
            }
        }

        if (localResult.success && !localText) {
            return {
                success: false,
                error: 'No speech was detected clearly enough. Please try again.',
                emptyTranscription: true
            };
        }

        if (!this.modelPath) {
            const initResult = await this.initModel(options.modelSize || 'base');
            if (!initResult.success) {
                return localResult.success === false ? localResult : initResult;
            }
        }

        const whisperPath = await this.getWhisperPath();
        if (!whisperPath) {
            return {
                success: false,
                error: 'whisper-cli is not installed'
            };
        }

        const outputBase = path.join(this.tempDir, `transcription_${Date.now()}`);
        const outputPath = `${outputBase}.txt`;
        const args = [
            '-m', this.modelPath,
            '-f', audioPath,
            '-otxt',
            '-of', outputBase,
            '-l', options.language || 'auto'
        ];

        try {
            await execFileAsync(whisperPath, args);
            const transcription = fs.readFileSync(outputPath, 'utf8');
            fs.rmSync(outputPath, { force: true });

            actionLogger.logAction('voice_transcribe', { audioPath, textLength: transcription.length }, 'success');

            return {
                success: true,
                transcription,
                language: options.language || 'auto'
            };
        } catch (error) {
            actionLogger.logError(error, { audioPath });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async recordAudio(duration = 5) {
        const safeDuration = this.sanitizeDuration(duration);
        actionLogger.logAction('voice_record', { duration: safeDuration }, 'pending');

        const recPath = await this.getRecPath();
        if (!recPath) {
            return {
                success: false,
                error: 'rec is not installed'
            };
        }

        const outputPath = path.join(this.tempDir, `recording_${Date.now()}.wav`);

        try {
            await execFileAsync(recPath, [
                '-r', '16000',
                '-c', '1',
                outputPath,
                'trim', '0', String(safeDuration)
            ]);

            actionLogger.logAction('voice_record', { duration: safeDuration, path: outputPath }, 'success');
            return {
                success: true,
                audioPath: outputPath,
                duration: safeDuration
            };
        } catch (error) {
            actionLogger.logError(error, { duration: safeDuration });
            return {
                success: false,
                error: error.message
            };
        }
    }

    async transcribeMicrophone(duration = 5, options = {}) {
        actionLogger.logAction('voice_microphone', { duration }, 'pending');

        const recordResult = await this.recordAudio(duration);
        if (!recordResult.success) {
            return recordResult;
        }

        const transcribeResult = await this.transcribe(recordResult.audioPath, options);

        try {
            fs.rmSync(recordResult.audioPath, { force: true });
        } catch (error) {
            // Ignore cleanup failures for temp recordings.
        }

        return transcribeResult;
    }

    async speakText(text, voice = 'Samantha') {
        actionLogger.logAction('voice_speak', { textLength: text?.length || 0, voice }, 'pending');

        if (!text || !String(text).trim()) {
            return {
                success: false,
                error: 'Text is required for speech synthesis'
            };
        }

        const localResult = await this.runLocalVoiceCommand('synthesize', {
            text: String(text),
            voice,
            speed: 1
        });
        if (localResult.success) {
            actionLogger.logAction('voice_speak', { voice }, 'success');
            return localResult;
        }

        if (!fs.existsSync(this.sayPath)) {
            return {
                success: false,
                error: localResult.error || 'macOS say command is not available'
            };
        }

        try {
            await execFileAsync(this.sayPath, ['-v', voice, String(text)]);
            actionLogger.logAction('voice_speak', { voice }, 'success');

            return {
                success: true,
                text: String(text),
                voice
            };
        } catch (error) {
            actionLogger.logError(error, { voice });
            return {
                success: false,
                error: error.message
            };
        }
    }

    parseVoicesOutput(stdout) {
        return stdout
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
                const parts = line.split(/\s{2,}/).filter(Boolean);
                return {
                    name: parts[0] || line,
                    locale: parts[1] || null,
                    sample: parts.slice(2).join(' ').replace(/^#\s*/, '') || null
                };
            });
    }

    async listAvailableVoices() {
        actionLogger.logAction('voice_list', {}, 'pending');

        if (!fs.existsSync(this.sayPath)) {
            return {
                success: false,
                error: 'macOS say command is not available'
            };
        }

        try {
            const { stdout } = await execFileAsync(this.sayPath, ['-v', '?']);
            const voiceDetails = this.parseVoicesOutput(stdout);
            actionLogger.logAction('voice_list', { voiceCount: voiceDetails.length }, 'success');

            return {
                success: true,
                voices: voiceDetails.map((voice) => voice.name),
                voiceDetails
            };
        } catch (error) {
            actionLogger.logError(error, {});
            return {
                success: false,
                error: error.message
            };
        }
    }

    async checkDependencies() {
        const [whisperPath, recPath, localRuntime] = await Promise.all([
            this.getWhisperPath(),
            this.getRecPath(),
            this.getPythonVoiceRuntime()
        ]);

        const sayAvailable = fs.existsSync(this.sayPath);

        let preferred = {
            installed: false,
            ready: false,
            fasterWhisper: false,
            kokoro: false,
            piper: false
        };

        if (localRuntime) {
            const preferredStatus = await this.runLocalVoiceCommand('dependencies', {});
            preferred = {
                installed: true,
                ready: Boolean(preferredStatus.success),
                fasterWhisper: Boolean(preferredStatus.fasterWhisper),
                kokoro: Boolean(preferredStatus.kokoro),
                piper: Boolean(preferredStatus.piper)
            };

            if (preferred.ready && this.backgroundWarmupEnabled()) {
                this.primeLocalVoiceStack(['kokoro', 'fasterWhisper']).catch(() => null);
                this.prewarmCommonSynthesisPhrases().catch(() => null);
            }
        }

        return {
            whisper: Boolean(whisperPath),
            sox: Boolean(recPath),
            say: sayAvailable,
            needsInstall: !whisperPath || !recPath,
            whisperPath: whisperPath || null,
            soxPath: recPath || null,
            sayPath: sayAvailable ? this.sayPath : null,
            preferred
        };
    }

    async transcribeAudioBase64(audioBase64, options = {}) {
        if (!audioBase64) {
            return {
                success: false,
                error: 'Audio payload is required.'
            };
        }

        const extension = String(options.mimeType || '').includes('mp4')
            ? 'm4a'
            : String(options.mimeType || '').includes('ogg')
                ? 'ogg'
                : 'webm';
        const tempAudioPath = path.join(this.tempDir, `sunday_voice_input_${Date.now()}.${extension}`);
        fs.writeFileSync(tempAudioPath, Buffer.from(audioBase64, 'base64'));

        try {
            return await this.transcribe(tempAudioPath, options);
        } finally {
            try {
                fs.rmSync(tempAudioPath, { force: true });
            } catch (error) {}
        }
    }

    async synthesizeToAudio(text, options = {}) {
        const cached = this.getCachedSynthesis(text, options);
        if (cached) {
            return cached;
        }

        const selectedVoice = options.voice || 'af_bella';
        const speed = Number(options.speed) || 1;
        if (this.backgroundWarmupEnabled()) {
            this.primeLocalVoiceStack(['kokoro']).catch(() => null);
        }
        const localResult = await this.runLocalVoiceCommand('synthesize', {
            text: String(text || ''),
            voice: selectedVoice,
            speed
        });

        if (localResult.success) {
            this.cacheSynthesis(text, { voice: selectedVoice, speed }, localResult);
            return localResult;
        }

        return {
            success: false,
            error: localResult.error || 'Local synthesis failed.'
        };
    }
}

const voiceTool = new VoiceTool();

module.exports = voiceTool;
