const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const voiceTool = require('../tools/voiceTool');
const settingsManager = require('./settingsManager');
const whatsappProvider = require('../providers/whatsappProvider');

function execFileAsync(file, args = [], options = {}) {
    return new Promise((resolve, reject) => {
        execFile(file, args, options, (error, stdout, stderr) => {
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

class SetupValidator {
    constructor() {
        this.pythonCandidates = [
            process.env.SUNDAY_PYTHON_BIN,
            path.join(__dirname, '..', '.venv-voice312', 'bin', 'python'),
            path.join(__dirname, '..', '.venv-voice', 'bin', 'python'),
            '/Users/channaaa/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3',
            '/opt/homebrew/bin/python3',
            '/usr/bin/python3'
        ].filter(Boolean);
    }

    async checkPythonModules() {
        for (const pythonBin of this.pythonCandidates) {
            if (!fs.existsSync(pythonBin)) {
                continue;
            }

            try {
                const { stdout } = await execFileAsync(pythonBin, [
                    '-c',
                    [
                        'import importlib.util, json',
                        'mods = ["faster_whisper", "kokoro", "piper"]',
                        'print(json.dumps({m: bool(importlib.util.find_spec(m)) for m in mods}))'
                    ].join('; ')
                ]);
                return {
                    pythonBin,
                    modules: JSON.parse(stdout.trim())
                };
            } catch (error) {
                return {
                    pythonBin,
                    modules: {
                        faster_whisper: false,
                        kokoro: false,
                        piper: false
                    },
                    error: error.message
                };
            }
        }

        return {
            pythonBin: null,
            modules: {
                faster_whisper: false,
                kokoro: false,
                piper: false
            },
            error: 'Python runtime not found'
        };
    }

    async checkMessagesAutomation() {
        const script = 'tell application "Messages" to return count of services';
        try {
            const { stdout } = await execFileAsync('/usr/bin/osascript', ['-e', script]);
            return {
                ok: true,
                services: Number(stdout.trim()) || 0
            };
        } catch (error) {
            return {
                ok: false,
                error: error.stderr || error.message
            };
        }
    }

    async checkAccessibility() {
        const script = 'tell application "System Events" to get name of first application process';
        try {
            await execFileAsync('/usr/bin/osascript', ['-e', script]);
            return { ok: true };
        } catch (error) {
            return {
                ok: false,
                error: error.stderr || error.message
            };
        }
    }

    async checkBrowserAvailability() {
        const chrome = '/Applications/Google Chrome.app';
        const safari = '/Applications/Safari.app';
        return {
            ok: fs.existsSync(chrome) || fs.existsSync(safari),
            chrome: fs.existsSync(chrome),
            safari: fs.existsSync(safari)
        };
    }

    async checkVoice() {
        const [python, whisperPath, recPath, localRuntime] = await Promise.all([
            this.checkPythonModules(),
            voiceTool.getWhisperPath(),
            voiceTool.getRecPath(),
            voiceTool.getPythonVoiceRuntime()
        ]);
        const settings = settingsManager.getSettings();
        const sayAvailable = fs.existsSync(voiceTool.sayPath || '/usr/bin/say');

        const preferredStackReady = Boolean(python.modules.faster_whisper && python.modules.kokoro);
        const degradedReady = Boolean((whisperPath || localRuntime) && sayAvailable);

        return {
            ok: preferredStackReady || degradedReady,
            preferredStackReady,
            degradedReady,
            preferred: {
                stt: python.modules.faster_whisper,
                tts: python.modules.kokoro,
                emergencyTts: python.modules.piper
            },
            currentLocalFallback: {
                whisperCli: Boolean(whisperPath),
                sox: Boolean(recPath),
                macSay: sayAvailable
            },
            configuredVoice: settings.voice
        };
    }

    async checkWhatsApp(options = {}) {
        if (options.skip === true) {
            return {
                ok: false,
                optional: true,
                skipped: true,
                available: false,
                message: 'WhatsApp readiness check skipped for the base V1 gate.'
            };
        }

        try {
            const availability = await whatsappProvider.checkAvailability({
                debugVisible: false
            });
            return {
                ok: Boolean(availability.available),
                ...availability
            };
        } catch (error) {
            return {
                ok: false,
                available: false,
                reason: 'provider_failed',
                message: error.message
            };
        }
    }

    summarize(status) {
        const blockers = [];
        const warnings = [];

        if (!status.accessibility.ok) blockers.push('Accessibility permission missing or unavailable');
        if (!status.browser.ok) blockers.push('No supported browser available for browser automation');
        if (!status.messages.ok) blockers.push('Messages automation unavailable or permission denied');
        if (!status.voice.ok) blockers.push('Preferred voice stack unavailable and fallback incomplete');
        if (!status.whatsapp.ok && !status.whatsapp.optional) {
            blockers.push(status.whatsapp.message || 'WhatsApp Web session is not ready');
        }
        if (status.whatsapp.optional && status.whatsapp.message) {
            warnings.push(status.whatsapp.message);
        }

        return {
            ready: blockers.length === 0,
            blockers,
            warnings
        };
    }

    async run(options = {}) {
        const includeOptionalIntegrations = options.includeOptionalIntegrations === true;
        const [accessibility, browser, messages, voice, whatsapp] = await Promise.all([
            this.checkAccessibility(),
            this.checkBrowserAvailability(),
            this.checkMessagesAutomation(),
            this.checkVoice(),
            this.checkWhatsApp({ skip: !includeOptionalIntegrations })
        ]);

        const status = { accessibility, browser, messages, voice, whatsapp };
        const summary = this.summarize(status);

        return {
            success: summary.ready,
            ready: summary.ready,
            blockers: summary.blockers,
            warnings: summary.warnings,
            status
        };
    }
}

module.exports = new SetupValidator();
