const assert = require('assert');
const intelligenceTrainer = require('../core/jarvisIntelligenceTrainer');
const nova = require('../agents/nova');

(() => {
    assert.strictEqual(
        intelligenceTrainer.normalizeInput('sundae give me best free option for not taking'),
        'Sunday give me best free option for note taking'
    );

    const repaired = intelligenceTrainer.repairResponse(
        "As an AI language model, I think I can't directly control external applications. Photosynthesis is useful.",
        { responseMode: 'fast' }
    );
    assert.ok(!/as an ai language model/i.test(repaired), 'Should remove AI boilerplate');
    assert.ok(!/can't directly control/i.test(repaired), 'Should remove false capability disclaimers');

    const profile = intelligenceTrainer.analyze('what do you know about me', {});
    assert.strictEqual(profile.asksPersonal, true, 'Should detect personal memory questions');
    assert.strictEqual(profile.memoryPolicy, 'use_profile_first', 'Personal questions should use profile first');

    const prompt = intelligenceTrainer.buildSystemPrompt({
        responseMode: 'standard',
        temporalContext: 'Today is Sunday.',
        capabilityGuide: 'SUNDAY can use tools.',
        screenContext: 'Active app: Safari\nVisible text: Render Error',
        identitySnapshot: 'name=Lavanya Arora',
        relevantMemory: 'favorite coding language=JavaScript'
    });
    assert.ok(prompt.includes('Lavanya Arora'), 'Prompt should include identity memory');
    assert.ok(prompt.includes('JavaScript'), 'Prompt should include relevant memory');
    assert.ok(/warm Jarvis-style desktop companion/i.test(prompt), 'Prompt should include the Warm Jarvis persona layer');
    assert.ok(prompt.includes('Active app: Safari'), 'Prompt should include screen context when supplied');
    assert.ok(/Apple Music is the preferred music player/.test(prompt), 'Prompt should encode Apple Music preference');

    const redacted = intelligenceTrainer.redactSensitiveText('password: hunter2 otp: 123456 card 4242 4242 4242 4242');
    assert.ok(!redacted.includes('hunter2'), 'Password should be redacted');
    assert.ok(!redacted.includes('4242 4242 4242 4242'), 'Card numbers should be redacted');

    const internalLeak = intelligenceTrainer.repairResponse('Handing off to rex: Intent "macControl" routed to rex agent. Rex is opening Music.');
    assert.ok(!/Handing off|routed to|Rex is/i.test(internalLeak), 'Internal routing should be stripped');

    assert.strictEqual(
        nova.normalizeFastInput('Sunday what is not taking'),
        'what is note taking'
    );

    console.log('Jarvis intelligence trainer tests passed.');
})();
