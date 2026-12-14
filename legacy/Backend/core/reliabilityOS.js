const fs = require('fs');
const path = require('path');
const actionLogger = require('../logs/actionLogger');

const STATE_SEQUENCE = [
    'idle',
    'listening',
    'transcribing',
    'routing',
    'thinking',
    'speaking',
    'completed',
    'interrupted',
    'failed'
];

const DEFAULT_BUDGETS = {
    listening: 300,
    transcribing: 500,
    routing: 120,
    thinking: 2000,
    speaking: 1500
};

class ReliabilityOS {
    constructor() {
        this.state = 'idle';
        this.currentRequest = null;
        this.transitions = [];
        this.flightRecorder = [];
        this.maxTransitions = 100;
        this.maxFlights = 80;
        this.budgets = DEFAULT_BUDGETS;
        this.recoveryLog = [];
    }

    transition(nextState, metadata = {}) {
        const normalized = STATE_SEQUENCE.includes(nextState) ? nextState : 'failed';
        const previous = this.state;
        const event = {
            previous,
            state: normalized,
            metadata,
            timestamp: new Date().toISOString()
        };

        this.state = normalized;
        this.currentRequest = metadata.requestId || this.currentRequest;
        this.transitions.push(event);
        if (this.transitions.length > this.maxTransitions) {
            this.transitions.shift();
        }

        return event;
    }

    recordVoiceEvent(event = {}) {
        const entry = {
            id: event.id || `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            eventType: event.eventType || 'voice_event',
            transcript: String(event.transcript || ''),
            finalTranscript: String(event.finalTranscript || event.transcript || ''),
            route: event.route || null,
            model: event.model || null,
            firstAudioMs: Number.isFinite(event.firstAudioMs) ? event.firstAudioMs : null,
            speechDurationMs: Number.isFinite(event.speechDurationMs) ? event.speechDurationMs : null,
            interrupted: Boolean(event.interrupted),
            cutoff: Boolean(event.cutoff),
            error: event.error || null,
            timestamp: new Date().toISOString()
        };

        this.flightRecorder.push(entry);
        if (this.flightRecorder.length > this.maxFlights) {
            this.flightRecorder.shift();
        }

        actionLogger.logAction('v2_voice_flight_recorded', {
            eventType: entry.eventType,
            route: entry.route,
            model: entry.model,
            cutoff: entry.cutoff,
            interrupted: entry.interrupted
        }, entry.error ? 'warning' : 'success');

        return entry;
    }

    evaluateLatency(operation, latencyMs, strategy = {}) {
        const budget = strategy.budgetMs || this.budgets[operation] || 1000;
        const exceeded = Number(latencyMs) > budget;
        const recommendation = exceeded
            ? (strategy.fallback || 'Use faster local path, cached answer, shorter response, or graceful fallback.')
            : 'Within budget.';

        return {
            operation,
            latencyMs: Number(latencyMs) || 0,
            budgetMs: budget,
            exceeded,
            recommendation
        };
    }

    recordRecovery(service, result = {}) {
        const entry = {
            service,
            success: Boolean(result.success),
            message: result.message || result.error || '',
            timestamp: new Date().toISOString()
        };
        this.recoveryLog.push(entry);
        if (this.recoveryLog.length > 50) {
            this.recoveryLog.shift();
        }
        return entry;
    }

    async checkPath(name, targetPath) {
        return {
            name,
            path: targetPath,
            ok: Boolean(targetPath && fs.existsSync(targetPath))
        };
    }

    getStatus() {
        return {
            active: true,
            state: this.state,
            currentRequest: this.currentRequest,
            states: STATE_SEQUENCE,
            budgets: this.budgets,
            recentTransitions: this.transitions.slice(-12),
            voiceFlightRecorder: {
                count: this.flightRecorder.length,
                recent: this.flightRecorder.slice(-10)
            },
            recoveryLog: this.recoveryLog.slice(-10)
        };
    }
}

module.exports = new ReliabilityOS();
module.exports.STATE_SEQUENCE = STATE_SEQUENCE;
