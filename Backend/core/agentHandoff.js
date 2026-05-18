const actionLogger = require('../logs/actionLogger');
const router = require('./router');

class AgentHandoff {
    constructor() {
        this.activeHandoffs = new Map();
        this.handoffHistory = [];
    }

    async initiateHandoff(fromAgent, toAgent, context = {}, reason = '') {
        const handoffId = this.generateHandoffId();
        
        const handoff = {
            id: handoffId,
            fromAgent,
            toAgent,
            reason,
            timestamp: new Date().toISOString(),
            context: this.preserveContext(context),
            status: 'in_progress'
        };
        
        this.activeHandoffs.set(handoffId, handoff);
        actionLogger.logAction('agent_handoff_initiated', { handoffId, fromAgent, toAgent, reason }, 'pending');
        
        return handoff;
    }

    preserveContext(context) {
        // Preserve relevant context for handoff
        const preservedContext = {
            conversationHistory: context.conversationHistory || [],
            currentTask: context.currentTask || null,
            userIntent: context.userIntent || '',
            metadata: context.metadata || {},
            timestamp: new Date().toISOString()
        };
        
        return preservedContext;
    }

    async executeHandoff(handoffId) {
        const handoff = this.activeHandoffs.get(handoffId);
        if (!handoff) {
            throw new Error(`Handoff ${handoffId} not found`);
        }
        
        try {
            // Prepare context for the new agent
            const preparedContext = this.prepareContextForAgent(handoff.toAgent, handoff.context);
            
            // Log the handoff completion
            handoff.status = 'completed';
            handoff.completedAt = new Date().toISOString();
            handoff.preparedContext = preparedContext;
            
            this.handoffHistory.push(handoff);
            this.activeHandoffs.delete(handoffId);
            
            actionLogger.logAction('agent_handoff_completed', { 
                handoffId, 
                fromAgent: handoff.fromAgent, 
                toAgent: handoff.toAgent 
            }, 'success');
            
            return {
                success: true,
                handoffId,
                toAgent: handoff.toAgent,
                preparedContext,
                message: `Handed off from ${handoff.fromAgent} to ${handoff.toAgent}`
            };
        } catch (error) {
            handoff.status = 'failed';
            handoff.error = error.message;
            handoff.failedAt = new Date().toISOString();
            
            actionLogger.logAction('agent_handoff_failed', { handoffId, error: error.message }, 'failed');
            
            throw error;
        }
    }

    prepareContextForAgent(targetAgent, context) {
        const normalizedTarget = (targetAgent || '').toString().trim().toLowerCase();

        // Customize context based on target agent
        const agentContext = {
            ...context,
            handoffFrom: context.currentAgent || 'unknown',
            handoffTimestamp: new Date().toISOString()
        };
        
        // Agent-specific context preparation
        switch (normalizedTarget) {
            case 'dex':
                // For coding agent, prioritize code-related context
                agentContext.focusArea = 'coding';
                agentContext.includeFileOperations = true;
                break;
            case 'milo':
                // For task executor, prioritize step-by-step context
                agentContext.focusArea = 'task_execution';
                agentContext.includePlanning = true;
                break;
            case 'rex':
                // For Mac control, prioritize system commands
                agentContext.focusArea = 'mac_control';
                agentContext.includeSystemCommands = true;
                break;
            case 'nora':
                // For memory agent, prioritize learning
                agentContext.focusArea = 'memory';
                agentContext.includeLearning = true;
                break;
            case 'ivy':
                // For communication agent, prioritize drafting
                agentContext.focusArea = 'communication';
                agentContext.includeDrafting = true;
                break;
            case 'nova':
            default:
                // For general chat, keep full context
                agentContext.focusArea = 'general';
                break;
        }
        
        return agentContext;
    }

    async shouldHandoff(currentAgent, input, context = {}) {
        // Determine if a handoff should occur based on input and context
        const route = await router.routeRequest(input, context);
        const normalizedCurrentAgent = (currentAgent || '').toString().trim().toLowerCase();
        const normalizedTargetAgent = (route.agent || '').toString().trim().toLowerCase();
        
        // If the routed agent is different from current agent, handoff is needed
        if (normalizedTargetAgent && normalizedTargetAgent !== normalizedCurrentAgent) {
            return {
                shouldHandoff: true,
                toAgent: normalizedTargetAgent,
                reason: route.reason || 'Better suited agent available'
            };
        }
        
        return {
            shouldHandoff: false,
            toAgent: currentAgent,
            reason: 'Current agent is optimal'
        };
    }

    generateHandoffId() {
        return `handoff_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    getHandoffHistory(limit = 10) {
        return this.handoffHistory.slice(-limit);
    }

    getActiveHandoffs() {
        return Array.from(this.activeHandoffs.values());
    }
}

const agentHandoff = new AgentHandoff();

module.exports = agentHandoff;
