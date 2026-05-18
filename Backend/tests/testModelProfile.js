const assert = require('assert');
const router = require('../core/router');
const modelProfileManager = require('../core/modelProfileManager');

function testMachineTierDetection() {
    assert.strictEqual(modelProfileManager.detectMachineTierFromBrand('Apple M4'), 'm4');
    assert.strictEqual(modelProfileManager.detectMachineTierFromBrand('Apple M2'), 'm2');
    console.log('✅ Machine tier detection works');
}

function testResponseModeDetection() {
    assert.strictEqual(router.detectResponseMode('hello'), 'fast');
    assert.strictEqual(router.detectResponseMode('who is pm of india?'), 'fast');
    assert.strictEqual(router.detectResponseMode('where is dehradun located?'), 'fast');
    assert.strictEqual(router.detectResponseMode('Explain the architecture of this system in detail'), 'deep');
    assert.strictEqual(router.detectResponseMode('Write a React component for a navbar'), 'coding');
    assert.strictEqual(router.detectResponseMode('Build a website step by step'), 'workflow');
    console.log('✅ Response mode detection works');
}

function testHeuristicSelections() {
    const profile = modelProfileManager.buildHeuristicProfile([
        'qwen2.5:7b',
        'gemma3:4b',
        'qwen2.5-coder:7b',
        'llama3.2:3b'
    ], {
        brand: 'Apple M4',
        tier: 'm4'
    });

    assert.strictEqual(profile.selections.fast_chat_model, 'gemma3:4b');
    assert.strictEqual(profile.selections.coding_model, 'qwen2.5-coder:7b');
    assert.ok(Array.isArray(profile.installedModels));
    assert.strictEqual(profile.installedModels.length, 4);
    assert.ok(profile.selections.deep_chat_model);
    assert.ok(profile.selections.micro_fallback_model);
    console.log('✅ Heuristic model selections work');
}

function testProfileStoreMigration() {
    const legacyProfile = {
        source: 'benchmark',
        machine: {
            brand: 'Apple M4',
            tier: 'm4'
        },
        selections: {
            fast_chat_model: 'llama3.2:3b',
            deep_chat_model: 'gemma3:4b',
            coding_model: 'qwen2.5-coder:7b',
            micro_fallback_model: 'llama3.2:3b'
        },
        benchmarks: {}
    };

    const store = modelProfileManager.normalizeProfileStore(legacyProfile);
    assert.strictEqual(store.version, modelProfileManager.PROFILE_STORE_VERSION);
    assert.ok(store.profiles.m4);
    assert.strictEqual(store.profiles.m4.selections.coding_model, 'qwen2.5-coder:7b');
    console.log('✅ Legacy profile migrates into machine-specific store');
}

function testSelectProfileFromStore() {
    const store = {
        version: modelProfileManager.PROFILE_STORE_VERSION,
        profiles: {
            m4: {
                machine: { brand: 'Apple M4', tier: 'm4' },
                selections: { fast_chat_model: 'llama3.2:3b' }
            },
            m2: {
                machine: { brand: 'Apple M2', tier: 'm2' },
                selections: { fast_chat_model: 'gemma3:4b' }
            }
        }
    };

    const m4Profile = modelProfileManager.selectProfileFromStore(store, {
        brand: 'Apple M4',
        tier: 'm4'
    });
    const m2Profile = modelProfileManager.selectProfileFromStore(store, {
        brand: 'Apple M2',
        tier: 'm2'
    });

    assert.strictEqual(m4Profile.selections.fast_chat_model, 'llama3.2:3b');
    assert.strictEqual(m2Profile.selections.fast_chat_model, 'gemma3:4b');
    console.log('✅ Machine-specific profile selection works');
}

async function testRouteCarriesModelRole() {
    const route = await router.routeRequest('Write a React component for a navbar');
    assert.strictEqual(route.agent, 'dex');
    assert.strictEqual(route.responseMode, 'coding');
    assert.strictEqual(route.modelRole, 'coding_model');
    assert.ok(route.preferredModel);
    console.log('✅ Routed requests carry model role + preferred model');
}

async function testLiveBenchmarkProfile() {
    const profile = await modelProfileManager.runBenchmarks({ persist: false });

    assert.ok(profile.machine);
    assert.ok(profile.selections.fast_chat_model);
    assert.ok(profile.selections.deep_chat_model);
    assert.ok(profile.selections.coding_model);
    assert.ok(profile.selections.micro_fallback_model);
    assert.ok(Array.isArray(profile.installedModels));
    assert.ok(Array.isArray(profile.missingCandidates));
    assert.ok(Object.keys(profile.benchmarks).length > 0);

    console.log('✅ Live benchmark profile generated');
    console.log('   Machine:', `${profile.machine.brand} (${profile.machine.tier})`);
    console.log('   Selections:', JSON.stringify(profile.selections, null, 2));
}

async function runAllTests() {
    console.log('\n=== Running Model Profile Tests ===\n');
    testMachineTierDetection();
    testResponseModeDetection();
    testHeuristicSelections();
    testProfileStoreMigration();
    testSelectProfileFromStore();
    await testRouteCarriesModelRole();
    await testLiveBenchmarkProfile();
    console.log('\nPassed: 7/7');
}

if (require.main === module) {
    runAllTests()
        .then(() => process.exit(0))
        .catch(error => {
            console.error(`❌ ${error.message}`);
            process.exit(1);
        });
}

module.exports = {
    testMachineTierDetection,
    testResponseModeDetection,
    testHeuristicSelections,
    testProfileStoreMigration,
    testSelectProfileFromStore,
    testRouteCarriesModelRole,
    testLiveBenchmarkProfile,
    runAllTests
};
