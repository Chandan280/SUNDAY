const { performance } = require('perf_hooks');
const novaAgent = require('../agents/nova');

const PROMPTS = [
    { label: 'who_is', prompt: 'Who is Albert Einstein?' },
    { label: 'what_is', prompt: 'What is photosynthesis?' },
    { label: 'tell_me_about', prompt: 'Tell me about black holes.' },
    { label: 'when_was', prompt: 'When was the internet invented?' },
    { label: 'where_is', prompt: 'Where is the Eiffel Tower?' }
];

function summarize(text = '', max = 180) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (value.length <= max) {
        return value;
    }
    return `${value.slice(0, max - 1)}…`;
}

async function measureOne(entry) {
    const startedAt = performance.now();
    const result = await novaAgent.process(entry.prompt);
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

    return {
        label: entry.label,
        prompt: entry.prompt,
        success: result.success !== false,
        durationMs,
        model: result.model || null,
        response: summarize(result.response || result.error || '')
    };
}

async function main() {
    const results = [];
    for (const entry of PROMPTS) {
        results.push(await measureOne(entry));
    }

    console.log(JSON.stringify({
        generatedAt: new Date().toISOString(),
        results
    }, null, 2));
}

main().catch((error) => {
    console.error(JSON.stringify({
        success: false,
        error: error.message
    }, null, 2));
    process.exit(1);
});
