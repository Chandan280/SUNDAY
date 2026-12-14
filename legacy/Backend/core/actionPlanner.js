const unifiedAI = require('./unifiedAI');
const modelProfileManager = require('./modelProfileManager');
const router = require('./router');
const actionLogger = require('../logs/actionLogger');

const COMPOUND_PLAN_SCHEMA = {
    type: 'object',
    required: ['summary', 'steps'],
    properties: {
        summary: { type: 'string' },
        steps: {
            type: 'array',
            items: {
                type: 'object',
                required: ['id', 'agent', 'instruction', 'kind', 'latencyBudget', 'requiresConfirmation'],
                properties: {
                    id: { type: 'string' },
                    agent: { type: 'string' },
                    instruction: { type: 'string' },
                    kind: { type: 'string' },
                    goal: { type: 'string' },
                    dependsOn: {
                        type: 'array',
                        items: { type: 'string' }
                    },
                    latencyBudget: { type: 'string' },
                    requiresConfirmation: { type: 'boolean' },
                    confirmationLabel: { type: 'string' }
                }
            }
        }
    }
};

function sanitizeStep(step = {}, index = 0) {
    return {
        id: String(step.id || `step_${index + 1}`),
        agent: ['ivy', 'rex', 'dex', 'nova', 'milo'].includes(step.agent) ? step.agent : 'nova',
        instruction: String(step.instruction || step.goal || '').trim(),
        kind: String(step.kind || 'general').trim() || 'general',
        goal: String(step.goal || step.instruction || '').trim(),
        dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn.map((value) => String(value)) : [],
        latencyBudget: ['fast', 'standard', 'deep'].includes(step.latencyBudget) ? step.latencyBudget : 'standard',
        requiresConfirmation: Boolean(step.requiresConfirmation),
        confirmationLabel: String(step.confirmationLabel || '').trim()
    };
}

function isValidPlan(plan) {
    if (!plan || typeof plan !== 'object' || !Array.isArray(plan.steps)) {
        return false;
    }

    return plan.steps.every((step) => Boolean(sanitizeStep(step).instruction));
}

async function buildFallbackPlan(input, context = {}) {
    const clauses = router.splitCompoundClauses(input);
    const steps = [];

    for (let index = 0; index < clauses.length; index += 1) {
        const clause = clauses[index];
        const route = await router.routeRequest(clause, context);
        steps.push({
            id: `step_${index + 1}`,
            agent: route.agent === 'milo' ? 'nova' : route.agent,
            instruction: clause,
            kind: route.intent,
            goal: clause,
            dependsOn: index === 0 ? [] : [`step_${index}`],
            latencyBudget: route.responseMode === 'fast' ? 'fast' : (route.responseMode === 'deep' ? 'deep' : 'standard'),
            requiresConfirmation: route.agent === 'ivy' || route.agent === 'rex',
            confirmationLabel: route.agent === 'ivy'
                ? 'Communication send confirmation'
                : route.agent === 'rex'
                    ? 'System action confirmation'
                    : ''
        });
    }

    return {
        success: true,
        model: 'fallback-router',
        summary: `Fallback compound plan with ${steps.length} step${steps.length === 1 ? '' : 's'}.`,
        steps
    };
}

async function planCompoundTask(input, context = {}) {
    actionLogger.logAction('action_planner_compound', { inputLength: String(input || '').length }, 'pending');

    try {
        const selection = await modelProfileManager.getSelectionForRequest({
            intent: 'multiStep',
            responseMode: 'workflow'
        });
        const model = context.preferredModel || selection.preferredModel || 'qwen3:4b';
        const messages = [
            {
                role: 'system',
                content: `You are Sunday's automation planner.
Convert the user's request into a strict JSON plan before any action is executed.
Use only Sunday capabilities that already exist: chat, coding help, browser/app control, reminders, alarms, events, email drafts, iMessage, WhatsApp, and multi-step orchestration.
Each step must contain one concrete executable instruction.
Use agent values:
- rex for Mac apps, browser, file windows, URLs, searches, delete app requests
- ivy for reminders, alarms, calendar, email drafts, iMessage, WhatsApp
- dex for coding/build/fix tasks
- nova for pure chat/reasoning
- milo only when a coordination step is unavoidable
Mark requiresConfirmation true only when a step likely needs user approval before a destructive or send action.`
            },
            {
                role: 'user',
                content: String(input || '')
            }
        ];

        const response = await unifiedAI.chatStructured(model, messages, {
            schema: COMPOUND_PLAN_SCHEMA,
            temperature: 0.1,
            num_predict: 700,
            purpose: 'task_planning',
            allowCloudFallback: false,
            localOnly: true,
            keep_alive: '45m'
        });

        if (!response.success || !isValidPlan(response.parsed)) {
            throw new Error(response.error || 'Structured action plan was invalid');
        }

        const plan = {
            success: true,
            model,
            summary: String(response.parsed.summary || '').trim() || 'Structured compound plan ready.',
            steps: response.parsed.steps.map((step, index) => sanitizeStep(step, index))
        };

        actionLogger.logAction('action_planner_compound', {
            model,
            stepCount: plan.steps.length
        }, 'success');

        return plan;
    } catch (error) {
        actionLogger.logAction('action_planner_compound', {
            error: error.message
        }, 'warning');
        return buildFallbackPlan(input, context);
    }
}

module.exports = {
    COMPOUND_PLAN_SCHEMA,
    planCompoundTask,
    buildFallbackPlan
};
