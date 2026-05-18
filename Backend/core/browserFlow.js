const browserTool = require('../tools/browserTool');

class BrowserFlow {
    describeResult(action, result = {}) {
        if (!result.success) {
            return `${action} failed: ${result.recovery || result.error || 'unknown error'}`;
        }

        if (action === 'navigate') {
            return `Opened ${result.title || result.url || 'page'}`;
        }
        if (action === 'read' || action === 'read_page' || action === 'summary') {
            return `Read ${result.title || result.selector || 'page'}${result.text ? ` (${result.text.length} chars)` : ''}`;
        }
        if (action === 'click' || action === 'click_text') {
            return result.message || 'Clicked target';
        }
        if (action === 'type' || action === 'fill') {
            return result.message || 'Filled field';
        }
        if (action === 'press') {
            return result.message || 'Pressed key';
        }
        return result.message || `${action} completed`;
    }

    async run({ steps = [], actions = null, headless = true, dryRun = false } = {}) {
        if ((!steps || steps.length === 0) && Array.isArray(actions)) {
            steps = actions.map((action) => ({
                action: action.type || action.action,
                ...action
            }));
        }

        if (!Array.isArray(steps) || steps.length === 0) {
            return {
                success: false,
                error: 'At least one browser flow step is required.'
            };
        }

        if (dryRun) {
            const unsupported = steps
                .map((step, index) => ({ index, action: String(step?.action || '').trim().toLowerCase() }))
                .filter(step => ![
                    'init',
                    'navigate',
                    'read',
                    'read_page',
                    'summary',
                    'click',
                    'click_text',
                    'type',
                    'fill',
                    'press',
                    'wait',
                    'screenshot'
                ].includes(step.action));
            return {
                success: unsupported.length === 0,
                dryRun: true,
                checkedSteps: steps.length,
                unsupported,
                message: unsupported.length === 0
                    ? `Browser flow dry-run validated ${steps.length} step${steps.length === 1 ? '' : 's'}.`
                    : `Unsupported browser flow actions: ${unsupported.map(step => step.action || `step ${step.index}`).join(', ')}.`
            };
        }

        const results = [];
        let pageId = null;

        for (let index = 0; index < steps.length; index += 1) {
            const step = steps[index] || {};
            const action = String(step.action || '').trim().toLowerCase();
            let result;

            if (action === 'init') {
                result = await browserTool.initBrowser(step.headless !== false && headless !== false);
            } else if (action === 'navigate') {
                result = await browserTool.navigateTo(step.url);
                if (result.success && result.pageId) {
                    pageId = result.pageId;
                }
            } else if (action === 'read') {
                result = await browserTool.getText(step.pageId || pageId, step.selector || 'body');
            } else if (action === 'read_page' || action === 'summary') {
                result = await browserTool.getPageSummary(step.pageId || pageId);
            } else if (action === 'click') {
                result = await browserTool.clickElement(step.pageId || pageId, step.selector);
            } else if (action === 'click_text') {
                result = await browserTool.clickByText(step.pageId || pageId, step.text || step.label || '');
            } else if (action === 'type') {
                result = await browserTool.typeText(step.pageId || pageId, step.selector, step.text || '');
            } else if (action === 'fill') {
                const fields = step.fields && typeof step.fields === 'object' ? Object.entries(step.fields) : [[step.selector, step.text || '']];
                const fieldResults = [];
                for (const [selector, value] of fields) {
                    fieldResults.push(await browserTool.typeText(step.pageId || pageId, selector, String(value || '')));
                }
                result = {
                    success: fieldResults.every((entry) => entry.success),
                    fields: fieldResults,
                    message: `Filled ${fieldResults.filter((entry) => entry.success).length} field${fieldResults.length === 1 ? '' : 's'}.`,
                    error: fieldResults.find((entry) => !entry.success)?.error
                };
            } else if (action === 'press') {
                result = await browserTool.pressKey(step.pageId || pageId, step.key || 'Enter');
            } else if (action === 'wait') {
                result = await browserTool.waitForSelector(step.pageId || pageId, step.selector, step.timeout || 5000);
            } else if (action === 'screenshot') {
                result = await browserTool.screenshot(step.pageId || pageId, step.path);
            } else {
                result = {
                    success: false,
                    error: `Unsupported browser flow action: ${action || 'missing'}`
                };
            }

            results.push({
                index,
                action,
                result,
                summary: this.describeResult(action, result)
            });

            if (!result.success && step.continueOnError !== true) {
                return {
                    success: false,
                    failedStep: index,
                    results,
                    message: result.recovery || result.error || 'Browser flow failed.',
                    recovery: result.recovery || result.error || 'Review the failed browser step and try a visible selector, label, or text target.',
                    candidates: result.candidates || []
                };
            }
        }

        return {
            success: true,
            pageId,
            results,
            message: `Browser flow completed ${results.length} step${results.length === 1 ? '' : 's'}.`,
            summary: results.map((entry) => entry.summary).join(' ')
        };
    }
}

module.exports = new BrowserFlow();
