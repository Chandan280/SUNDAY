const toolRegistry = require('../tools/toolRegistry');
const actionLogger = require('../logs/actionLogger');

function checkToolPermission(toolName) {
    const tool = toolRegistry.getTool(toolName);
    if (!tool) {
        return { 
            allowed: false, 
            requiresConfirmation: false,
            reason: 'Tool not found'
        };
    }

    // Simplified permission model: block dangerous operations, allow everything else
    if (tool.permissionLevel === 'dangerous') {
        actionLogger.logAction('permission_blocked', { toolName, reason: 'Dangerous operation' }, 'blocked');
        return {
            allowed: false,
            requiresConfirmation: false,
            reason: 'Dangerous operation not allowed'
        };
    }

    // Allow safe and ask-first operations without confirmation
    actionLogger.logAction('permission_allowed', { toolName, permissionLevel: tool.permissionLevel }, 'success');
    return {
        allowed: true,
        requiresConfirmation: false
    };
}

// Dangerous operation detection
function isDangerousOperation(command) {
    const dangerousPatterns = [
        /rm\s+-rf/,           // Recursive delete
        /rm\s+.*\//,          // Delete with path
        /dd\s+/,              // Disk destroy
        /mkfs/,               // Format filesystem
        /format\s/,           // Format
        /del\s+.*\\/,         // Windows delete with path
        /shutdown/,          // Shutdown
        /reboot/,             // Reboot
        /passwd/,             // Password change
        /su\s+/,              // Switch user
        /sudo\s+rm/,         // Sudo delete
        /:>.*\//,             // Overwrite file
        /curl.*\|.*sh/,       // Curl pipe to shell
        /wget.*\|.*sh/,       // Wget pipe to shell
        /eval\s*\(/,          // Eval
        /exec\s*\(/,          // Exec
    ];

    return dangerousPatterns.some(pattern => pattern.test(command));
}

// File operation safety check
function isSafeFileOperation(filePath) {
    // Protect system directories
    const protectedPaths = [
        '/System/',
        '/Library/',
        '/usr/',
        '/bin/',
        '/sbin/',
        '/etc/',
        '/var/',
        '/private/'
    ];

    const normalizedPath = filePath.replace(/\/+$/, '');
    return !protectedPaths.some(protected => normalizedPath.startsWith(protected));
}

// Package installation safety check
function isSafePackageInstall(packageManager, packageName) {
    // Block obviously dangerous packages
    const dangerousPackages = [
        'malware',
        'virus',
        'trojan',
        'backdoor',
        'rootkit'
    ];

    const lowerPackage = packageName.toLowerCase();
    return !dangerousPackages.some(dangerous => lowerPackage.includes(dangerous));
}

// Confirmation request system
let pendingConfirmations = [];

function createConfirmationRequest(toolName, details) {
    const confirmation = {
        id: Date.now().toString(),
        toolName,
        details,
        status: 'pending',
        createdAt: new Date().toISOString()
    };
    pendingConfirmations.push(confirmation);
    actionLogger.logAction('confirmation_created', { toolName, confirmationId: confirmation.id }, 'success');
    return confirmation;
}

function approveConfirmation(toolName) {
    const index = pendingConfirmations.findIndex(c => c.toolName === toolName && c.status === 'pending');
    if (index !== -1) {
        pendingConfirmations[index].status = 'approved';
        pendingConfirmations[index].approvedAt = new Date().toISOString();
        actionLogger.logAction('confirmation_approved', { toolName, confirmationId: pendingConfirmations[index].id }, 'success');
        return { success: true, confirmation: pendingConfirmations[index] };
    }
    return { success: false, error: 'Confirmation not found' };
}

function denyConfirmation(toolName) {
    const index = pendingConfirmations.findIndex(c => c.toolName === toolName && c.status === 'pending');
    if (index !== -1) {
        pendingConfirmations[index].status = 'denied';
        pendingConfirmations[index].deniedAt = new Date().toISOString();
        actionLogger.logAction('confirmation_denied', { toolName, confirmationId: pendingConfirmations[index].id }, 'success');
        return { success: true, confirmation: pendingConfirmations[index] };
    }
    return { success: false, error: 'Confirmation not found' };
}

function getPendingConfirmations() {
    return pendingConfirmations.filter(c => c.status === 'pending');
}

module.exports = {
    checkToolPermission,
    isDangerousOperation,
    isSafeFileOperation,
    isSafePackageInstall,
    createConfirmationRequest,
    approveConfirmation,
    denyConfirmation,
    getPendingConfirmations
};
