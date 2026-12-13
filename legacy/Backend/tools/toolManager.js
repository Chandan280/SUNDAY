// ToolManager - Central execution layer for all tools
const toolRegistry = require('./toolRegistry');
const permissionSystem = require('../core/permissionSystem');
const actionLogger = require('../logs/actionLogger');
const fileTool = require('./fileTool');
const macTool = require('./macTool');
const terminalTool = require('./terminalTool');
const searchTool = require('./searchTool');
const browserTool = require('./browserTool');

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_BACKOFF_MS = 250;
const MAX_RETRY_ATTEMPTS = 5;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function withTimeout(promiseFactory, timeoutMs) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject({
                    success: false,
                    error: `Timed out after ${timeoutMs} ms`,
                    error_code: 'TOOL_TIMEOUT',
                    recoverable: true
                });
            }
        }, timeoutMs);

        Promise.resolve()
            .then(promiseFactory)
            .then(result => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    resolve(result);
                }
            })
            .catch(error => {
                if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    reject(error);
                }
            });
    });
}

function toPlainError(error) {
    if (!error) {
        return {
            success: false,
            error: 'Unknown execution error',
            error_code: 'EXECUTION_ERROR',
            recoverable: false
        };
    }

    if (typeof error === 'string') {
        return {
            success: false,
            error,
            error_code: 'EXECUTION_ERROR',
            recoverable: false
        };
    }

    return {
        success: false,
        error: error.error || error.message || 'Unknown execution error',
        error_code: error.error_code || error.code || 'EXECUTION_ERROR',
        recoverable: Boolean(error.recoverable)
    };
}

function normalizeRetryPolicy(retryPolicy = {}) {
    const maxAttempts = Number(
        retryPolicy.max_attempts ??
        retryPolicy.maxAttempts ??
        retryPolicy.maxRetries ??
        1
    );
    const backoffMs = Number(
        retryPolicy.backoff_ms ??
        retryPolicy.backoffMs ??
        retryPolicy.retryDelay ??
        DEFAULT_BACKOFF_MS
    );

    return {
        max_attempts: Math.min(Math.max(1, maxAttempts || 1), MAX_RETRY_ATTEMPTS),
        backoff_ms: Math.max(0, backoffMs || DEFAULT_BACKOFF_MS),
        retry_on_timeout: retryPolicy.retry_on_timeout !== false,
        retry_on_recoverable: retryPolicy.retry_on_recoverable !== false
    };
}

function normalizeExecutionRequest(requestOrToolName, action, args = {}, options = {}) {
    if (typeof requestOrToolName === 'object' && requestOrToolName !== null && !Array.isArray(requestOrToolName)) {
        const request = requestOrToolName;
        return {
            tool: request.tool ?? request.toolName,
            action: request.action,
            args: request.args ?? request.params ?? {},
            timeout_ms: Math.max(250, Number(request.timeout_ms ?? request.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
            safety_level: request.safety_level ?? request.safetyLevel ?? 'standard',
            retry_policy: normalizeRetryPolicy(request.retry_policy ?? request.retryPolicy ?? {}),
            task_id: request.task_id ?? request.taskId ?? null,
            event_sink: request.event_sink ?? request.eventSink ?? null,
            user_approved: Boolean(request.user_approved ?? request.userApproved),
            metadata: request.metadata ?? {}
        };
    }

    return {
        tool: requestOrToolName,
        action,
        args,
        timeout_ms: Math.max(250, Number(options.timeout_ms ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
        safety_level: options.safety_level ?? options.safetyLevel ?? 'standard',
        retry_policy: normalizeRetryPolicy(options.retry_policy ?? options.retryPolicy ?? options ?? {}),
        task_id: options.task_id ?? options.taskId ?? null,
        event_sink: options.event_sink ?? options.eventSink ?? null,
        user_approved: Boolean(options.user_approved ?? options.userApproved),
        metadata: options.metadata ?? {}
    };
}

function getArgsList(args) {
    if (Array.isArray(args)) {
        return args;
    }

    if (!args || typeof args !== 'object') {
        return [];
    }

    return Object.values(args);
}

function inferErrorCode(rawResult, fallbackCode = 'EXECUTION_ERROR') {
    if (rawResult?.error_code) {
        return rawResult.error_code;
    }

    if (rawResult?.requiresConfirmation) {
        return 'CONFIRMATION_REQUIRED';
    }

    const message = String(rawResult?.error || rawResult?.message || '').toLowerCase();
    if (message.includes('not found')) {
        return 'NOT_FOUND';
    }
    if (message.includes('timed out')) {
        return 'TOOL_TIMEOUT';
    }
    if (message.includes('permission') || message.includes('not allowed')) {
        return 'PERMISSION_DENIED';
    }

    return fallbackCode;
}

function inferRecoverable(rawResult, errorCode) {
    if (typeof rawResult?.recoverable === 'boolean') {
        return rawResult.recoverable;
    }

    if (errorCode === 'TOOL_TIMEOUT') {
        return true;
    }

    if (rawResult?.requiresConfirmation) {
        return false;
    }

    const message = String(rawResult?.error || rawResult?.message || '').toLowerCase();
    return message.includes('temporar') || message.includes('busy') || message.includes('try again');
}

function stripResultEnvelope(rawResult = {}) {
    if (!rawResult || typeof rawResult !== 'object') {
        return null;
    }

    const data = { ...rawResult };
    delete data.success;
    delete data.message;
    delete data.error;
    delete data.error_code;
    delete data.recoverable;

    return Object.keys(data).length > 0 ? data : null;
}

class ToolManager {
    constructor() {
        this.tools = {
            file: fileTool,
            mac: macTool,
            terminal: terminalTool,
            search: searchTool,
            browser: browserTool
        };
    }

    resolveToolModule(toolName, toolDef) {
        return this.tools[toolName] || this.tools[toolDef?.category] || null;
    }

    emitEvent(request, event, content, details = {}) {
        if (typeof request.event_sink !== 'function') {
            return;
        }

        request.event_sink(event, content, {
            tool: request.tool,
            action: request.action,
            safety_level: request.safety_level,
            timeout_ms: request.timeout_ms,
            ...details
        });
    }

    createFailureResult(request, startedAt, overrides = {}) {
        const latencyMs = Date.now() - startedAt;
        return {
            success: false,
            tool: request.tool,
            action: request.action,
            task_id: request.task_id,
            message: overrides.message || 'Tool execution failed.',
            data: overrides.data || null,
            error_code: overrides.error_code || 'EXECUTION_ERROR',
            latency_ms: latencyMs,
            recoverable: Boolean(overrides.recoverable),
            requiresConfirmation: Boolean(overrides.requiresConfirmation)
        };
    }

    normalizeResult(rawResult, request, startedAt) {
        const latencyMs = Date.now() - startedAt;
        const success = rawResult?.success !== false;

        if (success) {
            return {
                success: true,
                tool: request.tool,
                action: request.action,
                task_id: request.task_id,
                message: rawResult?.message || `${request.tool}.${request.action} completed successfully.`,
                data: stripResultEnvelope(rawResult),
                error_code: null,
                latency_ms: latencyMs,
                recoverable: false
            };
        }

        const errorCode = inferErrorCode(rawResult);
        return {
            success: false,
            tool: request.tool,
            action: request.action,
            task_id: request.task_id,
            message: rawResult?.error || rawResult?.message || `${request.tool}.${request.action} failed.`,
            data: stripResultEnvelope(rawResult),
            error_code: errorCode,
            latency_ms: latencyMs,
            recoverable: inferRecoverable(rawResult, errorCode),
            requiresConfirmation: Boolean(rawResult?.requiresConfirmation)
        };
    }

    async runAttempt(request, toolAction) {
        return await withTimeout(
            () => Promise.resolve(toolAction(...getArgsList(request.args))),
            request.timeout_ms
        );
    }

    async execute(requestOrToolName, action, args = {}, options = {}) {
        const request = normalizeExecutionRequest(requestOrToolName, action, args, options);
        const startedAt = Date.now();

        actionLogger.logAction('tool_execute_accepted', {
            tool: request.tool,
            action: request.action,
            taskId: request.task_id,
            safetyLevel: request.safety_level
        }, 'accepted');

        const toolDef = toolRegistry.getTool(request.tool);
        if (!toolDef) {
            const result = this.createFailureResult(request, startedAt, {
                message: `Tool ${request.tool} not found.`,
                error_code: 'TOOL_NOT_FOUND'
            });
            this.emitEvent(request, 'tool_result', result.message, result);
            return result;
        }

        const permissionCheck = permissionSystem.checkToolPermission(request.tool);
        if (!permissionCheck.allowed) {
            const result = this.createFailureResult(request, startedAt, {
                message: permissionCheck.reason || 'Tool execution blocked.',
                error_code: permissionCheck.requiresConfirmation ? 'CONFIRMATION_REQUIRED' : 'PERMISSION_DENIED',
                requiresConfirmation: permissionCheck.requiresConfirmation,
                recoverable: false
            });
            actionLogger.logAction('tool_execute_blocked', {
                tool: request.tool,
                action: request.action,
                taskId: request.task_id
            }, 'blocked');
            this.emitEvent(request, 'tool_result', result.message, result);
            return result;
        }

        const tool = this.resolveToolModule(request.tool, toolDef);
        if (!tool || typeof tool[request.action] !== 'function') {
            const result = this.createFailureResult(request, startedAt, {
                message: `Action ${request.action} not found for tool ${request.tool}.`,
                error_code: 'ACTION_NOT_FOUND'
            });
            this.emitEvent(request, 'tool_result', result.message, result);
            return result;
        }

        const maxAttempts = request.retry_policy.max_attempts;

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            this.emitEvent(
                request,
                'tool_start',
                `Running ${request.tool}.${request.action}.`,
                {
                    attempt,
                    max_attempts: maxAttempts,
                    verified_start: true,
                    latency_class: 'background'
                }
            );

            actionLogger.logAction('tool_execute_start', {
                tool: request.tool,
                action: request.action,
                attempt,
                taskId: request.task_id
            }, 'pending');

            let rawResult;
            try {
                rawResult = await this.runAttempt(request, tool[request.action].bind(tool));
            } catch (error) {
                rawResult = toPlainError(error);
                if (
                    rawResult.error_code === 'TOOL_TIMEOUT' &&
                    request.tool === 'mac' &&
                    request.action === 'quitApp' &&
                    typeof macTool.isAppRunning === 'function'
                ) {
                    try {
                        const stillRunning = await macTool.isAppRunning(request.args?.appName);
                        if (!stillRunning) {
                            rawResult = {
                                success: true,
                                message: `${request.args?.appName || 'The app'} closed successfully.`,
                                appName: request.args?.appName || null,
                                verification: 'post-timeout-app-state'
                            };
                        }
                    } catch (verificationError) {}
                }
            }

            const result = this.normalizeResult(rawResult, request, startedAt);
            const shouldRetry = (
                !result.success &&
                attempt < maxAttempts &&
                (
                    (result.error_code === 'TOOL_TIMEOUT' && request.retry_policy.retry_on_timeout) ||
                    (result.recoverable && request.retry_policy.retry_on_recoverable)
                )
            );

            if (!shouldRetry) {
                actionLogger.logAction('tool_execute_complete', {
                    tool: request.tool,
                    action: request.action,
                    attempt,
                    success: result.success,
                    taskId: request.task_id,
                    latencyMs: result.latency_ms
                }, result.success ? 'success' : 'failed');
                this.emitEvent(request, 'tool_result', result.message, {
                    ...result,
                    attempt,
                    max_attempts: maxAttempts,
                    latency_class: 'background'
                });
                return result;
            }

            actionLogger.logAction('tool_execute_retry', {
                tool: request.tool,
                action: request.action,
                attempt,
                taskId: request.task_id,
                errorCode: result.error_code
            }, 'pending');

            this.emitEvent(
                request,
                'task_progress',
                `Retrying ${request.tool}.${request.action} after a recoverable failure.`,
                {
                    ...result,
                    attempt,
                    next_attempt: attempt + 1,
                    max_attempts: maxAttempts,
                    verified_start: true,
                    latency_class: 'background'
                }
            );

            await sleep(request.retry_policy.backoff_ms * attempt);
        }

        const result = this.createFailureResult(request, startedAt, {
            message: `Tool ${request.tool}.${request.action} failed after ${maxAttempts} attempts.`,
            error_code: 'RETRY_LIMIT_REACHED'
        });
        this.emitEvent(request, 'tool_result', result.message, result);
        return result;
    }

    async executeWithRetry(toolName, action, args = {}, options = {}) {
        const retryPolicy = normalizeRetryPolicy({
            max_attempts: options.maxRetries ?? 3,
            backoff_ms: options.retryDelay ?? DEFAULT_BACKOFF_MS
        });

        return await this.execute({
            tool: toolName,
            action,
            args,
            ...options,
            retry_policy: retryPolicy
        });
    }

    async executeBatch(toolActions = []) {
        const results = [];

        for (const toolAction of toolActions) {
            const result = await this.execute(toolAction);
            results.push({
                tool: toolAction.tool ?? toolAction.toolName,
                action: toolAction.action,
                result
            });
        }

        return results;
    }

    async executeParallel(toolActions = []) {
        const results = await Promise.all(toolActions.map(toolAction => this.execute(toolAction)));

        return toolActions.map((toolAction, index) => ({
            tool: toolAction.tool ?? toolAction.toolName,
            action: toolAction.action,
            result: results[index]
        }));
    }

    getToolStatus() {
        return {
            availableTools: Object.keys(toolRegistry.getAllTools()),
            categories: Object.keys(this.tools),
            registry: toolRegistry.getAllTools()
        };
    }
}

// Singleton instance
const toolManager = new ToolManager();

module.exports = toolManager;
