/**
 * ShadowEvaluator — Production-grade, non-intrusive evaluation observer for SUNDAY.
 *
 * Design principles:
 *   1. Zero UX impact — every operation is fire-and-forget via setImmediate.
 *   2. Toggle control — reads `eval_enabled` from sunday_settings.json.
 *   3. Async disk I/O — never blocks the event loop.
 *   4. Buffered writes — batches trace flushes to reduce syscall pressure.
 */

const fs = require('fs');
const path = require('path');

const EVAL_LOG_DIR = path.join(__dirname, '..', 'reports', 'evaluation_logs');
const SETTINGS_PATH = path.join(__dirname, '..', 'sunday_settings.json');

// Cache settings for 5 seconds to avoid repeated synchronous reads
let _cachedEnabled = null;
let _cachedEnabledAt = 0;
const SETTINGS_CACHE_TTL_MS = 5000;

class ShadowEvaluator {
    constructor() {
        this.activeTraces = new Map();
        this._flushQueue = [];
        this._flushTimer = null;
        this._flushIntervalMs = 500;
        this._maxBatchSize = 20;

        // Ensure log directory exists (non-blocking)
        setImmediate(() => {
            fs.mkdir(EVAL_LOG_DIR, { recursive: true }, () => {});
        });
    }

    // ────────────────────────── Toggle ──────────────────────────

    isEnabled() {
        const now = Date.now();
        if (_cachedEnabled !== null && now - _cachedEnabledAt < SETTINGS_CACHE_TTL_MS) {
            return _cachedEnabled;
        }
        try {
            const data = fs.readFileSync(SETTINGS_PATH, 'utf8');
            _cachedEnabled = JSON.parse(data).eval_enabled === true;
        } catch {
            _cachedEnabled = false;
        }
        _cachedEnabledAt = now;
        return _cachedEnabled;
    }

    // ────────────────────────── Trace lifecycle ──────────────────────────

    startTrace(taskId, metadata = {}) {
        if (!this.isEnabled()) return;

        // Synchronous Map.set is O(1) and safe; heavy work deferred.
        this.activeTraces.set(taskId, {
            taskId,
            startedAt: Date.now(),
            input: metadata.input || null,
            mode: metadata.mode || null,
            scenarioId: metadata.scenarioId || null,
            events: [],
            metrics: {
                ackLatency: null,
                firstTokenLatency: null,
                fullCompletionLatency: null,
                toolsInvoked: 0,
                toolsCompleted: 0,
                toolsFailed: 0,
                retries: 0
            },
            route: null
        });
    }

    recordEvent(taskId, eventType, data = {}) {
        if (!this.isEnabled()) return;

        setImmediate(() => {
            const trace = this.activeTraces.get(taskId);
            if (!trace) return;

            const timestamp = Date.now();
            const latencyMs = timestamp - trace.startedAt;

            trace.events.push({ type: eventType, timestamp, latencyMs, data });

            // ── Metric extraction ──
            const m = trace.metrics;

            switch (eventType) {
                case 'ack':
                    if (m.ackLatency === null) m.ackLatency = latencyMs;
                    break;
                case 'partial_response':
                    if (m.firstTokenLatency === null) m.firstTokenLatency = latencyMs;
                    break;
                case 'thinking':
                    if (m.firstTokenLatency === null) m.firstTokenLatency = latencyMs;
                    break;
                case 'router_route':
                case 'routing':
                    trace.route = data.route || trace.route;
                    break;
                case 'tool_start':
                    m.toolsInvoked++;
                    break;
                case 'tool_result':
                    if (data.success === false) {
                        m.toolsFailed++;
                    } else {
                        m.toolsCompleted++;
                    }
                    break;
                case 'task_error':
                    m.retries++;
                    break;
            }
        });
    }

    endTrace(taskId, resultData = {}) {
        if (!this.isEnabled()) return;

        setImmediate(() => {
            const trace = this.activeTraces.get(taskId);
            if (!trace) return;

            trace.endedAt = Date.now();
            trace.metrics.fullCompletionLatency = trace.endedAt - trace.startedAt;
            trace.metrics.success = resultData.success !== undefined ? resultData.success : null;
            trace.finalResult = {
                success: resultData.success,
                error: resultData.error || null,
                agent: resultData.result?.agent || resultData.route?.agent || null,
                model: resultData.result?.model || null
            };

            // Compute heuristic satisfaction score (0–100)
            trace.metrics.heuristicSatisfaction = this._computeSatisfaction(trace);

            this.activeTraces.delete(taskId);
            this._enqueueFlush(trace);
        });
    }

    // ────────────────────────── Heuristic satisfaction ──────────────────────────

    _computeSatisfaction(trace) {
        let score = 50; // baseline

        const m = trace.metrics;

        // Success bonus
        if (m.success === true) score += 25;
        if (m.success === false) score -= 30;

        // Latency scoring
        if (m.fullCompletionLatency !== null) {
            if (m.fullCompletionLatency < 500) score += 15;
            else if (m.fullCompletionLatency < 2000) score += 8;
            else if (m.fullCompletionLatency > 5000) score -= 10;
            else if (m.fullCompletionLatency > 10000) score -= 20;
        }

        // Ack speed
        if (m.ackLatency !== null && m.ackLatency < 200) score += 5;

        // Tool failures penalize
        if (m.toolsFailed > 0) score -= m.toolsFailed * 8;

        // Retries penalize
        if (m.retries > 0) score -= m.retries * 5;

        return Math.max(0, Math.min(100, score));
    }

    // ────────────────────────── Buffered flush ──────────────────────────

    _enqueueFlush(trace) {
        this._flushQueue.push(trace);

        if (this._flushQueue.length >= this._maxBatchSize) {
            this._drainFlushQueue();
            return;
        }

        if (!this._flushTimer) {
            this._flushTimer = setTimeout(() => {
                this._flushTimer = null;
                this._drainFlushQueue();
            }, this._flushIntervalMs);
            this._flushTimer.unref(); // don't keep process alive for this
        }
    }

    _drainFlushQueue() {
        const batch = this._flushQueue.splice(0);
        for (const trace of batch) {
            this._flushTrace(trace);
        }
    }

    _flushTrace(trace) {
        const dayStr = new Date(trace.startedAt).toISOString().split('T')[0];
        const safeId = String(trace.taskId).replace(/[^a-z0-9_-]/gi, '');
        const logFile = path.join(EVAL_LOG_DIR, `trace_${dayStr}_${safeId}.json`);

        fs.writeFile(logFile, JSON.stringify(trace, null, 2), (err) => {
            if (err) console.error('[ShadowEvaluator] Flush error:', err.message);
        });
    }

    // ────────────────────────── Utilities ──────────────────────────

    getActiveTraceCount() {
        return this.activeTraces.size;
    }

    getStatus() {
        return {
            enabled: this.isEnabled(),
            activeTraces: this.activeTraces.size,
            pendingFlushes: this._flushQueue.length,
            logDir: EVAL_LOG_DIR
        };
    }
}

module.exports = new ShadowEvaluator();
