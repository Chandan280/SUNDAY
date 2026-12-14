#!/usr/bin/env node

const { SundayCognitiveMemoryHarness } = require('../core/sundayCognitiveMemoryHarness');

async function main() {
    const repair = !process.argv.includes('--no-repair');
    const harness = new SundayCognitiveMemoryHarness();
    const report = await harness.run({ repair });
    console.log(`\n${report.chatSummary}\n`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error('SUNDAY memory evaluation failed:', error);
        process.exit(1);
    });
}

module.exports = { main };
