// Brain Router - Intelligently routes requests to the optimal processing engine
const { exec } = require('child_process');
const actionLogger = require('../logs/actionLogger');
const ollamaClient = require('../ollamaClient');
const mathTool = require('../tools/mathTool');
const screenTool = require('../tools/screenTool');
const webSearchTool = require('../tools/webSearchTool');
const browserTool = require('../tools/browserTool');
const voiceTool = require('../tools/voiceTool');
const modelProfileManager = require('./modelProfileManager');

// Request type detection patterns
// Common typo corrections applied before pattern matching
function applyTypoCorrections(rawText) {
    if (rawText === null || rawText === undefined) return '';
    let text = String(rawText);

    // Normalize diacritics (e.g. opeñ -> open, plëase -> please)
    text = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    // Strip ASR hesitations / noise (e.g. "open-- wait no-- uh, safari" -> "open safari")
    // Replace trailing dashes after words with just the word + space
    text = text.replace(/\b(\w+)-{2,}\s*/g, '$1 ');
    // Clean up any remaining isolated dashes
    text = text.replace(/\s+-{2,}\s*/g, ' ');
    // Strip common ASR filler words that break action+target pairing
    text = text.replace(/\b(wait|no|uh|um|like|you know|actually|hmm|err|ah)\b\s*[.,]?/gi, ' ');
    text = text.replace(/\s{2,}/g, ' ').trim();

    const typoMap = {
        'opne': 'open', 'oen': 'open', 'oepn': 'open',
        'lauch': 'launch', 'lanch': 'launch', 'luanch': 'launch',
        'clsoe': 'close', 'colse': 'close',
        'wirte': 'write', 'wrtie': 'write', 'wriet': 'write',
        'sned': 'send', 'sedn': 'send', 'snde': 'send',
        'remindme': 'remind me', 'reminde': 'remind',
        'calulate': 'calculate', 'calcualte': 'calculate', 'caculate': 'calculate', 'calc': 'calculate',
        'gogle': 'google', 'googel': 'google', 'googe': 'google',
        'screensht': 'screenshot', 'screnshot': 'screenshot', 'screenshoot': 'screenshot',
        'bugg': 'bug', 'biug': 'bug',
        'serach': 'search', 'saerch': 'search', 'searhc': 'search',
        'delet': 'delete', 'deleet': 'delete',
        'transcibe': 'transcribe', 'trascribe': 'transcribe',
        'chorme': 'chrome', 'pyhton': 'python', 'msg': 'message', 'plz': 'please'
    };

    let corrected = text;
    for (const [typo, fix] of Object.entries(typoMap)) {
        corrected = corrected.replace(new RegExp(`\\b${typo}\\b`, 'gi'), fix);
    }
    return corrected;
}

const requestPatterns = {
    coding: [
        /^(code|coding)$/i,
        /\b(coding|programming|function|class|debug|fix\s+bug|syntax|error|compile|test)\b/i,
        /\b(javascript|python|java|react|node|html|css|api|database|sql|git)\b/i,
        /\b(create\s+(component|file|project|app|website|api))\b/i,
        /\b(write\s+(?:some\s+)?(code|function|script|program))\b/i,
        /\bwrite\s+(?:me\s+)?(?:a\s+)?(?:some\s+)?(script|program|function|code)\b/i,
        /\b(code|build)\s+(?:a\s+|an?\s+)?(app|api|component|module|feature|tool|system|server|client|backend|frontend)\b/i,
        /\bfix\s+(?:the\s+|this\s+|my\s+)?(?:bug|error|issue|crash)\b/i,
        /\bhelp\s+(?:me\s+)?(?:fix|debug|write|code)\b/i,
        /\b(fix|debug|write)\s+(?:this|that|the|my|some|a|an)?\s*(?:code|script|function|program)\b/i
    ],
    math: [
        /\b(calculate|solve|compute|math|equation|formula|derivative|integral|matrix|probability)\b/i,
        /\b(\d+\s*[\+\-\*\/\^]\s*\d+|x\s*[\+\-\*\/\^]\s*\d+|\d+\s*[\+\-\*\/\^]\s*x)\b/,
        /\b(square root|power|factorial|logarithm|trigonometr)\b/i,
        /\b(convert)\s+\d+\s+\w+\s+to\s+\w+/i
    ],
    file: [
        /\b(open|close|create|delete|edit|rename|move|copy|save)\s+(?:a\s+)?(?:new\s+)?(?:the\s+)?(file|folder|directory|note|document)\b/i,
        /\b(read|write)\s+(?:the\s+)?(?:a\s+)?(file|note|document)\b/i,
        /\b(delete|remove|trash)\s+(?:the\s+)?(?:a\s+)?\w+\.(pdf|txt|doc|docx|md|csv|json|xlsx|zip)\b/i
    ],
    macControl: [
        /^open$/i,
        /\b(open|close|quit|launch|fire\s+up|start\s+up)\s+(app|application|program|safari|chrome|finder|terminal)\b/i,
        /\b(bring up|pull up|show me|hide|minimize)\b/i,
        /\b(show my downloads|find my notes|show downloads)\b/i,
        /\b(open\s+(website|url|link)|browse|visit)\b/i,
        /\bopen\s+(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}\b/i,
        /\b(?:open\s+)?(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)(?:\s+and)?\s+search(?:\s+for)?\s+.+/i,
        /\bsearch\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\s+for\s+.+/i,
        /\bsearch\s+for\s+.+\s+on\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i,
        /\b(play|pause|resume|continue|next|skip|previous)\b[\s\S]{0,40}\b(music|song|track|apple music|player)\b/i,
        /\b(download|install|get)\s+.+\s+(from|on|in)\s+(the\s+)?app\s+store\b/i,
        /\bapp\s+store\b[\s\S]{0,30}\b(download|install|get|search)\b/i,
        /\b(ask|open|use|search)\s+(chat\s*gpt|chatgpt)\b/i,
        /\b(volume|brightness|display|notification)\b/i,
        /\b(fire\s+up|start\s+up)\s+\w+/i
    ],
    webSearch: [
        /^search$/i,
        /\b(google|look up|who is|when was|where is|weather|price|stock)\b/i,
        /\b(latest|current|today|now|recent)\s+(news|weather|price|stock)\b/i,
        /\bsearch\s+(?:the\s+)?(?:web|internet|online)\b/i
    ],
    screen: [
        /\b(look at|see|read|what's on|what is on|check|analyze)\s+(my\s+)?screen\b/i,
        /\b(look at|see|read|what'?s|what is|check|analyze)\s+(?:on\s+)?(?:my\s+)?mac(?:'s)?\s+screen\b/i,
        /\b(screenshot|take\s+a\s+screenshot|screen\s+capture)\b/i,
        /\bread\s+(?:my\s+)?screen\b/i,
        /\b(what is happening here|what's happening here|what is going on|what's going on)\b/i,
        /\b(fix this error|fix this|debug this|what should i do next|summarize this page|summarize this|click that|press that)\b/i
    ],
    browser: [
        /\b(open|visit|browse|navigate)\s+(website|url|link|page)\b/i,
        /\b(click|type|fill|submit)\s+(button|form|input|field)\b/i,
        /\b(automate|scrape|crawl)\s+(web|browser|site)\b/i
    ],
    voice: [
        /\b(speak|say|listen|record|transcribe)\s+(this|the|my|that|out loud)\b/i,
        /\b(audio|microphone|speech|dictate)\b/i,
        /\btranscribe\b/i
    ],
    messaging: [
        /\b(send|write|draft)\s+(?:an?\s+)?(message|email|imessage|text|sms|whatsapp)\b/i,
        /\b(message|text|whatsapp)\s+.+\s+\b(on|via)\s+(imessage|whatsapp)\b/i,
        /\b(create|add|set|put|schedule)\s+(?:an?\s+)?(reminder|calendar|event|alarm)\b/i,
        /\b(remind me)\b/i,
        /\b(write|draft|compose)\s+(?:an?\s+)?(mail|email)\b/i
    ],
    website: [
        /\b(build|create|make|design)\s+(website|webpage|landing page|portfolio|site)\b/i,
        /\b(lovable|website builder)\b/i
    ],
    presentation: [
        /\b(create|make|build|generate|design)\s+(?:a\s+)?(?:new\s+)?(presentation|slide\s*deck|pitch\s*deck|slide|slides|ppt)\b/i,
        /\b(presentation|slide\s*deck|pitch\s*deck)\s+(on|about|for)\b/i,
        /\b(powerpoint|keynote|slides)\b/i
    ]
};

// Language detection patterns
const languagePatterns = {
    hindi: /[\u0900-\u097F]/, // Devanagari script
    hinglish: /\b(kya|kaise|kahan|kyun|hai|hain|ho|please|bhai|yaar|bro|dude)\b/i
};

const responseModePatterns = {
    workflow: /\b(step by step|workflow|plan|roadmap|build|create|develop|set up|configure)\b/i,
    coding: /\b(code|debug|fix|function|class|react|node|javascript|python|api|sql|build)\b/i,
    fast: /^\s*(hi|hello|hey|thanks|thank you|ok|okay)\b[!. ]*$/i,
    deep: /\b(explain|compare|analyze|architecture|design|tradeoff|why|how does|strategy)\b/i,
    aboutTopic: /\b(tell me about|talk about|describe|discuss)\b/i
};

function isWebsiteWorkflowRequest(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    return /\b(build|create|make|design|develop)\b/.test(normalized)
        && /\b(website|web site|webpage|web page|landing page|portfolio|site)\b/.test(normalized);
}

function isFastFactualPrompt(text) {
    const normalized = String(text || '').trim().toLowerCase();
    if (!normalized || normalized.length > 90) {
        return false;
    }

    if (responseModePatterns.deep.test(normalized)) {
        return false;
    }

    // "tell me about X" → standard (conversational), not fast
    if (responseModePatterns.aboutTopic.test(normalized)) {
        return false;
    }

    return /^(who|what|where|when|which|whats|what's|name)\b/.test(normalized);
}

function isExplicitCodingRequest(text = '') {
    const normalized = String(text || '');
    return requestPatterns.coding.some((pattern) => pattern.test(normalized))
        && /\b(javascript|python|java|react|node|html|css|api|database|sql|git|code|function|class|script|program|bug|compile|test|syntax)\b/i.test(normalized);
}

function detectRequestType(rawText) {
    // Apply typo corrections before pattern matching
    const text = applyTypoCorrections(rawText);

    // Priority 1: Website (most specific multi-keyword check)
    if (isWebsiteWorkflowRequest(text)) {
        return 'website';
    }

    // Priority 2: Messaging (before macControl to avoid "send" overlap)
    if (requestPatterns.messaging.some((pattern) => pattern.test(text))) {
        return 'messaging';
    }

    // Priority 3: Presentation (before coding — "create" overlaps)
    if (requestPatterns.presentation.some((pattern) => pattern.test(text))) {
        return 'presentation';
    }

    // Priority 4: Explicit coding/debug requests before broad "debug this" screen phrasing.
    if (isExplicitCodingRequest(text)) {
        return 'coding';
    }

    // Priority 4: Screen (before macControl — "screen" keyword overlaps)
    if (requestPatterns.screen.some((pattern) => pattern.test(text))) {
        return 'screen';
    }

    // Priority 5: File (before macControl — "open/create" overlaps)
    if (requestPatterns.file.some((pattern) => pattern.test(text))) {
        return 'file';
    }

    // Priority 6: Math (before webSearch — "what is the square root" should be math)
    if (requestPatterns.math.some((pattern) => pattern.test(text))) {
        return 'math';
    }

    // Priority 7: Mac URL+search combos ("open google.com and search for X")
    const macUrlSearchPatterns = [
        /\b(?:open\s+)?(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)(?:\s+and)?\s+search(?:\s+for)?\s+.+/i,
        /\bsearch\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\s+for\s+.+/i,
        /\bsearch\s+for\s+.+\s+on\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i
    ];
    if (macUrlSearchPatterns.some((p) => p.test(text))) {
        return 'macControl';
    }

    if (
        /\b(play|pause|resume|continue|next|skip|previous)\b[\s\S]{0,40}\b(music|song|track|apple music|player)\b/i.test(text) ||
        /\b(download|install|get)\s+.+\s+(from|on|in)\s+(the\s+)?app\s+store\b/i.test(text) ||
        /\bapp\s+store\b[\s\S]{0,30}\b(download|install|get|search)\b/i.test(text) ||
        /\b(ask|open|use|search)\s+(chat\s*gpt|chatgpt)\b/i.test(text)
    ) {
        return 'macControl';
    }

    // Priority 8: Web search (general)
    if (requestPatterns.webSearch.some((pattern) => pattern.test(text))) {
        return 'webSearch';
    }

    // Priority 9: Remaining types via first-match loop
    const orderedTypes = ['coding', 'math', 'macControl', 'voice', 'browser'];
    for (const type of orderedTypes) {
        const patterns = requestPatterns[type];
        if (patterns && patterns.some((pattern) => pattern.test(text))) {
            return type;
        }
    }

    return 'general';
}

function detectLanguage(text) {
    const safeText = String(text || '');
    if (languagePatterns.hindi.test(safeText)) {
        return 'hindi';
    }
    if (languagePatterns.hinglish.test(safeText)) {
        return 'hinglish';
    }
    return 'english';
}

function detectResponseMode(text) {
    const safeText = String(text || '');
    if (responseModePatterns.workflow.test(safeText)) {
        return 'workflow';
    }
    if (responseModePatterns.coding.test(safeText)) {
        return 'coding';
    }
    if (responseModePatterns.fast.test(safeText)) {
        return 'fast';
    }
    if (isFastFactualPrompt(safeText)) {
        return 'fast';
    }
    if (safeText.trim().length > 120 || responseModePatterns.deep.test(safeText)) {
        return 'deep';
    }
    return 'standard';
}

function checkOllamaAvailable() {
    return new Promise((resolve) => {
        exec('which ollama', (error) => {
            if (error) {
                resolve(false);
            } else {
                exec('ollama list', (err, stdout) => {
                    if (err) {
                        resolve(false);
                    } else {
                        resolve(stdout.trim().length > 0);
                    }
                });
            }
        });
    });
}

function checkOllamaModel(modelName) {
    return new Promise((resolve) => {
        exec(`ollama list`, (error, stdout) => {
            if (error) {
                resolve(false);
            } else {
                const models = stdout.toLowerCase();
                resolve(models.includes(modelName.toLowerCase()));
            }
        });
    });
}

async function routeRequest(request, context = {}) {
    const requestType = detectRequestType(request);
    const language = detectLanguage(request);
    const responseMode = detectResponseMode(request);
    const ollamaAvailable = await checkOllamaAvailable();

    actionLogger.logAction('brain_router', {
        requestType,
        language,
        responseMode,
        ollamaAvailable,
        requestPreview: request.substring(0, 100)
    }, 'pending');

    const modelSelection = await modelProfileManager.getSelectionForRequest({
        intent: requestType === 'coding' ? 'coding' : 'chat',
        responseMode
    });

    let route = {
        engine: 'ollama',
        model: modelSelection.preferredModel || 'gemma3:4b',
        reason: 'Default local model',
        language: 'english',
        requestType,
        responseMode
    };

    // Handle language
    if (language === 'hindi' || language === 'hinglish') {
        route.language = language;
        route.languageInstruction = 'User is speaking Hindi/Hinglish. Understand the input, but reply ONLY in English.';
    }

    // Route based on request type
    switch (requestType) {
        case 'coding':
            if (ollamaAvailable) {
                const model = modelSelection.preferredModel || await ollamaClient.getBestModelForTask('coding');
                if (model) {
                    route.model = model;
                    route.reason = `Local coding model selected from ${modelSelection.profileSource} profile`;
                } else {
                    route.model = 'gemma3:4b';
                    route.reason = 'Using general model for coding';
                }
            } else {
                route.reason = 'Ollama not available - please start Ollama';
            }
            break;

        case 'math':
            route.engine = 'math';
            route.model = 'symPy';
            route.tool = 'mathTool';
            route.reason = 'Math calculations use SymPy (Python)';
            break;

        case 'file':
            route.engine = 'tools';
            route.model = 'file-tools';
            route.reason = 'File operations use structured tools';
            break;

        case 'macControl':
            route.engine = 'tools';
            route.model = 'applescript';
            route.reason = 'Mac control uses AppleScript/shell tools';
            break;

        case 'webSearch':
            route.engine = 'websearch';
            route.model = 'duckduckgo';
            route.tool = 'webSearchTool';
            route.reason = 'Web search uses DuckDuckGo (free, no API key)';
            break;

        case 'screen':
            route.engine = 'screen';
            route.model = 'applescript';
            route.tool = 'screenTool';
            route.reason = 'Screen capture and analysis uses AppleScript';
            break;

        case 'browser':
            route.engine = 'browser';
            route.model = 'playwright';
            route.tool = 'browserTool';
            route.reason = 'Browser automation uses Playwright for web interaction and AppleScript for app control';
            break;

        case 'voice':
            route.engine = 'voice';
            route.model = 'whisper-cpp';
            route.tool = 'voiceTool';
            route.reason = 'Voice system uses Whisper.cpp for transcription and macOS TTS for synthesis';
            break;

        case 'messaging':
            route.engine = 'tools';
            route.model = 'communication-tools';
            route.reason = 'Messaging requires confirmation and tools';
            break;

        case 'website':
            route.engine = 'workflow';
            route.model = 'website-builder';
            route.reason = 'Website building uses dedicated workflow';
            break;

        case 'presentation':
            route.engine = 'workflow';
            route.model = 'presentation-builder';
            route.reason = 'Presentation building uses dedicated workflow';
            break;

        case 'general':
        default:
            if (ollamaAvailable) {
                route.model = modelSelection.preferredModel || 'gemma3:4b';
                route.reason = `Local general model selected from ${modelSelection.profileSource} profile`;
            } else {
                route.reason = 'Ollama not available - please start Ollama';
            }
            break;
    }

    actionLogger.logAction('brain_router', { route }, 'success');
    return route;
}

function getRouterStatus() {
    return new Promise(async (resolve) => {
        const ollamaAvailable = await checkOllamaAvailable();
        const profile = await modelProfileManager.getActiveProfile();
        let availableModels = [];

        if (ollamaAvailable) {
            exec('ollama list', (error, stdout) => {
                if (!error) {
                    availableModels = stdout.trim().split('\n')
                        .filter(line => line && !line.includes('NAME'))
                        .map(line => line.split(/\s+/)[0]);
                }

                resolve({
                    ollamaAvailable,
                    availableModels,
                    routerActive: true,
                    modelProfile: profile.selections,
                    machineTier: profile.machine?.tier || 'default'
                });
            });
        } else {
            resolve({
                ollamaAvailable: false,
                availableModels: [],
                routerActive: true,
                modelProfile: profile.selections,
                machineTier: profile.machine?.tier || 'default'
            });
        }
    });
}

module.exports = {
    routeRequest,
    detectRequestType,
    detectLanguage,
    detectResponseMode,
    checkOllamaAvailable,
    checkOllamaModel,
    getRouterStatus
};
