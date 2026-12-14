const assert = require('assert');
const unifiedAI = require('../core/unifiedAI');

function testDefaultPolicyIsLocalOnly() {
    const policy = unifiedAI.normalizePolicy();
    assert.strictEqual(policy.purpose, 'core_chat');
    assert.strictEqual(policy.allowCloudFallback, false);
    assert.strictEqual(policy.localOnly, true);
    console.log('✅ Default policy is local-only');
}

function testCoreRequestsCannotUseCloudFallback() {
    const decision = unifiedAI.evaluateCloudFallbackPolicy({
        purpose: 'core_chat',
        allowCloudFallback: true
    });

    assert.strictEqual(decision.permittedByRequest, false);
    assert.match(decision.reason, /not allowed/i);
    console.log('✅ Core requests block cloud fallback');
}

function testOptionalResearchCanRequestFallback() {
    const decision = unifiedAI.evaluateCloudFallbackPolicy({
        purpose: 'optional_research',
        allowCloudFallback: true,
        localOnly: false
    });

    assert.strictEqual(decision.permittedByRequest, true);
    assert.strictEqual(decision.policy.localOnly, false);
    console.log('✅ Optional research can request fallback');
}

function testPolicyStatusAdvertisesLocalCore() {
    const status = unifiedAI.getPolicyStatus();
    assert.strictEqual(status.localCoreOnly, true);
    assert.ok(status.optionalFallbackPurposes.includes('optional_research'));
    assert.ok(status.alwaysLocalPurposes.includes('core_coding'));
    console.log('✅ Policy status advertises local-core behavior');
}

function runAllTests() {
    console.log('\n=== Running Local-First Policy Tests ===\n');
    testDefaultPolicyIsLocalOnly();
    testCoreRequestsCannotUseCloudFallback();
    testOptionalResearchCanRequestFallback();
    testPolicyStatusAdvertisesLocalCore();
    console.log('\nPassed: 4/4');
}

if (require.main === module) {
    try {
        runAllTests();
        process.exit(0);
    } catch (error) {
        console.error(`❌ ${error.message}`);
        process.exit(1);
    }
}

module.exports = {
    testDefaultPolicyIsLocalOnly,
    testCoreRequestsCannotUseCloudFallback,
    testOptionalResearchCanRequestFallback,
    testPolicyStatusAdvertisesLocalCore,
    runAllTests
};
