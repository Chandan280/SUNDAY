// Terminal Tool - Command execution with safety
const { exec, spawn } = require('child_process');
const actionLogger = require('../logs/actionLogger');
const permissionSystem = require('../core/permissionSystem');

async function executeCommand(command, confirm = false) {
    actionLogger.logAction('terminal_execute', { command, confirm }, 'pending');
    
    // Check if command is dangerous
    if (permissionSystem.isDangerousOperation(command)) {
        if (!confirm) {
            actionLogger.logAction('terminal_execute', { command }, 'blocked');
            return {
                success: false,
                requiresConfirmation: true,
                error: 'Dangerous operation requires confirmation'
            };
        }
    }
    
    return new Promise((resolve) => {
        exec(command, (error, stdout, stderr) => {
            if (error) {
                actionLogger.logError(error, { command });
                resolve({
                    success: false,
                    error: error.message,
                    stderr
                });
            } else {
                actionLogger.logAction('terminal_execute', { command }, 'success');
                resolve({
                    success: true,
                    stdout: stdout.trim(),
                    stderr: stderr.trim()
                });
            }
        });
    });
}

async function executeCommandStream(command, onData, confirm = false) {
    actionLogger.logAction('terminal_execute_stream', { command, confirm }, 'pending');
    
    // Check if command is dangerous
    if (permissionSystem.isDangerousOperation(command)) {
        if (!confirm) {
            actionLogger.logAction('terminal_execute_stream', { command }, 'blocked');
            return {
                success: false,
                requiresConfirmation: true,
                error: 'Dangerous operation requires confirmation'
            };
        }
    }
    
    const process = spawn(command, { shell: true });
    let stdout = '';
    let stderr = '';
    
    process.stdout.on('data', (data) => {
        stdout += data.toString();
        if (onData) onData(data.toString(), 'stdout');
    });
    
    process.stderr.on('data', (data) => {
        stderr += data.toString();
        if (onData) onData(data.toString(), 'stderr');
    });
    
    return new Promise((resolve) => {
        process.on('close', (code) => {
            if (code === 0) {
                actionLogger.logAction('terminal_execute_stream', { command }, 'success');
                resolve({
                    success: true,
                    stdout: stdout.trim(),
                    stderr: stderr.trim(),
                    exitCode: code
                });
            } else {
                actionLogger.logError(new Error(`Command exited with code ${code}`), { command });
                resolve({
                    success: false,
                    error: `Command exited with code ${code}`,
                    stdout: stdout.trim(),
                    stderr: stderr.trim(),
                    exitCode: code
                });
            }
        });
    });
}

async function startDevServer(command, workingDir) {
    actionLogger.logAction('dev_server_start', { command, workingDir }, 'pending');
    
    const process = spawn(command, { 
        shell: true, 
        cwd: workingDir,
        detached: true
    });
    
    process.unref();
    
    actionLogger.logAction('dev_server_start', { command, pid: process.pid }, 'success');
    return {
        success: true,
        pid: process.pid,
        command,
        workingDir
    };
}

async function stopDevServer(pid) {
    actionLogger.logAction('dev_server_stop', { pid }, 'pending');
    
    try {
        process.kill(pid, 'SIGTERM');
        actionLogger.logAction('dev_server_stop', { pid }, 'success');
        return { success: true, pid };
    } catch (error) {
        actionLogger.logError(error, { pid });
        return { success: false, error: error.message };
    }
}

module.exports = {
    executeCommand,
    executeCommandStream,
    startDevServer,
    stopDevServer
};
