const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const ollamaClient = require('../ollamaClient');
const actionLogger = require('../logs/actionLogger');
const modelTelemetry = require('./modelTelemetry');

const PROFILE_PATH = path.join(__dirname, '..', 'modelProfile.json');
const ROLE_NAMES = ['fast_chat_model', 'deep_chat_model', 'coding_model', 'micro_fallback_model'];
const PROFILE_STORE_VERSION = 2;

const ROLE_CANDIDATES = {
    m4: {
        fast_chat_model: ['qwen3:4b', 'qwen3:8b', 'gemma3:4b', 'llama3.2:3b'],
        deep_chat_model: ['deepseek-r1:8b', 'gpt-oss:20b', 'qwen3:8b', 'qwen3:4b', 'gemma3:4b'],
        coding_model: ['qwen2.5-coder:7b', 'qwen3:8b', 'gpt-oss:20b', 'deepseek-r1:8b', 'gemma3:4b'],
        micro_fallback_model: ['gemma3:4b', 'llama3.2:3b', 'qwen3:4b']
    },
    m2: {
        fast_chat_model: ['qwen3:4b', 'gemma3:4b', 'llama3.2:3b'],
        deep_chat_model: ['qwen3:8b', 'deepseek-r1:8b', 'gemma3:4b', 'qwen3:4b'],
        coding_model: ['qwen2.5-coder:7b', 'qwen3:8b', 'gpt-oss:20b', 'gemma3:4b'],
        micro_fallback_model: ['gemma3:4b', 'llama3.2:3b', 'qwen3:4b']
    },
    default: {
        fast_chat_model: ['qwen3:4b', 'gemma3:4b', 'llama3.2:3b'],
        deep_chat_model: ['qwen3:8b', 'deepseek-r1:8b', 'gemma3:4b', 'qwen3:4b'],
        coding_model: ['qwen2.5-coder:7b', 'qwen3:8b', 'gpt-oss:20b', 'gemma3:4b'],
        micro_fallback_model: ['gemma3:4b', 'llama3.2:3b', 'qwen3:4b']
    }
};

const ROLE_THRESHOLDS_MS = {
    fast_chat_model: 3500,
    deep_chat_model: 14000,
    coding_model: 18000,
    micro_fallback_model: 2500
};

const RESPONSE_MODE_BUDGETS_MS = {
    fast: 3500,
    standard: 8000,
    deep: 16000,
    coding: 18000,
    workflow: 16000
};

const ROLE_MAX_PRACTICAL_LATENCY_MS = {
    fast_chat_model: 12000,
    deep_chat_model: 20000,
    coding_model: 22000,
    micro_fallback_model: 5000
};

const BENCHMARK_PROMPTS = {
    fast_chat_model: 'Reply with one short sentence saying hello.',
    deep_chat_model: 'Reason step by step in 3 short bullet points about why local-first assistants matter.',
    coding_model: 'Write a tiny JavaScript function named add that returns a + b.',
    micro_fallback_model: 'What is photosynthesis? Answer in one short sentence.'
};

function detectMachineTierFromBrand(brandString = '') {
    const normalized = brandString.toLowerCase();

    if (normalized.includes('apple m4')) {
        return 'm4';
    }

    if (normalized.includes('apple m2')) {
        return 'm2';
    }

    if (normalized.includes('apple m')) {
        return 'apple_silicon';
    }

    return 'default';
}

function readCpuBrand() {
    try {
        return execSync('sysctl -n machdep.cpu.brand_string', {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
    } catch (error) {
        return 'Unknown CPU';
    }
}

function getMachineInfo() {
    const brand = readCpuBrand();
    return {
        brand,
        tier: detectMachineTierFromBrand(brand)
    };
}

function normalizeInstalledModels(models = []) {
    return models
        .map(model => (typeof model === 'string' ? model : model && model.name))
        .filter(Boolean);
}

function unique(values = []) {
    return [...new Set(values.filter(Boolean))];
}

function getMachineKey(machineInfo = {}) {
    if (machineInfo.tier && machineInfo.tier !== 'default') {
        return machineInfo.tier;
    }

    if (machineInfo.brand) {
        return machineInfo.brand
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '') || 'default';
    }

    return 'default';
}

function matchInstalledModel(candidate, installedModels = []) {
    const baseName = candidate.split(':')[0].toLowerCase();

    return installedModels.find(modelName => {
        const normalized = modelName.toLowerCase();
        return normalized === candidate.toLowerCase()
            || normalized.startsWith(`${baseName}:`)
            || normalized.includes(baseName);
    }) || null;
}

function getRoleCandidates(role, machineTier = 'default') {
    const tierCandidates = ROLE_CANDIDATES[machineTier] || ROLE_CANDIDATES.default;
    return tierCandidates[role] || ROLE_CANDIDATES.default[role] || [];
}

function isBenchmarkAcceptableForRole(role, benchmark = null) {
    if (!benchmark) {
        return true;
    }

    if (benchmark.success === false) {
        return false;
    }

    const latencyMs = benchmark.total_duration_ms ?? benchmark.latency_ms;
    if (!Number.isFinite(latencyMs)) {
        return true;
    }

    return latencyMs <= (ROLE_MAX_PRACTICAL_LATENCY_MS[role] || Number.POSITIVE_INFINITY);
}

function pickRoleModel(role, installedModels = [], benchmarkResults = {}, machineTier = 'default') {
    const resolvedCandidates = unique(
        getRoleCandidates(role, machineTier)
            .map(candidate => matchInstalledModel(candidate, installedModels))
    );

    if (resolvedCandidates.length === 0) {
        return null;
    }

    // Preserve role specialization when the preferred candidate is working
    // within a practical ceiling. Only fall back when a specialized model is
    // clearly failing or unreasonably slow on the current machine.
    for (const modelName of resolvedCandidates) {
        const benchmark = benchmarkResults[modelName];
        if (isBenchmarkAcceptableForRole(role, benchmark)) {
            return modelName;
        }
    }

    const scored = resolvedCandidates.map((modelName, index) => {
        const benchmark = benchmarkResults[modelName] || {};
        const latencyMs = benchmark.latency_ms ?? Number.POSITIVE_INFINITY;
        const failedPenalty = benchmark.success === false ? 100000 : 0;
        const thresholdPenalty = Number.isFinite(latencyMs) && latencyMs > (ROLE_THRESHOLDS_MS[role] || 6000)
            ? 2000
            : 0;

        return {
            modelName,
            score: latencyMs + (index * 250) + thresholdPenalty + failedPenalty,
            latencyMs,
            success: benchmark.success !== false
        };
    });

    scored.sort((a, b) => a.score - b.score);
    return scored[0].modelName;
}

function inferModelRole(intent = 'chat', responseMode = 'standard') {
    if (intent === 'coding') {
        return 'coding_model';
    }

    if (responseMode === 'fast') {
        return 'fast_chat_model';
    }

    if (responseMode === 'deep' || responseMode === 'workflow') {
        return 'deep_chat_model';
    }

    return 'fast_chat_model';
}

function buildHeuristicProfile(installedModels = [], machineInfo = getMachineInfo()) {
    const selections = {};

    ROLE_NAMES.forEach(role => {
        selections[role] = pickRoleModel(role, installedModels, {}, machineInfo.tier)
            || getRoleCandidates(role, machineInfo.tier)[0]
            || null;
    });

    return {
        source: 'heuristic-default',
        generatedAt: new Date().toISOString(),
        machine: machineInfo,
        installedModels: unique(installedModels),
        selections,
        benchmarks: {},
        missingCandidates: []
    };
}

function isLegacyProfileShape(value) {
    return Boolean(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        value.machine &&
        value.selections
    );
}

function normalizeProfileStore(rawValue) {
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
        return {
            version: PROFILE_STORE_VERSION,
            profiles: {}
        };
    }

    if (isLegacyProfileShape(rawValue)) {
        return {
            version: PROFILE_STORE_VERSION,
            profiles: {
                [getMachineKey(rawValue.machine)]: rawValue
            }
        };
    }

    const rawProfiles = rawValue.profiles && typeof rawValue.profiles === 'object'
        ? rawValue.profiles
        : {};

    return {
        version: PROFILE_STORE_VERSION,
        profiles: rawProfiles
    };
}

function selectProfileFromStore(store, machineInfo = getMachineInfo()) {
    const normalizedStore = normalizeProfileStore(store);
    return normalizedStore.profiles[getMachineKey(machineInfo)] || null;
}

async function listInstalledModelsSafe() {
    try {
        const models = await ollamaClient.listModels();
        return normalizeInstalledModels(models);
    } catch (error) {
        actionLogger.logAction('model_profile_list_failed', { error: error.message }, 'warning');
        return null;
    }
}

function readProfileFromDisk(machineInfo = getMachineInfo()) {
    try {
        if (!fs.existsSync(PROFILE_PATH)) {
            return null;
        }

        const file = fs.readFileSync(PROFILE_PATH, 'utf8');
        const parsed = JSON.parse(file);
        return selectProfileFromStore(parsed, machineInfo);
    } catch (error) {
        actionLogger.logAction('model_profile_read_failed', { error: error.message }, 'warning');
        return null;
    }
}

function writeProfileToDisk(profile) {
    const existingStore = readProfileStoreFromDisk();
    const machineKey = getMachineKey(profile.machine);
    const nextStore = {
        version: PROFILE_STORE_VERSION,
        profiles: {
            ...existingStore.profiles,
            [machineKey]: profile
        }
    };

    fs.writeFileSync(PROFILE_PATH, JSON.stringify(nextStore, null, 2));
    return profile;
}

function readProfileStoreFromDisk() {
    try {
        if (!fs.existsSync(PROFILE_PATH)) {
            return normalizeProfileStore(null);
        }

        const file = fs.readFileSync(PROFILE_PATH, 'utf8');
        return normalizeProfileStore(JSON.parse(file));
    } catch (error) {
        actionLogger.logAction('model_profile_store_read_failed', { error: error.message }, 'warning');
        return normalizeProfileStore(null);
    }
}

function getStoredProfiles() {
    return readProfileStoreFromDisk().profiles;
}

async function benchmarkRoleModel(role, modelName) {
    const start = Date.now();

    try {
        const result = await ollamaClient.generateResponse(modelName, BENCHMARK_PROMPTS[role], {
            temperature: 0.1,
            num_predict: role === 'coding_model' ? 80 : 40
        });

        const latencyMs = Date.now() - start;
        return {
            success: Boolean(result && result.success),
            latency_ms: latencyMs,
            total_duration_ms: result.metrics?.totalDurationMs ?? latencyMs,
            load_duration_ms: result.metrics?.loadDurationMs ?? null,
            eval_duration_ms: result.metrics?.evalDurationMs ?? null,
            prompt_role: role,
            measured_at: new Date().toISOString()
        };
    } catch (error) {
        return {
            success: false,
            latency_ms: Date.now() - start,
            prompt_role: role,
            measured_at: new Date().toISOString(),
            error: error.message
        };
    }
}

async function runBenchmarks(options = {}) {
    const machine = options.machine || getMachineInfo();
    const hasExplicitInstalledModels = Array.isArray(options.installedModels);
    const listedModels = hasExplicitInstalledModels ? options.installedModels : await listInstalledModelsSafe();
    let installedModels = normalizeInstalledModels(listedModels || []);

    if (!hasExplicitInstalledModels && listedModels === null && installedModels.length === 0) {
        const storedProfile = readProfileFromDisk(machine);
        installedModels = normalizeInstalledModels(storedProfile?.installedModels || []);
    }

    if (!hasExplicitInstalledModels && listedModels === null && installedModels.length === 0) {
        installedModels = unique(ROLE_NAMES.flatMap(role => getRoleCandidates(role, machine.tier)));
    }

    const benchmarks = {};
    const missingCandidates = new Set();

    actionLogger.logAction('model_profile_benchmark', {
        machineTier: machine.tier,
        installedCount: installedModels.length
    }, 'pending');

    for (const role of ROLE_NAMES) {
        const candidates = getRoleCandidates(role, machine.tier);

        for (const candidate of candidates) {
            const resolvedModel = matchInstalledModel(candidate, installedModels);
            if (!resolvedModel) {
                missingCandidates.add(candidate);
                continue;
            }

            if (benchmarks[resolvedModel]) {
                continue;
            }

            benchmarks[resolvedModel] = await benchmarkRoleModel(role, resolvedModel);
        }
    }

    const selections = {};
    ROLE_NAMES.forEach(role => {
        selections[role] = pickRoleModel(role, installedModels, benchmarks, machine.tier)
            || getRoleCandidates(role, machine.tier)[0]
            || null;
    });

    const profile = {
        source: 'benchmark',
        generatedAt: new Date().toISOString(),
        machine,
        installedModels: unique(installedModels),
        selections,
        benchmarks,
        missingCandidates: [...missingCandidates]
    };

    if (options.persist !== false) {
        writeProfileToDisk(profile);
    }

    actionLogger.logAction('model_profile_benchmark', {
        machineTier: machine.tier,
        selections
    }, 'success');

    return profile;
}

async function getActiveProfile() {
    const machine = getMachineInfo();
    const profile = readProfileFromDisk();

    if (profile && profile.machine && profile.machine.tier === machine.tier) {
        return profile;
    }

    const installedModels = await listInstalledModelsSafe() || [];
    return buildHeuristicProfile(installedModels, machine);
}

async function ensureProfile() {
    const machine = getMachineInfo();
    const existing = readProfileFromDisk();

    if (existing && existing.machine && existing.machine.tier === machine.tier) {
        return existing;
    }

    const installedModels = await listInstalledModelsSafe() || [];
    const profile = buildHeuristicProfile(installedModels, machine);
    writeProfileToDisk(profile);
    return profile;
}

async function getSelectionForRequest({ intent = 'chat', responseMode = 'standard' } = {}) {
    const profile = await getActiveProfile();
    const modelRole = inferModelRole(intent, responseMode);
    const preferredModel = profile.selections[modelRole] || null;
    const fallbackModel = profile.selections.micro_fallback_model || null;
    const latencyBudgetMs = RESPONSE_MODE_BUDGETS_MS[responseMode] || RESPONSE_MODE_BUDGETS_MS.standard;
    const preferredBenchmark = preferredModel
        ? (profile.benchmarks?.[preferredModel] || null)
        : null;

    const candidateModels = unique([
        preferredModel,
        fallbackModel,
        ...getRoleCandidates(modelRole, profile.machine?.tier || 'default')
            .map((candidate) => matchInstalledModel(candidate, profile.installedModels || []))
    ]);
    const telemetryChoice = modelTelemetry.chooseFastestWithinBudget(candidateModels, latencyBudgetMs);
    const benchmarkChoices = candidateModels
        .map((modelName, index) => {
            const benchmark = profile.benchmarks?.[modelName] || null;
            const latencyMs = benchmark?.total_duration_ms ?? benchmark?.latency_ms;
            return {
                modelName,
                index,
                latencyMs,
                success: benchmark && benchmark.success !== false
            };
        })
        .filter((entry) => entry.modelName && entry.success && Number.isFinite(entry.latencyMs));
    benchmarkChoices.sort((a, b) => {
        if (a.latencyMs !== b.latencyMs) {
            return a.latencyMs - b.latencyMs;
        }
        return a.index - b.index;
    });

    const benchmarkChoice = benchmarkChoices.find((entry) => entry.latencyMs <= latencyBudgetMs)
        || (responseMode === 'fast' ? benchmarkChoices[0] : null);
    const selectedModel = telemetryChoice?.model
        || benchmarkChoice?.modelName
        || (preferredModel && isBenchmarkAcceptableForRole(modelRole, preferredBenchmark) ? preferredModel : null)
        || fallbackModel;

    return {
        modelRole,
        preferredModel: selectedModel,
        fallbackModel,
        machine: profile.machine,
        profileSource: telemetryChoice
            ? `${profile.source}+telemetry`
            : benchmarkChoice
                ? `${profile.source}+latency-first`
                : profile.source,
        latencyBudgetMs
    };
}

module.exports = {
    PROFILE_PATH,
    PROFILE_STORE_VERSION,
    ROLE_NAMES,
    BENCHMARK_PROMPTS,
    detectMachineTierFromBrand,
    getMachineInfo,
    getMachineKey,
    normalizeInstalledModels,
    normalizeProfileStore,
    selectProfileFromStore,
    matchInstalledModel,
    getRoleCandidates,
    pickRoleModel,
    inferModelRole,
    buildHeuristicProfile,
    readProfileFromDisk,
    readProfileStoreFromDisk,
    writeProfileToDisk,
    getStoredProfiles,
    runBenchmarks,
    getActiveProfile,
    ensureProfile,
    getSelectionForRequest
};
