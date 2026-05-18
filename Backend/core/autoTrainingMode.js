const fs = require('fs');
const path = require('path');
const actionLogger = require('../logs/actionLogger');

const TRAINING_PATH = path.join(__dirname, '..', 'memory', 'auto_training_lessons.json');
const MAX_LESSONS = 80;
const NOOP_PATTERNS = [
    /\bi (?:could not|couldn't|can't|cannot)\b/i,
    /\bunknown action\b/i,
    /\bnot sure\b/i,
    /\bi do not know\b/i,
    /\bplease repeat\b/i,
    /\bnothing happened\b/i,
    /\bfailed\b/i
];

function ensureDir(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function normalizeText(value = '') {
    return String(value || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function compactLessonKey(input = '', route = {}) {
    const normalized = normalizeText(input).split(/\s+/).slice(0, 10).join(' ');
    return `${route?.agent || 'unknown'}:${route?.intent || 'unknown'}:${normalized}`;
}

function classifyMistake({ input = '', result = {}, content = '', route = {}, error = '' } = {}) {
    const text = String(content || result?.finalResponse || result?.response || result?.message || result?.error || error || '');
    if (/\b(Ollama is not running|Ollama not available|local model.*not running)\b/i.test(text)) {
        return null;
    }
    const actionType = result?.action?.type || result?.result?.action?.type || '';
    const failed = result?.success === false || Boolean(error);
    const noContent = result?.success !== false && !text.trim();
    const noOp = NOOP_PATTERNS.some((pattern) => pattern.test(text));
    const unknownCommand = actionType === 'command' && /\b(open|close|play|install|download|send|create|fix|click|search)\b/i.test(input);
    const toolFailed = result?.result?.success === false || result?.error_code || result?.result?.error_code;

    if (failed || toolFailed) {
        return {
            kind: 'failure',
            severity: 'high',
            reason: String(result?.error || result?.result?.error || error || 'Task failed').slice(0, 220)
        };
    }
    if (unknownCommand) {
        return {
            kind: 'unknown_action',
            severity: 'medium',
            reason: 'Action fell through to a generic command instead of a structured capability.'
        };
    }
    if (noContent || noOp) {
        return {
            kind: 'low_value_reply',
            severity: 'medium',
            reason: text.slice(0, 220) || 'No useful answer was produced.'
        };
    }

    return null;
}

function buildLesson({ input = '', route = {}, mistake = {} } = {}) {
    const normalized = normalizeText(input);
    let nextTime = 'Verify the action path, give a concrete next step, and avoid generic fallback wording.';

    if (/\b(close|quit)\b/.test(normalized)) {
        nextTime = 'Prefer structured close commands for apps, browser tabs, windows, files, and folders before falling back.';
    } else if (/\b(play|pause|music|song|track)\b/.test(normalized)) {
        nextTime = 'Prefer Apple Music for music commands, then clearly report whether playback or search opened.';
    } else if (/\b(download|install|app store)\b/.test(normalized)) {
        nextTime = 'Open App Store search safely, then ask before install, purchase, account, or password actions.';
    } else if (/\b(screen|this|here|error|click|summarize)\b/.test(normalized)) {
        nextTime = 'Use active screen context first, redact private data, and ask for a precise click target when needed.';
    } else if (/\b(who|what|his|her|that|it)\b/.test(normalized)) {
        nextTime = 'Resolve pronouns from the active chat before using long-term personal memory.';
    }

    return {
        lessonId: `lesson_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        key: compactLessonKey(input, route),
        input: String(input || '').slice(0, 500),
        route: {
            agent: route?.agent || null,
            intent: route?.intent || null
        },
        kind: mistake.kind,
        severity: mistake.severity,
        reason: mistake.reason,
        nextTime,
        hits: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
}

class AutoTrainingMode {
    constructor() {
        this.lessons = [];
        this.loaded = false;
    }

    load() {
        if (this.loaded) {
            return;
        }
        this.loaded = true;
        try {
            const parsed = JSON.parse(fs.readFileSync(TRAINING_PATH, 'utf8'));
            this.lessons = Array.isArray(parsed.lessons) ? parsed.lessons : [];
        } catch {
            this.lessons = [];
        }
    }

    save() {
        ensureDir(TRAINING_PATH);
        fs.writeFileSync(TRAINING_PATH, JSON.stringify({
            updatedAt: new Date().toISOString(),
            lessons: this.lessons.slice(-MAX_LESSONS)
        }, null, 2));
    }

    observeOutcome({ input = '', route = {}, result = {}, content = '', error = '' } = {}) {
        this.load();
        const mistake = classifyMistake({ input, route, result, content, error });
        if (!mistake) {
            return null;
        }

        const key = compactLessonKey(input, route);
        const existing = this.lessons.find((lesson) => lesson.key === key);
        const lesson = existing || buildLesson({ input, route, mistake });
        if (existing) {
            lesson.hits = Number(lesson.hits || 1) + 1;
            lesson.reason = mistake.reason || lesson.reason;
            lesson.updatedAt = new Date().toISOString();
        } else {
            this.lessons.push(lesson);
        }

        this.lessons = this.lessons
            .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
            .slice(-MAX_LESSONS);
        this.save();

        actionLogger.logAction('auto_training_lesson_recorded', {
            kind: lesson.kind,
            agent: lesson.route.agent,
            intent: lesson.route.intent,
            hits: lesson.hits
        }, 'success');

        return lesson;
    }

    getRelevantLessons(input = '', route = {}, limit = 5) {
        this.load();
        const normalizedInput = normalizeText(input);
        const tokens = new Set(normalizedInput.split(/\s+/).filter((token) => token.length > 2));
        const scored = this.lessons.map((lesson) => {
            const lessonText = normalizeText(`${lesson.input} ${lesson.nextTime}`);
            let score = 0;
            for (const token of tokens) {
                if (lessonText.includes(token)) score += 1;
            }
            if (route?.agent && lesson.route?.agent === route.agent) score += 2;
            if (route?.intent && lesson.route?.intent === route.intent) score += 2;
            score += Math.min(Number(lesson.hits || 1), 5) * 0.2;
            return { lesson, score };
        });

        return scored
            .filter((item) => item.score > 0)
            .sort((a, b) => b.score - a.score || String(b.lesson.updatedAt).localeCompare(String(a.lesson.updatedAt)))
            .slice(0, limit)
            .map((item) => item.lesson);
    }

    getPromptLessons(input = '', route = {}, limit = 5) {
        const lessons = this.getRelevantLessons(input, route, limit);
        if (!lessons.length) {
            return '';
        }

        return lessons
            .map((lesson) => `- Previous ${lesson.kind}: ${lesson.nextTime}`)
            .join('\n');
    }

    getStatus() {
        this.load();
        return {
            active: true,
            path: TRAINING_PATH,
            lessonCount: this.lessons.length,
            recentLessons: this.lessons.slice(-8).reverse()
        };
    }

    resetForTests() {
        this.lessons = [];
        this.loaded = true;
    }
}

module.exports = new AutoTrainingMode();
module.exports.classifyMistake = classifyMistake;
module.exports.buildLesson = buildLesson;
