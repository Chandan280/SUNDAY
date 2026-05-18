#!/usr/bin/env node

const { SundayCognitiveMemoryHarness } = require('../core/sundayCognitiveMemoryHarness');

async function main() {
    const harness = new SundayCognitiveMemoryHarness();
    const report = await harness.repair();
    console.log('\nSUNDAY Cognitive Memory Repair');
    console.log(`Snapshot: ${report.snapshot.path}`);
    if (report.actions.length === 0) {
        console.log('No repair actions were needed.');
    } else {
        report.actions.forEach((action) => {
            console.log(`- ${action.type}: ${action.summary}`);
        });
    }
    console.log(`Health score after repair: ${report.health.healthScore}/100 (${report.health.status})`);
    console.log(`Report: ${report.path}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error('SUNDAY memory repair failed:', error);
        process.exit(1);
    });
}

module.exports = { main };
