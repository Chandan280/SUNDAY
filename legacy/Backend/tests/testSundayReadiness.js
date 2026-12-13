const assert = require('assert');

const API_URL = 'http://127.0.0.1:3001/api/agent';

async function ask(input, mode) {
    const start = Date.now();
    const response = await fetch(API_URL, {
        method: 'POST',
        headers: {
            'content-type': 'application/json'
        },
        body: JSON.stringify({
            input,
            mode
        })
    });

    const durationMs = Date.now() - start;
    const data = await response.json();
    return {
        ok: response.ok,
        status: response.status,
        durationMs,
        data
    };
}

function printResult(label, result) {
    const reply = String(result.data?.result?.response || result.data?.content || result.data?.response || '').replace(/\s+/g, ' ').trim();
    const routeModel = result.data?.route?.preferredModel || 'default';
    const actualModel = result.data?.result?.model || 'unknown';
    console.log(`${label}: ${result.durationMs} ms`);
    console.log(`  route=${routeModel} actual=${actualModel}`);
    console.log(`  reply=${reply}`);
}

async function run() {
    const photosynthesis = await ask('What is photosynthesis?');
    assert.strictEqual(photosynthesis.ok, true, 'Photosynthesis request should succeed');
    printResult('stable_fact', photosynthesis);

    const systemClock = await ask("what is today's date and time");
    assert.strictEqual(systemClock.ok, true, 'System clock request should succeed');
    assert.match(
        String(systemClock.data?.result?.response || ''),
        /2026|2027|2028/,
        'System clock response should use the current machine year instead of a stale training date'
    );
    printResult('system_clock', systemClock);

    const ceoFirst = await ask('Who is the CEO of OpenAI?');
    assert.strictEqual(ceoFirst.ok, true, 'CEO query should succeed');
    printResult('ceo_first', ceoFirst);

    const ceoSecond = await ask('Who is the CEO of OpenAI?');
    assert.strictEqual(ceoSecond.ok, true, 'Repeated CEO query should succeed');
    printResult('ceo_second', ceoSecond);

    const newsFirst = await ask('What is the latest OpenAI news?');
    assert.strictEqual(newsFirst.ok, true, 'OpenAI news query should succeed');
    printResult('news_first', newsFirst);

    const newsSecond = await ask('What is the latest OpenAI news?');
    assert.strictEqual(newsSecond.ok, true, 'Repeated OpenAI news query should succeed');
    printResult('news_second', newsSecond);
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
