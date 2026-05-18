// Milo Agent - Multi-step task execution engine
const planner = require('../core/planner');
const actionPlanner = require('../core/actionPlanner');
const toolManager = require('../tools/toolManager');
const actionLogger = require('../logs/actionLogger');
const contextManager = require('../core/contextManager');
const router = require('../core/router');
const memoryDb = require('../memory/db');
const atlasWorkflow = require('../workflows/atlas');
const prismWorkflow = require('../workflows/prism');

function getDelegatedAgents() {
    return {
        nova: require('./nova'),
        dex: require('./dex'),
        rex: require('./rex'),
        nora: require('./nora'),
        ivy: require('./ivy')
    };
}

class MiloAgent {
    constructor() {
        this.name = 'Milo';
        this.activeTasks = new Map();
        this.taskHistory = [];
        this.pendingCompoundContinuation = null;
    }

    async process(input, context = {}) {
        actionLogger.logAction('milo_process', { inputLength: input.length }, 'pending');
        
        try {
            const runtime = context.runtime || {};
            const fastPreview = this.buildFastPreview(input);

            if (typeof runtime.emitEvent === 'function') {
                runtime.emitEvent('task_progress', fastPreview, {
                    agent: this.name.toLowerCase(),
                    verified_start: true,
                    latency_class: 'fast'
                });
            }

            if (this.hasPendingContinuation() && this.isConfirmationReply(input)) {
                return await this.resumePendingCompoundAutomation(input, context, runtime);
            }

            if (atlasWorkflow.isWebsiteRequest(input)) {
                const atlasResult = await atlasWorkflow.run(input, context, runtime);
                actionLogger.logAction('milo_process', {
                    workflow: 'atlas',
                    projectPath: atlasResult.project?.path || null
                }, 'success');

                return atlasResult;
            }

            if (prismWorkflow.isPresentationRequest(input)) {
                const prismResult = await prismWorkflow.run(input, context, runtime);
                actionLogger.logAction('milo_process', {
                    workflow: 'prism',
                    projectPath: prismResult.project?.path || null
                }, prismResult.success ? 'success' : 'failed');

                return prismResult;
            }

            if (router.isCompoundAutomationRequest(input)) {
                const compoundResult = await this.processCompoundAutomation(input, context, runtime);
                actionLogger.logAction('milo_process', {
                    workflow: 'compound_automation',
                    stepsCompleted: compoundResult.results?.length || 0
                }, compoundResult.success ? 'success' : 'failed');
                return compoundResult;
            }

            // Break down the task
            const breakdown = await planner.breakDownTask(input, context);
            
            if (!breakdown.success) {
                throw new Error(breakdown.error || 'Failed to break down task');
            }
            
            const taskId = this.generateTaskId();
            const task = {
                id: taskId,
                description: input,
                plan: breakdown.plan,
                steps: breakdown.steps,
                status: 'in_progress',
                createdAt: new Date().toISOString(),
                results: []
            };
            
            this.activeTasks.set(taskId, task);
            await memoryDb.upsertTaskRun({
                taskId,
                agent: this.name,
                description: input,
                status: 'in_progress',
                plan: breakdown.plan,
                steps: breakdown.steps,
                results: [],
                metadata: {
                    source: 'milo',
                    createdFrom: 'agent_process'
                }
            });
            
            // Execute steps
            const executionResults = await this.executeSteps(task, runtime);
            
            task.status = 'completed';
            task.completedAt = new Date().toISOString();
            task.results = executionResults;
            await memoryDb.updateTaskRun(taskId, {
                status: 'completed',
                results: executionResults,
                steps: task.steps,
                completedAt: task.completedAt,
                metadata: {
                    source: 'milo',
                    successRate: this.generateSummary(task).successRate
                }
            });
            await memoryDb.addTaskSnapshot(taskId, input, 'completed', { category: 'task' });
            
            this.taskHistory.push(task);
            this.activeTasks.delete(taskId);
            
            actionLogger.logAction('milo_process', { taskId, stepsCompleted: executionResults.length }, 'success');
            
            return {
                success: true,
                agent: this.name,
                taskId,
                task: input,
                plan: breakdown.plan,
                results: executionResults,
                summary: this.generateSummary(task),
                response: `Milo finished the task in ${task.steps.length} step${task.steps.length === 1 ? '' : 's'}.`,
                finalResponse: `Milo finished the task in ${task.steps.length} step${task.steps.length === 1 ? '' : 's'}.`,
                fastPreview,
                verifiedStart: true
            };
            
        } catch (error) {
            if (context.runtime?.taskId) {
                memoryDb.addTaskSnapshot(context.runtime.taskId, input, 'failed', { category: 'task' }).catch(() => {});
            }
            actionLogger.logError(error, { input });
            return {
                success: false,
                agent: this.name,
                error: error.message
            };
        }
    }

    async processCompoundAutomation(input, context = {}, runtime = {}) {
        const taskId = this.generateTaskId();
        const planned = await actionPlanner.planCompoundTask(input, context);
        const plannedSteps = Array.isArray(planned.steps) && planned.steps.length > 0
            ? planned.steps
            : router.splitCompoundClauses(input).map((clause, index) => ({
                id: `step_${index + 1}`,
                instruction: clause,
                agent: null,
                latencyBudget: 'standard'
            }));
        const agents = getDelegatedAgents();
        const results = [];
        const pendingConfirmations = [];

        for (let index = 0; index < plannedSteps.length; index += 1) {
            const plannedStep = plannedSteps[index];
            const clause = plannedStep.instruction;
            const route = await router.routeRequest(clause, {
                ...context,
                responseMode: plannedStep.latencyBudget
            });
            const targetAgentName = plannedStep.agent || (route.agent === 'milo' ? 'nova' : route.agent);
            const targetAgent = agents[targetAgentName];

            if (!targetAgent || typeof targetAgent.process !== 'function') {
                results.push({
                    stepId: index + 1,
                    clause,
                    success: false,
                    agent: targetAgentName,
                    error: `No executable agent available for ${targetAgentName}`
                });
                continue;
            }

            if (typeof runtime.emitEvent === 'function') {
                runtime.emitEvent('task_progress', `Milo is handling step ${index + 1}: ${clause}`, {
                    step_id: index + 1,
                    status: 'in_progress',
                    agent: targetAgentName
                });
            }

            const clauseResult = await targetAgent.process(clause, {
                ...context,
                route,
                currentAgent: targetAgentName,
                preferredModel: route.preferredModel,
                modelRole: route.modelRole,
                responseMode: route.responseMode,
                runtime
            });

            results.push({
                stepId: index + 1,
                clause,
                agent: targetAgentName,
                success: clauseResult.success !== false,
                result: clauseResult
            });

            const pendingConfirmation = this.extractPendingConfirmation(targetAgentName, clauseResult);
            if (pendingConfirmation) {
                pendingConfirmations.push({
                    stepId: index + 1,
                    clause,
                    route,
                    ...pendingConfirmation
                });
            }

            if (typeof runtime.emitEvent === 'function') {
                runtime.emitEvent(
                    'task_progress',
                    clauseResult.success !== false
                        ? `Milo completed step ${index + 1}: ${clause}`
                        : `Milo could not complete step ${index + 1}: ${clause}`,
                    {
                        step_id: index + 1,
                        status: clauseResult.success !== false ? 'completed' : 'failed',
                        agent: targetAgentName
                    }
                );
            }
        }

        const failedSteps = results.filter((entry) => !entry.success);
        const completedSteps = results.filter((entry) => entry.success);
        let response = completedSteps.length > 0
            ? `Milo completed ${completedSteps.length} task${completedSteps.length === 1 ? '' : 's'}`
            : 'Milo could not complete the requested tasks.';

        if (failedSteps.length > 0) {
            response += ` and ${failedSteps.length} ${failedSteps.length === 1 ? 'task failed' : 'tasks failed'}.`;
        } else {
            response += '.';
        }

        if (pendingConfirmations.length > 0) {
            this.pendingCompoundContinuation = {
                taskId,
                originalInput: input,
                pendingConfirmations,
                context: {
                    ...context,
                    currentAgent: 'milo'
                },
                createdAt: new Date().toISOString()
            };
            response += ` ${this.buildPendingConfirmationSummary(pendingConfirmations)}`;
        }

        return {
            success: failedSteps.length === 0,
            agent: this.name,
            taskId,
            workflow: 'compound_automation',
            plan: planned,
            steps: plannedSteps.map((step) => step.instruction),
            results,
            requiresConfirmation: pendingConfirmations.length > 0,
            pendingConfirmations,
            pendingEmailConfirmation: pendingConfirmations.find((item) => item.kind === 'email_send') || null,
            response,
            finalResponse: response,
            fastPreview: this.buildFastPreview(input),
            verifiedStart: true
        };
    }

    extractPendingConfirmation(targetAgentName, clauseResult = {}) {
        const actionType = clauseResult.action?.type;
        const result = clauseResult.result || {};

        if (targetAgentName === 'ivy' && clauseResult.success) {
            if (actionType === 'draftEmail') {
                return {
                    agent: 'ivy',
                    kind: 'email_send',
                    recipient: clauseResult.action?.recipient || result.recipient || 'the recipient',
                    prompt: 'Say yes send it to send or no dont to cancel.'
                };
            }

            if ((actionType === 'sendWhatsApp' || actionType === 'sendIMessage') && result.requiresConfirmation) {
                return {
                    agent: 'ivy',
                    kind: 'communication_send',
                    channel: actionType === 'sendWhatsApp' ? 'WhatsApp' : 'iMessage',
                    recipient: result.contact?.displayName || clauseResult.action?.recipient || 'the recipient',
                    prompt: 'Say yes send it to confirm or no dont to cancel.'
                };
            }
        }

        if (targetAgentName === 'rex' && actionType === 'requestDeleteApp' && result.requiresConfirmation) {
            return {
                agent: 'rex',
                kind: 'delete_app',
                appName: result.appName || clauseResult.action?.appName || 'that app',
                prompt: 'Reply yes to confirm or no to cancel.'
            };
        }

        return null;
    }

    buildPendingConfirmationSummary(pendingConfirmations = []) {
        if (pendingConfirmations.length === 0) {
            return '';
        }

        const fragments = pendingConfirmations.map((item) => {
            if (item.kind === 'email_send') {
                return `The email draft for ${item.recipient} is ready. ${item.prompt}`;
            }

            if (item.kind === 'communication_send') {
                return `The ${item.channel} message to ${item.recipient} is waiting for approval. ${item.prompt}`;
            }

            if (item.kind === 'delete_app') {
                return `Deleting ${item.appName} is waiting for approval. ${item.prompt}`;
            }

            return item.prompt || 'A pending action needs your confirmation.';
        });

        if (fragments.length === 1) {
            return fragments[0];
        }

        return `${fragments.join(' ')} If you confirm them now, Sunday will handle them one at a time.`;
    }

    hasPendingContinuation() {
        return Boolean(
            this.pendingCompoundContinuation &&
            Array.isArray(this.pendingCompoundContinuation.pendingConfirmations) &&
            this.pendingCompoundContinuation.pendingConfirmations.length > 0
        );
    }

    isConfirmationReply(input = '') {
        return /^(yes|yeah|yep|confirm|approved?|go ahead|do it|send it|yes send it|okay|ok|sure|no|nope|cancel|stop|don't|do not|no dont|no don't)\b/i.test(
            String(input).trim()
        );
    }

    async resumePendingCompoundAutomation(input, context = {}, runtime = {}) {
        const continuation = this.pendingCompoundContinuation;
        if (!continuation || continuation.pendingConfirmations.length === 0) {
            return {
                success: false,
                agent: this.name,
                error: 'No pending compound automation to resume.'
            };
        }

        const current = continuation.pendingConfirmations[0];
        const targetAgent = getDelegatedAgents()[current.agent];
        if (!targetAgent || typeof targetAgent.process !== 'function') {
            this.pendingCompoundContinuation = null;
            return {
                success: false,
                agent: this.name,
                error: `Pending confirmation agent ${current.agent} is unavailable.`
            };
        }

        const result = await targetAgent.process(input, {
            ...continuation.context,
            ...context,
            currentAgent: current.agent,
            route: current.route,
            preferredModel: current.route?.preferredModel || context.preferredModel,
            modelRole: current.route?.modelRole || context.modelRole,
            responseMode: current.route?.responseMode || context.responseMode,
            runtime
        });

        continuation.pendingConfirmations.shift();
        const nextPending = continuation.pendingConfirmations[0] || null;
        if (!nextPending) {
            this.pendingCompoundContinuation = null;
        }

        const responseParts = [result.response || 'Handled the pending approval.'];
        if (nextPending) {
            responseParts.push(this.buildPendingConfirmationSummary([nextPending]));
        } else {
            responseParts.push('The queued compound automation is fully resumed now.');
        }

        return {
            success: result.success !== false,
            agent: this.name,
            workflow: 'compound_automation_resume',
            resumedTaskId: continuation.taskId,
            result,
            requiresConfirmation: Boolean(nextPending),
            pendingConfirmations: continuation.pendingConfirmations.slice(),
            response: responseParts.join(' ').trim(),
            finalResponse: responseParts.join(' ').trim(),
            fastPreview: this.buildFastPreview(continuation.originalInput || input),
            verifiedStart: true
        };
    }

    buildFastPreview(input = '') {
        const normalized = String(input || '').trim();
        if (!normalized) {
            return 'Milo is mapping out the steps now.';
        }

        return `Milo is mapping out the steps for ${normalized.length > 80 ? `${normalized.slice(0, 77)}...` : normalized}.`;
    }

    async executeSteps(task, runtime = {}) {
        const results = [];
        
        for (const step of task.steps) {
            planner.updateStepStatus(step.id, 'in_progress');
            if (typeof runtime.emitEvent === 'function') {
                runtime.emitEvent('task_progress', `Step ${step.id}: ${step.description}`, {
                    step_id: step.id,
                    step_type: step.type,
                    status: 'in_progress'
                });
            }
            
            try {
                const result = await this.executeStep(step, task, runtime);
                results.push({
                    stepId: step.id,
                    description: step.description,
                    success: result.success,
                    result: result
                });
                
                planner.updateStepStatus(step.id, 'completed', result);
                await memoryDb.updateTaskRun(task.id, {
                    status: 'in_progress',
                    steps: task.steps,
                    results
                });
                if (typeof runtime.emitEvent === 'function') {
                    runtime.emitEvent('task_progress', `Completed step ${step.id}: ${step.description}`, {
                        step_id: step.id,
                        step_type: step.type,
                        status: 'completed',
                        result
                    });
                }
                
            } catch (error) {
                results.push({
                    stepId: step.id,
                    description: step.description,
                    success: false,
                    error: error.message
                });
                
                planner.updateStepStatus(step.id, 'failed', error.message);
                await memoryDb.updateTaskRun(task.id, {
                    status: 'in_progress',
                    steps: task.steps,
                    results
                });
                if (typeof runtime.emitEvent === 'function') {
                    runtime.emitEvent('task_progress', `Step ${step.id} failed: ${step.description}`, {
                        step_id: step.id,
                        step_type: step.type,
                        status: 'failed',
                        error: error.message
                    });
                }
            }
        }
        
        return results;
    }

    async executeStep(step, task, runtime = {}) {
        actionLogger.logAction('milo_execute_step', { stepId: step.id, type: step.type }, 'pending');
        
        switch (step.type) {
            case 'file':
                return await this.executeFileStep(step, runtime);
            case 'terminal':
                return await this.executeTerminalStep(step, runtime);
            case 'mac':
                return await this.executeMacStep(step, runtime);
            case 'search':
                return await this.executeSearchStep(step, runtime);
            case 'ai':
                return await this.executeAIStep(step);
            default:
                return await this.executeGenericStep(step, runtime);
        }
    }

    async executeFileStep(step, runtime = {}) {
        const action = step.action.toLowerCase();
        
        if (action.includes('read')) {
            const match = step.action.match(/read\s+(.+)/i);
            if (match) {
                return await toolManager.execute({
                    tool: 'file',
                    action: 'readFile',
                    args: { filePath: match[1] },
                    timeout_ms: 5000,
                    safety_level: 'safe-read',
                    retry_policy: { max_attempts: 1 },
                    task_id: runtime.taskId,
                    event_sink: runtime.emitEvent
                });
            }
        } else if (action.includes('write') || action.includes('create')) {
            const match = step.action.match(/(?:write|create)\s+(.+?)(?:\s+with\s+(.+))?/i);
            if (match) {
                return await toolManager.execute({
                    tool: 'file',
                    action: 'writeFile',
                    args: {
                        filePath: match[1],
                        content: match[2] || ''
                    },
                    timeout_ms: 10000,
                    safety_level: 'guarded-write',
                    retry_policy: {
                        max_attempts: 2,
                        backoff_ms: 200
                    },
                    task_id: runtime.taskId,
                    event_sink: runtime.emitEvent
                });
            }
        }
        
        return { success: false, error: 'Could not parse file action' };
    }

    async executeTerminalStep(step, runtime = {}) {
        const match = step.action.match(/(?:run|execute)\s+(.+)/i);
        if (match) {
            return await toolManager.execute({
                tool: 'terminal',
                action: 'executeCommand',
                args: {
                    command: match[1]
                },
                timeout_ms: 15000,
                safety_level: 'shell-guarded',
                retry_policy: {
                    max_attempts: 1
                },
                task_id: runtime.taskId,
                event_sink: runtime.emitEvent
            });
        }
        
        return { success: false, error: 'Could not parse terminal action' };
    }

    async executeMacStep(step, runtime = {}) {
        const action = step.action.toLowerCase();
        
        if (action.includes('open') && action.includes('app')) {
            const match = step.action.match(/open\s+(?:app|application)\s+(.+)/i);
            if (match) {
                return await toolManager.execute({
                    tool: 'mac',
                    action: 'openApp',
                    args: {
                        appName: match[1]
                    },
                    timeout_ms: 10000,
                    safety_level: 'safe-system',
                    retry_policy: {
                        max_attempts: 1
                    },
                    task_id: runtime.taskId,
                    event_sink: runtime.emitEvent
                });
            }
        } else if (action.includes('open') && !action.includes('app')) {
            const match = step.action.match(/open\s+(.+)/i);
            if (match) {
                const rawTarget = match[1].trim().replace(/[.]+$/, '');
                const appCandidate = rawTarget.split(/\s+(?:and|then)\s+/i)[0].trim();
                const looksLikePath = /[\\/]/.test(appCandidate) || /\.[a-z0-9]{1,6}$/i.test(appCandidate);

                if (appCandidate && !looksLikePath) {
                    return await toolManager.execute({
                        tool: 'mac',
                        action: 'openApp',
                        args: {
                            appName: appCandidate
                        },
                        timeout_ms: 10000,
                        safety_level: 'safe-system',
                        retry_policy: {
                            max_attempts: 1
                        },
                        task_id: runtime.taskId,
                        event_sink: runtime.emitEvent
                    });
                }

                return await toolManager.execute({
                    tool: 'terminal',
                    action: 'executeCommand',
                    args: {
                        command: `open "${rawTarget}"`
                    },
                    timeout_ms: 10000,
                    safety_level: 'safe-system',
                    retry_policy: {
                        max_attempts: 1
                    },
                    task_id: runtime.taskId,
                    event_sink: runtime.emitEvent
                });
            }
        }
        
        return { success: false, error: 'Could not parse mac action' };
    }

    async executeSearchStep(step, runtime = {}) {
        const match = step.action.match(/search\s+(.+)/i);
        if (match) {
            return await toolManager.execute({
                tool: 'search',
                action: 'spotlightSearch',
                args: {
                    query: match[1]
                },
                timeout_ms: 5000,
                safety_level: 'safe-read',
                retry_policy: {
                    max_attempts: 1
                },
                task_id: runtime.taskId,
                event_sink: runtime.emitEvent
            });
        }
        
        return { success: false, error: 'Could not parse search action' };
    }

    async executeAIStep(step) {
        // Route to appropriate agent based on step content
        const route = await router.routeRequest(step.action);
        const agents = getDelegatedAgents();
        const targetAgentName = route.agent === 'milo' ? 'nova' : route.agent;
        const targetAgent = agents[targetAgentName];

        if (!targetAgent || typeof targetAgent.process !== 'function') {
            return {
                success: false,
                agent: this.name,
                action: step.action,
                error: `No executable agent available for ${targetAgentName}`
            };
        }

        const delegatedResult = await targetAgent.process(step.action, {
            route,
            preferredModel: route.preferredModel,
            modelRole: route.modelRole,
            responseMode: route.responseMode,
            aiPolicy: {
                purpose: route.intent === 'coding' ? 'core_coding' : 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        return {
            success: delegatedResult.success !== false,
            agent: targetAgentName,
            action: step.action,
            delegated: true,
            result: delegatedResult
        };
    }

    async executeGenericStep(step, runtime = {}) {
        // Try to execute as a generic command
        return await toolManager.execute({
            tool: 'terminal',
            action: 'executeCommand',
            args: {
                command: step.action
            },
            timeout_ms: 15000,
            safety_level: 'shell-guarded',
            retry_policy: {
                max_attempts: 1
            },
            task_id: runtime.taskId,
            event_sink: runtime.emitEvent
        });
    }

    generateTaskId() {
        return `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    generateSummary(task) {
        const completed = task.results.filter(r => r.success).length;
        const total = task.results.length;
        
        return {
            totalSteps: total,
            completedSteps: completed,
            failedSteps: total - completed,
            successRate: total > 0 ? Math.round((completed / total) * 100) : 0,
            duration: new Date(task.completedAt) - new Date(task.createdAt)
        };
    }

    getTaskStatus(taskId) {
        const task = this.activeTasks.get(taskId);
        if (!task) {
            const historyTask = this.taskHistory.find(t => t.id === taskId);
            return historyTask || null;
        }
        
        return {
            ...task,
            progress: planner.getProgress()
        };
    }

    getActiveTasks() {
        return Array.from(this.activeTasks.values());
    }

    getTaskHistory() {
        return this.taskHistory;
    }

    cancelTask(taskId) {
        const task = this.activeTasks.get(taskId);
        if (task) {
            task.status = 'cancelled';
            task.cancelledAt = new Date().toISOString();
            this.activeTasks.delete(taskId);
            this.taskHistory.push(task);
            memoryDb.updateTaskRun(taskId, {
                status: 'cancelled',
                steps: task.steps,
                results: task.results || [],
                completedAt: task.cancelledAt,
                metadata: {
                    source: 'milo',
                    cancelled: true
                }
            }).catch(() => {});
            memoryDb.addTaskSnapshot(taskId, task.description, 'cancelled', { category: 'task' }).catch(() => {});
            return { success: true, taskId };
        }
        return { success: false, error: 'Task not found' };
    }

    getStatus() {
        return {
            agent: this.name,
            activeTasks: this.activeTasks.size,
            totalTasksCompleted: this.taskHistory.length,
            active: true,
            pendingCompoundConfirmations: this.pendingCompoundContinuation?.pendingConfirmations?.length || 0
        };
    }
}

const miloAgent = new MiloAgent();

module.exports = miloAgent;
