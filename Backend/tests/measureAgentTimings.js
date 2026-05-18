const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

const novaAgent = require('../agents/nova');
const dexAgent = require('../agents/dex');
const rexAgent = require('../agents/rex');
const ivyAgent = require('../agents/ivy');
const miloAgent = require('../agents/milo');
const noraAgent = require('../agents/nora');
const atlasWorkflow = require('../workflows/atlas');
const prismWorkflow = require('../workflows/prism');

const workspaceDir = path.join(__dirname, '..', '.runtime', 'agent-timing-workspace');
fs.mkdirSync(workspaceDir, { recursive: true });
process.env.SUNDAY_WORKSPACE_DIR = workspaceDir;

async function measure(label, fn) {
    const startedAt = performance.now();
    try {
        const result = await fn();
        const endedAt = performance.now();
        const durationMs = Math.round((endedAt - startedAt) * 100) / 100;
        return {
            label,
            success: !(result && typeof result === 'object' && result.success === false),
            durationMs,
            result: summarizeResult(result)
        };
    } catch (error) {
        const endedAt = performance.now();
        const durationMs = Math.round((endedAt - startedAt) * 100) / 100;
        return {
            label,
            success: false,
            durationMs,
            error: error.message
        };
    }
}

function summarizeResult(result) {
    if (result == null) {
        return null;
    }

    if (typeof result === 'string') {
        return truncate(result);
    }

    if (typeof result !== 'object') {
        return result;
    }

    return {
        success: result.success,
        agent: result.agent,
        workflow: result.workflow,
        response: truncate(result.response || result.message || result.preview || ''),
        error: result.error || null,
        taskId: result.taskId || null,
        projectPath: result.project?.path || null
    };
}

function truncate(value = '', maxLength = 180) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= maxLength) {
        return text;
    }
    return `${text.slice(0, maxLength - 1)}…`;
}

async function main() {
    const tasks = [
        {
            label: 'nova',
            run: () => novaAgent.process('How are you today?')
        },
        {
            label: 'dex',
            run: () => dexAgent.process('Write a JavaScript function to add two numbers.')
        },
        {
            label: 'rex',
            run: () => rexAgent.process('List running apps')
        },
        {
            label: 'ivy',
            run: () => ivyAgent.process('send a WhatsApp message to chuyash saying timing benchmark hello', {
                inputMode: 'voice'
            })
        },
        {
            label: 'milo',
            run: () => miloAgent.process('create a presentation on Sunday timing results for operators with 5 slides')
        },
        {
            label: 'nora',
            run: () => noraAgent.process('Remember that the timing benchmark label is Sunday V1.')
        },
        {
            label: 'atlas_workflow',
            run: () => atlasWorkflow.run('build a landing page website for Sunday Timing Lab')
        },
        {
            label: 'prism_workflow',
            run: () => prismWorkflow.run('create a presentation on Sunday timing results for operators with 5 slides')
        }
    ];

    const results = [];
    for (const task of tasks) {
        results.push(await measure(task.label, task.run));
    }

    const summary = {
        generatedAt: new Date().toISOString(),
        workspaceDir,
        results
    };

    console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
    console.error(JSON.stringify({
        success: false,
        error: error.message
    }, null, 2));
    process.exit(1);
});
