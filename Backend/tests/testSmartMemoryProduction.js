const assert = require('assert');
const nora = require('../agents/nora');

(() => {
    const profile = {
        identity: {
            name: 'Lavanya Arora',
            creator: 'Lavanya Arora',
            favoriteCodingLanguage: 'JavaScript'
        },
        favorites: {
            'coding language': 'JavaScript',
            color: 'blue'
        },
        pinnedMemories: [
            {
                id: 1,
                content: 'favorite_coding_language: Python',
                category: 'preference',
                importance: 90,
                confidence: 0.8,
                pinned: true
            },
            {
                id: 3,
                content: 'User name is John',
                category: 'identity',
                importance: 100,
                confidence: 0.95,
                pinned: true
            },
            {
                id: 4,
                content: 'Memory test marker: Orion enjoys cardamom coffee during late-night planning',
                category: 'preference',
                importance: 95,
                confidence: 0.8,
                pinned: true
            },
            {
                id: 2,
                content: 'User favorite editor is VS Code.',
                category: 'preference',
                importance: 91,
                confidence: 0.9,
                pinned: true
            }
        ],
        activeTasks: [{ taskId: 'task_1', description: 'Finish V2', status: 'in_progress' }]
    };

    const summary = nora.buildSmartProfileSummary(profile);
    assert.ok(summary.response.includes('Your name is Lavanya Arora.'), 'Summary should include name naturally');
    assert.ok(summary.response.includes('You created me, SUNDAY.'), 'Summary should include creator naturally');
    assert.ok(summary.response.includes('Your favorite coding language is JavaScript.'), 'Summary should include current coding language');
    assert.ok(summary.response.includes('Your favorite color is blue.'), 'Summary should include favorites');
    assert.ok(summary.response.includes('Your favorite editor is VS Code.'), 'Summary should include useful pinned memory');
    assert.ok(!summary.response.includes('favorite_coding_language:'), 'Summary should not dump raw preference records');
    assert.ok(!summary.response.includes('Python'), 'Summary should not surface contradicted raw pinned coding language');
    assert.ok(!summary.response.includes('John'), 'Summary should not surface contradicted pinned identity');
    assert.ok(!summary.response.includes('Orion'), 'Summary should not surface synthetic memory test rows');
    assert.ok(summary.response.includes('tracking 1 active task'), 'Summary should mention active task count');

    assert.strictEqual(nora.isRawPreferenceLine('favorite_color: blue'), true, 'Raw preference detection should catch key/value rows');
    assert.strictEqual(nora.isRawPreferenceLine('Your favorite color is blue.'), false, 'Natural memory sentence should not be raw');
    assert.strictEqual(nora.isDuplicateProfileMemory('User name is John', profile.identity, profile.favorites), true, 'Canonical identity should suppress stale pinned names');
    assert.strictEqual(nora.isLowValueMemoryLine('Memory test marker: Orion enjoys coffee'), true, 'Synthetic test rows should be filtered');
    assert.strictEqual(nora.humanizeMemoryLine('User favorite editor is VS Code'), 'Your favorite editor is VS Code.', 'Humanizer should produce spoken memory text');

    const preference = nora.extractPreference('my favorite coding language is JavaScript');
    assert.deepStrictEqual(preference, {
        key: 'favorite_coding_language',
        value: 'JavaScript'
    });

    console.log('Smart memory production tests passed.');
})();
