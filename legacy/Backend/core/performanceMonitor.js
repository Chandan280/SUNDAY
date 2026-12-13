// Performance Monitor - Track and optimize response times
const fs = require('fs');
const path = require('path');

const PERF_DIR = process.env.SUNDAY_PERF_DIR
    ? path.resolve(process.env.SUNDAY_PERF_DIR)
    : path.join(__dirname, '..', 'logs');
const PERF_LOG_FILE = path.join(PERF_DIR, 'performance.jsonl');
const PERF_STATS_FILE = path.join(PERF_DIR, 'performance_stats.json');

// Performance targets
const TARGETS = {
    chat: 2000,      // <2s for chat responses
    coding: 5000,     // <5s for coding tasks
    file_ops: 1000,   // <1s for file operations
    mac_control: 500, // <500ms for Mac control
    ollama: 3000      // <3s for Ollama responses
};

// Performance metrics storage
const metrics = {
    chat: [],
    coding: [],
    file_ops: [],
    mac_control: [],
    ollama: []
};

function ensurePerfDir() {
    try {
        if (!fs.existsSync(PERF_DIR)) {
            fs.mkdirSync(PERF_DIR, { recursive: true });
        }
        return true;
    } catch (error) {
        console.warn(`[PERFORMANCE] Logging disabled: ${error.message}`);
        return false;
    }
}

function startTimer(operationType) {
    return {
        startTime: Date.now(),
        operationType
    };
}

function endTimer(timer, metadata = {}) {
    const endTime = Date.now();
    const duration = endTime - timer.startTime;
    const operationType = timer.operationType;
    
    const metric = {
        timestamp: new Date().toISOString(),
        operationType,
        duration,
        target: TARGETS[operationType] || 2000,
        withinTarget: duration <= (TARGETS[operationType] || 2000),
        metadata
    };
    
    // Store in memory
    if (metrics[operationType]) {
        metrics[operationType].push(metric);
        // Keep only last 100 metrics in memory
        if (metrics[operationType].length > 100) {
            metrics[operationType].shift();
        }
    }
    
    // Log to file
    if (ensurePerfDir()) {
        const logLine = JSON.stringify(metric) + '\n';
        try {
            fs.appendFileSync(PERF_LOG_FILE, logLine, 'utf8');
        } catch (error) {
            console.warn(`[PERFORMANCE] Failed to write metric: ${error.message}`);
        }
    }
    
    return metric;
}

function getStats(operationType) {
    if (!metrics[operationType] || metrics[operationType].length === 0) {
        return {
            count: 0,
            avg: 0,
            min: 0,
            max: 0,
            median: 0,
            p95: 0,
            withinTarget: 0,
            target: TARGETS[operationType] || 2000
        };
    }
    
    const data = metrics[operationType];
    const durations = data.map(m => m.duration);
    const target = TARGETS[operationType] || 2000;
    
    durations.sort((a, b) => a - b);
    
    const sum = durations.reduce((a, b) => a + b, 0);
    const avg = sum / durations.length;
    const min = durations[0];
    const max = durations[durations.length - 1];
    const median = durations[Math.floor(durations.length / 2)];
    const p95 = durations[Math.floor(durations.length * 0.95)];
    const withinTarget = data.filter(m => m.withinTarget).length;
    
    return {
        count: data.length,
        avg: Math.round(avg),
        min,
        max,
        median,
        p95,
        withinTarget: Math.round((withinTarget / data.length) * 100),
        target
    };
}

function getAllStats() {
    const allStats = {};
    
    for (const operationType of Object.keys(TARGETS)) {
        allStats[operationType] = getStats(operationType);
    }
    
    return allStats;
}

function saveStatsToFile() {
    const stats = getAllStats();
    if (!ensurePerfDir()) {
        return false;
    }

    fs.writeFileSync(PERF_STATS_FILE, JSON.stringify(stats, null, 2), 'utf8');
    return true;
}

function getOptimizationSuggestions() {
    const suggestions = [];
    const stats = getAllStats();
    
    for (const [operationType, stat] of Object.entries(stats)) {
        if (stat.count > 0) {
            if (stat.withinTarget < 80) {
                suggestions.push({
                    operationType,
                    issue: `Only ${stat.withinTarget}% of ${operationType} operations meet the ${stat.target}ms target`,
                    suggestion: getOptimizationTip(operationType),
                    priority: stat.withinTarget < 50 ? 'high' : 'medium'
                });
            }
            
            if (stat.p95 > stat.target * 2) {
                suggestions.push({
                    operationType,
                    issue: `95th percentile (${stat.p95}ms) is 2x slower than target (${stat.target}ms)`,
                    suggestion: 'Consider implementing caching or request queuing',
                    priority: 'medium'
                });
            }
        }
    }
    
    return suggestions;
}

function getOptimizationTip(operationType) {
    const tips = {
        chat: 'Consider using smaller Ollama models or implementing response streaming',
        coding: 'Use local coding models (qwen2.5-coder) instead of general models',
        file_ops: 'Implement file operation batching and async processing',
        mac_control: 'Cache AppleScript results and reuse connections',
        ollama: 'Pre-load models in memory and use connection pooling'
    };
    
    return tips[operationType] || 'Review and optimize the operation logic';
}

function logSlowOperation(metric) {
    if (!metric.withinTarget) {
        console.warn(`[PERFORMANCE] Slow ${metric.operationType}: ${metric.duration}ms (target: ${metric.target}ms)`);
    }
}

function getPerformanceReport() {
    const stats = getAllStats();
    const suggestions = getOptimizationSuggestions();
    
    let report = '=== Sunday Performance Report ===\n\n';
    
    for (const [operationType, stat] of Object.entries(stats)) {
        if (stat.count > 0) {
            report += `${operationType.toUpperCase()}:\n`;
            report += `  Operations: ${stat.count}\n`;
            report += `  Avg: ${stat.avg}ms\n`;
            report += `  Median: ${stat.median}ms\n`;
            report += `  P95: ${stat.p95}ms\n`;
            report += `  Target: ${stat.target}ms\n`;
            report += `  Within Target: ${stat.withinTarget}%\n\n`;
        }
    }
    
    if (suggestions.length > 0) {
        report += '=== Optimization Suggestions ===\n';
        suggestions.forEach(s => {
            report += `\n[${s.priority.toUpperCase()}] ${s.operationType}\n`;
            report += `  Issue: ${s.issue}\n`;
            report += `  Suggestion: ${s.suggestion}\n`;
        });
    } else {
        report += '\n✅ All operations are performing within targets!\n';
    }
    
    return report;
}

module.exports = {
    startTimer,
    endTimer,
    getStats,
    getAllStats,
    saveStatsToFile,
    getOptimizationSuggestions,
    logSlowOperation,
    getPerformanceReport,
    TARGETS
};
