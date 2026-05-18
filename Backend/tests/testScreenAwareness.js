const assert = require('assert');

const router = require('../core/router');
const brainRouter = require('../core/brainRouter');
const screenTool = require('../tools/screenTool');
const intelligenceTrainer = require('../core/jarvisIntelligenceTrainer');

(() => {
    assert.strictEqual(router.detectIntent('what is happening here'), 'screen');
    assert.strictEqual(router.detectIntent('fix this error'), 'screen');
    assert.strictEqual(router.detectIntent('what should I do next'), 'screen');
    assert.strictEqual(router.detectIntent("what's on my mac's screen right now"), 'screen');
    assert.strictEqual(brainRouter.detectRequestType("read my mac screen"), 'screen');
    assert.strictEqual(brainRouter.detectRequestType('summarize this page'), 'screen');
    assert.strictEqual(router.detectIntent('ask ChatGPT explain this hard question'), 'macControl');
    assert.strictEqual(brainRouter.detectRequestType('ask ChatGPT explain this hard question'), 'macControl');
    assert.strictEqual(router.detectIntent('open ChatGPT and search for quantum computing'), 'macControl');
    assert.strictEqual(brainRouter.detectRequestType('open ChatGPT and search for quantum computing'), 'macControl');

    const redacted = screenTool.redactSensitiveText('OTP: 884422 password: secret123 email me@test.com');
    assert.ok(!redacted.includes('884422'), 'OTP should be redacted from screen text');
    assert.ok(!redacted.includes('secret123'), 'Password should be redacted from screen text');
    assert.ok(!redacted.includes('me@test.com'), 'Email should be redacted from screen text');

    const promptContext = intelligenceTrainer.formatScreenContextForPrompt({
        activeWindow: { app: 'Code', title: 'App.js' },
        visibleText: 'Render Error password: secret123'
    });
    assert.ok(promptContext.includes('Active app: Code'));
    assert.ok(promptContext.includes('Window title: App.js'));
    assert.ok(!promptContext.includes('secret123'), 'Prompt screen context should be privacy-redacted');

    console.log('Screen awareness tests passed.');
})();
