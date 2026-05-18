const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = process.env.SUNDAY_SETTINGS_PATH || path.join(__dirname, '..', 'sunday_settings.json');

const DEFAULT_SETTINGS = {
    confirmation: {
        voiceMessages: 'always',
        typedMessages: 'exact_only'
    },
    whatsapp: {
        debugVisible: false,
        sessionDir: path.join(__dirname, '..', '.runtime', 'whatsapp-profile')
    },
    voice: {
        defaultVoice: 'af_bella',
        fallbackVoice: 'af_heart',
        emergencyFallbackVoice: 'piper',
        speechSpeed: 1,
        acknowledgementSpeed: 1.32,
        pauseMs: 90,
        maxSpokenSegmentChars: 760,
        bargeInEnabled: true
    },
    ai: {
        optionalGeminiFallbackRequested: false,
        geminiFallbackMode: 'explicit_only',
        cloudFallbackForCore: false
    },
    models: {
        preferredMachineTier: 'm4',
        secondaryMachineTier: 'm2'
    },
    protectedContacts: [],
    trustedContacts: {}
};

function isPlainObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
    if (!isPlainObject(base) || !isPlainObject(override)) {
        return override;
    }

    const merged = { ...base };
    for (const [key, value] of Object.entries(override)) {
        if (isPlainObject(value) && isPlainObject(base[key])) {
            merged[key] = deepMerge(base[key], value);
        } else {
            merged[key] = value;
        }
    }

    return merged;
}

class SettingsManager {
    constructor() {
        this.cache = null;
    }

    ensureParentDir() {
        fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
    }

    loadSettings() {
        if (this.cache) {
            return this.cache;
        }

        try {
            if (fs.existsSync(SETTINGS_PATH)) {
                const parsed = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
                this.cache = deepMerge(DEFAULT_SETTINGS, parsed);
                return this.cache;
            }
        } catch (error) {
            // Fall through to defaults if the settings file is malformed.
        }

        this.cache = deepMerge(DEFAULT_SETTINGS, {});
        return this.cache;
    }

    getSettings() {
        return this.loadSettings();
    }

    saveSettings(nextSettings = {}) {
        this.ensureParentDir();
        this.cache = deepMerge(DEFAULT_SETTINGS, nextSettings);
        fs.writeFileSync(SETTINGS_PATH, JSON.stringify(this.cache, null, 2));
        return this.cache;
    }

    updateSettings(patch = {}) {
        const current = this.loadSettings();
        return this.saveSettings(deepMerge(current, patch));
    }

    resetSettings() {
        this.cache = deepMerge(DEFAULT_SETTINGS, {});
        if (fs.existsSync(SETTINGS_PATH)) {
            fs.unlinkSync(SETTINGS_PATH);
        }
        return this.cache;
    }

    getProtectedContacts() {
        return new Set(
            (this.loadSettings().protectedContacts || []).map((value) => String(value || '').trim().toLowerCase()).filter(Boolean)
        );
    }

    isProtectedContact(query = '') {
        return this.getProtectedContacts().has(String(query || '').trim().toLowerCase());
    }

    getTrustedContact(alias = '') {
        const normalizedAlias = String(alias || '').trim().toLowerCase();
        if (!normalizedAlias) {
            return null;
        }

        return this.loadSettings().trustedContacts?.[normalizedAlias] || null;
    }

    getSettingsPath() {
        return SETTINGS_PATH;
    }
}

module.exports = new SettingsManager();
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
module.exports.deepMerge = deepMerge;
