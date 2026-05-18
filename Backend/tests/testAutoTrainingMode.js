const assert = require('assert');

const autoTrainingMode = require('../core/autoTrainingMode');

(() => {
    const originalSave = autoTrainingMode.save;
    autoTrainingMode.save = () => {};
    try {
        autoTrainingMode.resetForTests();

        const lesson = autoTrainingMode.observeOutcome({
            input: 'close safari',
            route: { agent: 'rex', intent: 'macControl' },
            result: {
                success: true,
                action: { type: 'command' },
                response: 'Executed the system command.'
            },
            content: 'Executed the system command.'
        });

        assert.ok(lesson, 'Unknown action should create a lesson');
        assert.strictEqual(lesson.kind, 'unknown_action');
        assert.match(lesson.nextTime, /structured close commands/);

        const promptLessons = autoTrainingMode.getPromptLessons('please close chrome', { agent: 'rex', intent: 'macControl' });
        assert.match(promptLessons, /Previous unknown_action/);

        const second = autoTrainingMode.observeOutcome({
            input: 'close safari',
            route: { agent: 'rex', intent: 'macControl' },
            result: { success: false, error: 'Window not found' },
            content: 'Window not found'
        });
        assert.ok(second.hits >= 2, 'Repeated mistakes should update the same lesson');

        console.log('Auto training mode tests passed.');
    } finally {
        autoTrainingMode.save = originalSave;
    }
})();
