// Context Manager - Context window management and pruning
const actionLogger = require('../logs/actionLogger');

class ContextManager {
    constructor(maxTokens = 4096) {
        this.maxTokens = maxTokens;
        this.estimatedTokensPerChar = 0.25; // Rough estimate
    }

    estimateTokens(text) {
        return Math.ceil(text.length * this.estimatedTokensPerChar);
    }

    pruneMessages(messages, reservedTokens = 1000) {
        const availableTokens = this.maxTokens - reservedTokens;
        let totalTokens = 0;
        const prunedMessages = [];
        
        // Process messages in reverse (keep most recent)
        for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            const msgTokens = this.estimateTokens(msg.content || '');
            
            if (totalTokens + msgTokens <= availableTokens) {
                prunedMessages.unshift(msg);
                totalTokens += msgTokens;
            } else {
                // Try to include system messages
                if (msg.role === 'system') {
                    prunedMessages.unshift(msg);
                    totalTokens += msgTokens;
                }
            }
        }
        
        actionLogger.logAction('context_prune', {
            originalCount: messages.length,
            prunedCount: prunedMessages.length,
            estimatedTokens: totalTokens
        }, 'success');
        
        return prunedMessages;
    }

    summarizeContext(messages) {
        if (messages.length <= 5) return messages;
        
        // Keep system messages and last 3 messages
        const systemMessages = messages.filter(m => m.role === 'system');
        const recentMessages = messages.slice(-3);
        
        return [...systemMessages, ...recentMessages];
    }

    getContextStats(messages) {
        const totalTokens = messages.reduce((sum, msg) => {
            return sum + this.estimateTokens(msg.content || '');
        }, 0);
        
        return {
            messageCount: messages.length,
            estimatedTokens: totalTokens,
            maxTokens: this.maxTokens,
            utilization: (totalTokens / this.maxTokens * 100).toFixed(2) + '%',
            needsPruning: totalTokens > this.maxTokens * 0.8
        };
    }
}

// Singleton instance
const contextManager = new ContextManager();

module.exports = contextManager;
