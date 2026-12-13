const actionLogger = require('../logs/actionLogger');

class ProgressStream {
    constructor() {
        this.activeStreams = new Map();
        this.streamHistory = [];
        this.eventCounter = 0;
        this.listeners = new Set();
    }

    subscribe(listener) {
        if (typeof listener !== 'function') {
            return () => {};
        }
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    notify(record) {
        for (const listener of this.listeners) {
            try {
                listener(record);
            } catch (err) {
                actionLogger.logError(err, { source: 'progressStream.notify' });
            }
        }
    }

    createTask(taskId, taskDescription, metadata = {}) {
        const existing = this.activeStreams.get(taskId);
        if (existing) {
            return existing;
        }

        const stream = {
            id: taskId,
            taskId,
            taskDescription,
            createdAt: new Date().toISOString(),
            status: 'active',
            steps: [],
            currentStep: 0,
            totalSteps: 0,
            progress: 0,
            metadata,
            events: [],
            latestEventId: 0,
            latestContent: ''
        };
        
        this.activeStreams.set(taskId, stream);
        actionLogger.logAction('progress_stream_created', { streamId: taskId, taskId }, 'success');
        this.notify({
            kind: 'task_created',
            stream,
            event: {
                id: 0,
                type: 'task_created',
                content: 'Task started.',
                details: metadata,
                timestamp: stream.createdAt
            }
        });
        
        return stream;
    }

    createStream(taskId, taskDescription) {
        const streamId = taskId || this.generateStreamId();
        return this.createTask(streamId, taskDescription);
    }

    pushEvent(taskId, type, content = '', details = {}) {
        const stream = this.activeStreams.get(taskId);
        if (!stream) {
            throw new Error(`Stream ${taskId} not found`);
        }

        const event = {
            id: ++this.eventCounter,
            type,
            content,
            details,
            timestamp: new Date().toISOString()
        };

        stream.events.push(event);
        stream.latestEventId = event.id;
        if (content) {
            stream.latestContent = content;
        }

        if (type === 'task_complete') {
            stream.status = 'completed';
            stream.completedAt = event.timestamp;
            this.streamHistory.push(stream);
            this.activeStreams.delete(taskId);
        } else if (type === 'task_error') {
            stream.status = 'failed';
            stream.failedAt = event.timestamp;
            this.streamHistory.push(stream);
            this.activeStreams.delete(taskId);
        }

        actionLogger.logAction('progress_stream_event', { streamId: taskId, eventType: type, eventId: event.id }, 'success');
        this.notify({ kind: 'task_event', stream, event });
        return event;
    }

    updateStream(streamId, stepData) {
        const stream = this.activeStreams.get(streamId);
        if (!stream) {
            throw new Error(`Stream ${streamId} not found`);
        }
        
        const step = {
            stepNumber: stream.steps.length + 1,
            message: stepData.message || '',
            status: stepData.status || 'in_progress',
            timestamp: new Date().toISOString(),
            details: stepData.details || {}
        };
        
        stream.steps.push(step);
        stream.currentStep = step.stepNumber;
        
        if (stepData.totalSteps) {
            stream.totalSteps = stepData.totalSteps;
        }
        
        stream.progress = stream.totalSteps > 0 
            ? (stream.currentStep / stream.totalSteps) * 100 
            : 0;
        
        if (step.status === 'completed') {
            stream.status = 'completed';
            stream.completedAt = new Date().toISOString();
            
            this.streamHistory.push(stream);
            this.activeStreams.delete(streamId);
            
            actionLogger.logAction('progress_stream_completed', { streamId, totalSteps: stream.steps.length }, 'success');
        }
        
        actionLogger.logAction('progress_stream_update', { streamId, step: step.stepNumber, progress: stream.progress }, 'success');
        this.notify({
            kind: 'stream_update',
            stream,
            event: {
                id: ++this.eventCounter,
                type: 'task_progress',
                content: step.message,
                details: step.details,
                timestamp: step.timestamp
            }
        });
        
        return stream;
    }

    completeTask(taskId, content = '', details = {}) {
        return this.pushEvent(taskId, 'task_complete', content, details);
    }

    failTask(taskId, errorMessage, details = {}) {
        return this.pushEvent(taskId, 'task_error', errorMessage, details);
    }

    getStream(streamId) {
        return this.activeStreams.get(streamId) || null;
    }

    getTask(taskId) {
        return this.getStream(taskId) || this.streamHistory.find(stream => stream.taskId === taskId) || null;
    }

    getActiveStreams() {
        return Array.from(this.activeStreams.values());
    }

    getTaskEvents(taskId, afterEventId = 0) {
        const stream = this.getTask(taskId);
        if (!stream) {
            return [];
        }

        return stream.events.filter(event => event.id > afterEventId);
    }

    getStreamHistory(limit = 10) {
        return this.streamHistory.slice(-limit);
    }

    generateStreamId() {
        return `stream_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }
}

const progressStream = new ProgressStream();

module.exports = progressStream;
