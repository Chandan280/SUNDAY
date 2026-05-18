// Routine Executor - Execute saved routines/macros
const { exec } = require('child_process');
const actionLogger = require('../logs/actionLogger');
const memoryDb = require('../memory/db');

const NON_ROUTINE_PATTERNS = [
    /^(what|who|where|when|why|how)\b/i,
    /\b(tell me|explain|define|calculate|convert|what do you know)\b/i
];

async function executeRoutine(routineName, parameters = {}) {
    actionLogger.logAction('routine_execute', { routineName, parameters }, 'pending');
    
    try {
        // Get routine from database
        const routines = await new Promise((resolve, reject) => {
            memoryDb.getMemory().then(memory => {
                resolve(memory.routines);
            }).catch(reject);
        });
        
        const routineSequence = routines[routineName];
        
        if (!routineSequence) {
            throw new Error(`Routine '${routineName}' not found`);
        }
        
        // Parse and execute the routine sequence
        const steps = JSON.parse(routineSequence);
        const results = [];
        
        for (const step of steps) {
            const result = await executeStep(step, parameters);
            results.push(result);
        }
        
        actionLogger.logAction('routine_execute', { routineName, stepsExecuted: results.length }, 'success');
        
        return {
            success: true,
            routineName,
            stepsExecuted: results.length,
            results
        };
    } catch (error) {
        actionLogger.logError(error, { routineName, parameters });
        return {
            success: false,
            routineName,
            error: error.message
        };
    }
}

async function executeStep(step, parameters = {}) {
    const { action, data } = step;
    
    switch (action) {
        case 'open_app':
            return await executeCommand(`open -a "${data.appName}"`);
        
        case 'open_file':
            return await executeCommand(`open "${data.filePath}"`);
        
        case 'open_url':
            return await executeCommand(`open "${data.url}"`);
        
        case 'terminal_command':
            const command = replaceParameters(data.command, parameters);
            return await executeCommand(command);
        
        case 'wait':
            await new Promise(resolve => setTimeout(resolve, data.duration || 1000));
            return { success: true, action: 'wait', duration: data.duration };
        
        case 'type':
            // Type text using AppleScript
            const typeScript = `
tell application "System Events"
    keystroke "${data.text}"
end tell
`;
            return await executeAppleScript(typeScript);
        
        case 'press_key':
            const keyScript = `
tell application "System Events"
    key code ${data.keyCode}
end tell
`;
            return await executeAppleScript(keyScript);
        
        case 'notification':
            const notifyScript = `
display notification "${data.message}" with title "${data.title || 'Sunday'}"
`;
            return await executeAppleScript(notifyScript);
        
        default:
            return { success: false, action, error: 'Unknown action' };
    }
}

function replaceParameters(command, parameters) {
    let result = command;
    for (const [key, value] of Object.entries(parameters)) {
        result = result.replace(new RegExp(`\\$\\{${key}\\}`, 'g'), value);
        result = result.replace(new RegExp(`\\$${key}`, 'g'), value);
    }
    return result;
}

function executeCommand(command) {
    return new Promise((resolve, reject) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                resolve({ success: false, command, error: error.message, stderr });
            } else {
                resolve({ success: true, command, stdout, stderr });
            }
        });
    });
}

function executeAppleScript(script) {
    return new Promise((resolve, reject) => {
        exec(`osascript << 'EOF'\n${script}\nEOF`, (error, stdout, stderr) => {
            if (error) {
                resolve({ success: false, error: error.message, stderr });
            } else {
                resolve({ success: true, stdout, stderr });
            }
        });
    });
}

async function saveRoutine(name, steps) {
    actionLogger.logAction('routine_save', { name, stepCount: steps.length }, 'pending');
    
    try {
        const sequence = JSON.stringify(steps);
        await memoryDb.addRoutine(name, sequence);
        actionLogger.logAction('routine_save', { name }, 'success');
        return { success: true, name, stepCount: steps.length };
    } catch (error) {
        actionLogger.logError(error, { name });
        return { success: false, error: error.message };
    }
}

async function getRoutines() {
    try {
        const memory = await memoryDb.getMemory();
        return Object.entries(memory.routines).map(([name, sequence]) => {
            try {
                const steps = JSON.parse(sequence);
                return {
                    name,
                    stepCount: steps.length,
                    steps
                };
            } catch {
                return {
                    name,
                    stepCount: 0,
                    steps: []
                };
            }
        });
    } catch (error) {
        actionLogger.logError(error, {});
        return [];
    }
}

async function deleteRoutine(name) {
    actionLogger.logAction('routine_delete', { name }, 'pending');
    
    try {
        const result = await memoryDb.deleteRoutine(name);
        const success = result.changes > 0;
        actionLogger.logAction('routine_delete', { name, deleted: success }, success ? 'success' : 'warning');
        return success
            ? { success: true, name }
            : { success: false, name, error: 'Routine not found' };
    } catch (error) {
        actionLogger.logError(error, { name });
        return { success: false, error: error.message };
    }
}

async function suggestRoutines({ minRepeats = 2, limit = 8, tasks = null } = {}) {
    const memory = tasks ? null : await memoryDb.getMemory();
    const buckets = new Map();
    for (const task of tasks || memory.recentTasks || []) {
        const candidate = buildRoutineCandidate(task.description || '');
        if (!candidate) {
            continue;
        }

        const bucket = buckets.get(candidate.signature) || {
            name: candidate.name,
            description: candidate.description,
            signature: candidate.signature,
            actionType: candidate.actionType,
            confidence: candidate.confidence,
            reason: candidate.reason,
            count: 0,
            examples: [],
            suggestedSteps: candidate.steps
        };
        bucket.count += 1;
        bucket.examples.push(task.description);
        bucket.confidence = Math.min(0.98, Math.max(bucket.confidence, candidate.confidence) + Math.min(bucket.count, 5) * 0.04);
        buckets.set(candidate.signature, bucket);
    }

    return [...buckets.values()]
        .filter(item => item.count >= minRepeats)
        .sort((a, b) => (b.confidence - a.confidence) || (b.count - a.count))
        .slice(0, limit)
        .map(item => item);
}

function normalizeRoutineText(description = '') {
    return String(description || '')
        .toLowerCase()
        .replace(/\b(sunday|sundae|sundy|please|can you|could you|would you|will you|hey|ok|okay)\b/g, ' ')
        .replace(/\bbring up\b/g, 'open')
        .replace(/\bpull up\b/g, 'open')
        .replace(/\bshow my downloads\b/g, 'open downloads')
        .replace(/\bshow downloads\b/g, 'open downloads')
        .replace(/\s+/g, ' ')
        .trim();
}

function buildRoutineCandidate(description = '') {
    const normalized = normalizeRoutineText(description);
    if (!normalized || normalized.length < 4 || NON_ROUTINE_PATTERNS.some(pattern => pattern.test(normalized))) {
        return null;
    }

    const clean = normalized.replace(/[^a-z0-9.\/: -]+/g, ' ').replace(/\s+/g, ' ').trim();
    const openAppMatch = clean.match(/\bopen\s+(chrome|safari|notes|terminal|finder|downloads|desktop|documents|calendar|mail|slack|visual studio code|vs code|vscode)\b/i);
    if (openAppMatch) {
        const target = openAppMatch[1].replace(/^vs code$|^vscode$/i, 'Visual Studio Code');
        const isFolder = /downloads|desktop|documents/i.test(target);
        return {
            signature: `open:${target.toLowerCase()}`,
            name: `open_${target.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
            description: `open ${target}`,
            actionType: isFolder ? 'open_folder' : 'open_app',
            confidence: 0.78,
            reason: `You repeatedly asked Sunday to open ${target}.`,
            steps: [
                isFolder
                    ? { action: 'open_file', data: { filePath: `~/${target[0].toUpperCase()}${target.slice(1)}` } }
                    : { action: 'open_app', data: { appName: target } }
            ]
        };
    }

    if (/\bcoding setup|coding session|dev setup|developer setup\b/i.test(clean)) {
        return {
            signature: 'setup:coding',
            name: 'coding_setup',
            description: 'open coding setup',
            actionType: 'workflow',
            confidence: 0.86,
            reason: 'You repeatedly asked for a coding setup.',
            steps: [
                { action: 'open_app', data: { appName: 'Visual Studio Code' } },
                { action: 'open_app', data: { appName: 'Terminal' } }
            ]
        };
    }

    if (!/\b(open|close|launch|start|show|find|search|read|summarize|fill|click)\b/i.test(clean)) {
        return null;
    }

    const name = clean.split(' ').slice(0, 5).join('_').replace(/[^a-z0-9_]+/g, '_');
    return {
        signature: clean,
        name,
        description: clean,
        actionType: 'notification',
        confidence: 0.58,
        reason: 'This command repeated enough times to be offered as a routine.',
        steps: [
            {
                action: 'notification',
                data: {
                    title: 'Sunday Routine',
                    message: `Starting ${clean}`
                }
            }
        ]
    };
}

// Pre-defined common routines
const PREDEFINED_ROUTINES = {
    'morning_setup': [
        { action: 'open_app', data: { appName: 'Mail' } },
        { action: 'open_app', data: { appName: 'Calendar' } },
        { action: 'open_app', data: { appName: 'Slack' } },
        { action: 'wait', data: { duration: 2000 } },
        { action: 'notification', data: { title: 'Sunday', message: 'Morning setup complete!' } }
    ],
    'coding_session': [
        { action: 'open_app', data: { appName: 'Visual Studio Code' } },
        { action: 'open_app', data: { appName: 'Terminal' } },
        { action: 'open_app', data: { appName: 'Safari' } },
        { action: 'open_url', data: { url: 'https://github.com' } }
    ],
    'focus_mode': [
        { action: 'notification', data: { title: 'Focus Mode', message: 'Enabling focus mode...' } },
        { action: 'open_app', data: { appName: 'Visual Studio Code' } }
    ]
};

async function initializePredefinedRoutines() {
    for (const [name, steps] of Object.entries(PREDEFINED_ROUTINES)) {
        await saveRoutine(name, steps);
    }
}

module.exports = {
    executeRoutine,
    executeStep,
    saveRoutine,
    getRoutines,
    deleteRoutine,
    suggestRoutines,
    initializePredefinedRoutines,
    buildRoutineCandidate,
    PREDEFINED_ROUTINES
};
