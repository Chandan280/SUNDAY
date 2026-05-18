// Planner - Task breakdown and step sequencing
const unifiedAI = require('../core/unifiedAI');
const actionLogger = require('../logs/actionLogger');
const modelProfileManager = require('./modelProfileManager');

const TASK_PLAN_SCHEMA = {
    type: 'object',
    required: ['steps'],
    properties: {
        steps: {
            type: 'array',
            items: {
                type: 'object',
                required: ['id', 'description', 'type', 'action', 'dependencies', 'estimatedTime'],
                properties: {
                    id: { type: 'string' },
                    description: { type: 'string' },
                    type: { type: 'string' },
                    action: { type: 'string' },
                    dependencies: {
                        type: 'array',
                        items: { type: 'string' }
                    },
                    estimatedTime: { type: 'string' }
                }
            }
        }
    }
};

class Planner {
    constructor() {
        this.taskQueue = [];
        this.completedSteps = [];
        this.currentPlan = null;
    }

    async breakDownTask(task, context = {}) {
        actionLogger.logAction('planner_breakdown', { task, context }, 'pending');
        
        const systemPrompt = `You are a task planning AI. Break down the following task into clear, executable steps.
Each step should be:
- Specific and actionable
- Ordered logically
- Independent when possible (can be done in parallel)
- Include the type of action (file, terminal, mac, search, etc.)
Only use types: file, terminal, mac, search, ai.
Return strict JSON matching the provided schema.`;

        try {
            const selection = await modelProfileManager.getSelectionForRequest({
                intent: 'multiStep',
                responseMode: 'workflow'
            });
            const model = context.preferredModel || selection.preferredModel || 'qwen3:4b';
            const response = await unifiedAI.chatStructured(model, [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: String(task || '') }
            ], {
                schema: TASK_PLAN_SCHEMA,
                temperature: 0.3,
                num_predict: 640,
                purpose: 'task_planning',
                allowCloudFallback: false,
                localOnly: true,
                keep_alive: '45m'
            });

            if (!response.success || !Array.isArray(response.parsed?.steps)) {
                throw new Error('Failed to generate task breakdown');
            }

            const steps = this.parseSteps(JSON.stringify(response.parsed.steps));
            
            // Validate and order steps
            const orderedSteps = this.orderSteps(steps);
            
            this.currentPlan = {
                task,
                steps: orderedSteps,
                totalSteps: orderedSteps.length,
                createdAt: new Date().toISOString()
            };
            
            actionLogger.logAction('planner_breakdown', { task, stepCount: orderedSteps.length }, 'success');
            
            return {
                success: true,
                plan: this.currentPlan,
                steps: orderedSteps
            };

        } catch (error) {
            actionLogger.logError(error, { task });
            return {
                success: false,
                error: error.message
            };
        }
    }

    parseSteps(response) {
        try {
            // Extract JSON from response
            const jsonMatch = response.match(/\[[\s\S]*\]/);
            if (!jsonMatch) {
                throw new Error('No JSON array found in response');
            }
            
            const steps = JSON.parse(jsonMatch[0]);
            
            // Validate structure
            if (!Array.isArray(steps)) {
                throw new Error('Steps must be an array');
            }
            
            return steps.map((step, index) => ({
                id: step.id || index + 1,
                description: step.description || 'Untitled step',
                type: step.type || 'ai',
                action: step.action || step.description,
                dependencies: step.dependencies || [],
                estimatedTime: step.estimatedTime || 'unknown',
                status: 'pending'
            }));
        } catch (error) {
            // Fallback: create a simple plan
            return [{
                id: 1,
                description: response.substring(0, 200),
                type: 'ai',
                action: 'Process task',
                dependencies: [],
                estimatedTime: 'unknown',
                status: 'pending'
            }];
        }
    }

    orderSteps(steps) {
        // Topological sort based on dependencies
        const ordered = [];
        const visited = new Set();
        const temp = new Set();

        const visit = (step) => {
            if (temp.has(step.id)) {
                throw new Error(`Circular dependency detected for step ${step.id}`);
            }
            if (visited.has(step.id)) {
                return;
            }

            temp.add(step.id);

            // Visit dependencies first
            const deps = steps.filter(s => step.dependencies.includes(s.id));
            for (const dep of deps) {
                visit(dep);
            }

            temp.delete(step.id);
            visited.add(step.id);
            ordered.push(step);
        };

        for (const step of steps) {
            if (!visited.has(step.id)) {
                visit(step);
            }
        }

        return ordered;
    }

    identifyParallelSteps(steps) {
        // Group steps that can be executed in parallel
        const parallelGroups = [];
        let currentGroup = [];
        const completedIds = new Set();

        for (const step of steps) {
            const depsMet = step.dependencies.every(depId => completedIds.has(depId));
            
            if (depsMet) {
                currentGroup.push(step);
            } else {
                if (currentGroup.length > 0) {
                    parallelGroups.push(currentGroup);
                    currentGroup = [];
                }
                parallelGroups.push([step]);
                completedIds.add(step.id);
            }
        }

        if (currentGroup.length > 0) {
            parallelGroups.push(currentGroup);
        }

        return parallelGroups;
    }

    getProgress() {
        if (!this.currentPlan) {
            return { progress: 0, completed: 0, total: 0 };
        }

        const completed = this.currentPlan.steps.filter(s => s.status === 'completed').length;
        const total = this.currentPlan.steps.length;
        const progress = total > 0 ? (completed / total) * 100 : 0;

        return {
            progress: Math.round(progress),
            completed,
            total,
            currentStep: this.currentPlan.steps.find(s => s.status === 'in_progress') || null,
            remainingSteps: this.currentPlan.steps.filter(s => s.status === 'pending')
        };
    }

    updateStepStatus(stepId, status, result = null) {
        if (!this.currentPlan) return null;

        const step = this.currentPlan.steps.find(s => s.id === stepId);
        if (step) {
            step.status = status;
            if (result) {
                step.result = result;
            }
            if (status === 'completed') {
                step.completedAt = new Date().toISOString();
            }
        }

        return step;
    }

    getCurrentPlan() {
        return this.currentPlan;
    }

    reset() {
        this.currentPlan = null;
        this.completedSteps = [];
        this.taskQueue = [];
    }
}

// Singleton instance
const planner = new Planner();

module.exports = planner;
