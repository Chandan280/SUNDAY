#!/usr/bin/env node

const { SundayCognitiveMemoryHarness } = require('../core/sundayCognitiveMemoryHarness');

async function main() {
    const harness = new SundayCognitiveMemoryHarness();
    const health = await harness.health();
    console.log('\nSUNDAY Cognitive Memory Health');
    console.log(`Health score: ${health.healthScore}/100 (${health.status})`);
    console.log(health.summary);
    console.log(`Entries: ${health.stats.totalEntries}`);
    console.log(`Preferences: ${health.stats.preferences}`);
    console.log(`Facts: ${health.stats.facts}`);
    console.log(`Conversations: ${health.stats.conversations}`);
    console.log(`Duplicate groups: ${health.diagnostics.duplicateGroups.length}`);
    console.log(`Conflict candidates: ${health.diagnostics.conflictCandidates.length}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error('SUNDAY memory health failed:', error);
        process.exit(1);
    });
}

module.exports = { main };
