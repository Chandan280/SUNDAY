const DEFAULT_MAX_RECORDS = 250;

function toFiniteNumber(value) {
    return Number.isFinite(value) ? value : null;
}

class ModelTelemetry {
    constructor() {
        this.records = [];
        this.maxRecords = DEFAULT_MAX_RECORDS;
    }

    record(entry = {}) {
        const normalized = {
            recordedAt: new Date().toISOString(),
            model: entry.model || 'unknown',
            operation: entry.operation || 'unknown',
            purpose: entry.purpose || 'unspecified',
            totalDurationMs: toFiniteNumber(entry.totalDurationMs),
            loadDurationMs: toFiniteNumber(entry.loadDurationMs),
            promptEvalDurationMs: toFiniteNumber(entry.promptEvalDurationMs),
            evalDurationMs: toFiniteNumber(entry.evalDurationMs),
            wallClockMs: toFiniteNumber(entry.wallClockMs),
            promptEvalCount: toFiniteNumber(entry.promptEvalCount),
            evalCount: toFiniteNumber(entry.evalCount),
            tokensPerSecond: toFiniteNumber(entry.tokensPerSecond)
        };

        this.records.push(normalized);
        if (this.records.length > this.maxRecords) {
            this.records.splice(0, this.records.length - this.maxRecords);
        }

        return normalized;
    }

    getRecentForModel(model, { limit = 8, operation = null } = {}) {
        if (!model) {
            return [];
        }

        const normalizedModel = String(model).toLowerCase();
        const records = this.records.filter((entry) => {
            if (String(entry.model).toLowerCase() !== normalizedModel) {
                return false;
            }

            if (operation && entry.operation !== operation) {
                return false;
            }

            return true;
        });

        return records.slice(-limit);
    }

    summarizeModel(model, options = {}) {
        const records = this.getRecentForModel(model, options);
        if (records.length === 0) {
            return null;
        }

        const summarizeMetric = (key) => {
            const values = records
                .map((entry) => entry[key])
                .filter((value) => Number.isFinite(value));

            if (values.length === 0) {
                return null;
            }

            const total = values.reduce((sum, value) => sum + value, 0);
            return {
                avg: Math.round(total / values.length),
                min: Math.round(Math.min(...values)),
                max: Math.round(Math.max(...values)),
                samples: values.length
            };
        };

        return {
            model,
            samples: records.length,
            totalDurationMs: summarizeMetric('totalDurationMs'),
            loadDurationMs: summarizeMetric('loadDurationMs'),
            wallClockMs: summarizeMetric('wallClockMs'),
            tokensPerSecond: summarizeMetric('tokensPerSecond'),
            lastRecordedAt: records[records.length - 1].recordedAt
        };
    }

    chooseFastestWithinBudget(models = [], budgetMs = Number.POSITIVE_INFINITY) {
        const candidates = models
            .filter(Boolean)
            .map((model) => {
                const summary = this.summarizeModel(model);
                const totalMs = summary?.totalDurationMs?.avg ?? Number.POSITIVE_INFINITY;
                const loadMs = summary?.loadDurationMs?.avg ?? 0;
                const wallMs = summary?.wallClockMs?.avg ?? totalMs;

                return {
                    model,
                    summary,
                    score: totalMs + loadMs + wallMs
                };
            });

        const withinBudget = candidates.filter((candidate) => {
            const totalMs = candidate.summary?.totalDurationMs?.avg;
            return Number.isFinite(totalMs) && totalMs <= budgetMs;
        });

        const pool = withinBudget.length > 0 ? withinBudget : candidates.filter((candidate) => candidate.summary);
        if (pool.length === 0) {
            return null;
        }

        pool.sort((left, right) => left.score - right.score);
        return pool[0];
    }

    getStatus() {
        const uniqueModels = [...new Set(this.records.map((entry) => entry.model))];
        return {
            recordCount: this.records.length,
            models: uniqueModels.map((model) => this.summarizeModel(model)).filter(Boolean)
        };
    }
}

module.exports = new ModelTelemetry();
