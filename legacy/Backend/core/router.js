// Router - Agent selection and routing logic
const actionLogger = require('../logs/actionLogger');
const modelProfileManager = require('./modelProfileManager');
const shadowEvaluator = require('./shadowEvaluator');

// Intent detection patterns
const intentPatterns = {
    chat: [
        /\b(hi|hello|hey|how are you|what's up|good morning|good evening)\b/i,
        /\b(tell me about|explain|describe|what is|who is|when was|where is)\b/i,
        /\b(think|consider|opinion|belief|feel)\b/i
    ],
    math: [
        /\b(calculate|solve|compute|convert|percentage|percent|equation)\b/i,
        /\b\d+(?:\.\d+)?\s*(?:percent|%)\s+of\s+\d+(?:\.\d+)?\b/i,
        /\b\d+(?:\.\d+)?\s+(?:out of|\/)\s+\d+(?:\.\d+)?\b/i
    ],
    screen: [
        /\b(what am i looking at|what's on my screen|what is on my screen|read my screen|look at my screen|analyze my screen)\b/i,
        /\b(what'?s|what is|read|look at|analyze|check)\s+(?:on\s+)?(?:my\s+)?mac(?:'s)?\s+screen\b/i,
        /\b(what is happening here|what's happening here|what is going on|what's going on)\b/i,
        /\b(fix this error|fix this|debug this|what should i do next|summarize this page|summarize this|click that|press that)\b/i
    ],
    coding: [
        /\b(code|coding|programming|function|class|debug|fix bug|syntax|error|compile|build|test)\b/i,
        /\b(javascript|python|java|react|node|html|css|api|database|sql|git)\b/i,
        /\b(create\s+(component|file|project|app|website|api))\b/i,
        /\b(write\s+(code|function|script|program))\b/i,
        /\b(create|make|generate|build|write)\s+((a|an)\s+)?(calculator|script|program|component|class|module|service|function|algorithm|snippet|library management system|management system|exception handling|linked list|stack|queue|rest api|login system|crud app)\b/i
    ],
    multiStep: [
        /\b(build|create|make|develop)\s+(website|webpage|app|application|project|system)\b/i,
        /\b(build|create|make|generate)\s+((a|an)\s+)?(presentation|slide|slides|deck|pitch deck|pitch)\b/i,
        /\b(set up|configure|install|deploy)\b/i,
        /\b(step\s+by\s+step|workflow|process|pipeline)\b/i
    ],
    macControl: [
        /\b(open|close|quit|launch)\s+(app|application|program|safari|chrome|finder|terminal)\b/i,
        /\b(bring up|pull up|show me|hide|minimize)\b/i,
        /\b(show my downloads|find my notes|show downloads)\b/i,
        /^\s*(open|launch|start)\s+[a-z0-9][a-z0-9 ._'-]*$/i,
        /^\s*(close|quit)\s+[a-z0-9][a-z0-9 ._'-]*$/i,
        /^\s*(delete|remove|uninstall|trash)\s+(?:app|application|program)?\s*[a-z0-9][a-z0-9 ._'-]*$/i,
        /\b(list|show|what are)\b[\s\S]{0,20}\b(running apps|open apps|running applications)\b/i,
        /\b(list|show)\b[\s\S]{0,20}\b(installed apps|installed applications|all apps|all applications)\b/i,
        /\bwhat apps do i have\b/i,
        /\bwhich apps are installed\b/i,
        /\b(open\s+(website|url|link)|browse|visit)\b/i,
        /\b(open|launch|visit|browse|go\s+to|navigate(?:\s+to)?)\s+(https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)\b/i,
        /\b(?:open\s+)?(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)(?:\s+and)?\s+search(?:\s+for)?\s+.+/i,
        /\bsearch\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia|the web|web|browser)\s+for\s+.+/i,
        /\bsearch\s+.+\s+on\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i,
        /\bsearch\s+for\s+.+\s+on\s+(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}|youtube|google|github|wikipedia)\b/i,
        /\b(close|quit)\s+((this|current)\s+)?(website|url|link|tab|page|site|browser)\b/i,
        /\b(close|quit)\s+(https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)\b/i,
        /\b(safari|chrome|browser)\b[\s\S]{0,40}\b(open|launch|visit|browse|go\s+to|navigate(?:\s+to)?)\b/i,
        /\b(safari|chrome|browser)\b[\s\S]{0,40}\b(close|quit)\b/i,
        /\b(play|pause|resume|continue|next|skip|previous)\b[\s\S]{0,40}\b(music|song|track|apple music|player)\b/i,
        /\b(download|install|get)\s+.+\s+(from|on|in)\s+(the\s+)?app\s+store\b/i,
        /\bapp\s+store\b[\s\S]{0,30}\b(download|install|get|search)\b/i,
        /\b(ask|open|use|search)\s+(chat\s*gpt|chatgpt)\b/i,
        /\b(volume|brightness|display|notification)\b/i
    ],
    memory: [
        /\b(remember|recall|what did i|learn|forget|save)\b/i,
        /\b(my\s+(preference|fact|information|data))\b/i,
        /\bwhat do you (know|remember) about me\b/i,
        /\bwhat do you know about\b[\s\S]{0,20}\bme\b/i,
        /\btell me about me\b/i,
        /\bwho am i to you\b/i
    ],
    communication: [
        /\b(send|write|draft)\s+(?:an?\s+)?(message|email|imessage|text|sms|whatsapp)\b/i,
        /\b(message|text|whatsapp)\s+.+\s+\b(on|via)\s+(imessage|whatsapp)\b/i,
        /\b(create|add|set|put|schedule)\s+(?:an?\s+)?(reminder|calendar|event|alarm)\b/i,
        /\b(remind me)\b/i,
        /\b(write|draft|compose)\s+(?:an?\s+)?(mail|email)\b/i
    ]
};

const responseModePatterns = {
    workflow: [
        /\b(step by step|workflow|plan|roadmap|build|create|develop|set up|configure)\b/i
    ],
    coding: [
        /\b(code|debug|fix|function|class|react|node|javascript|python|api|sql|build)\b/i
    ],
    deep: [
        /\b(explain|compare|analyze|architecture|design|tradeoff|why|how does|strategy)\b/i
    ],
    fast: [
        /^\s*(hi|hello|hey|yo|thanks|thank you|ok|okay)\b[!. ]*$/i,
        /^\s*(what time|status|ping)\b/i
    ]
};
const COMPACT_WEBSITE_KEYWORDS = 'youtube|gmail|github|chatgpt|google|reddit|instagram|facebook|linkedin|openai|stackoverflow|stack\\s*overflow|netflix|notion|claude|amazon|figma|twitter|x';
const COMPOUND_ACTION_STARTERS = '(?:set|create|add|put|schedule|write|draft|send|open|close|search|remind|launch|quit|delete|remove|uninstall)';

function isWebsiteWorkflowRequest(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    return /\b(build|create|make|design|develop)\b/.test(normalized)
        && /\b(website|web site|webpage|web page|landing page|portfolio|site)\b/.test(normalized);
}

function isPresentationWorkflowRequest(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    return /\b(build|create|make|generate)\b/.test(normalized)
        && /\b(presentation|slide|slides|deck|pitch deck|pitch)\b/.test(normalized);
}

function isExplicitCodingRequest(text = '') {
    const normalized = String(text || '');
    return intentPatterns.coding.some((pattern) => pattern.test(normalized))
        && /\b(javascript|python|java|react|node|html|css|api|database|sql|git|code|function|class|script|program|bug|compile|test|syntax)\b/i.test(normalized);
}

function normalizeIntentInput(text = '') {
    return String(text)
        .trim()
        .replace(
            /^(open|close|quit|launch|start|visit|browse|goto|go\s*to|navigate(?:\s*to)?)(https?:\/\/|www\.|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/i,
            '$1 $2'
        )
        .replace(
            new RegExp(`^(open|close|quit|launch|start|visit|browse)(${COMPACT_WEBSITE_KEYWORDS})\\b`, 'i'),
            '$1 $2'
        )
        .replace(
            /^(close|quit)(this|current)(tab|page|website|site|browser)\b/i,
            '$1 $2 $3'
        );
}

function splitCompoundClauses(text = '') {
    const protectedText = String(text || '')
        .replace(/\band search for\b/gi, '__SUNDAY_AND_SEARCH_FOR__')
        .replace(/\band go to\b/gi, '__SUNDAY_AND_GO_TO__');

    return protectedText
        .split(new RegExp(`\\s*,\\s*|\\s+\\bthen\\b\\s+|\\s+\\band\\s+(?=${COMPOUND_ACTION_STARTERS}\\b)`, 'i'))
        .map((segment) =>
            segment
                .replace(/__SUNDAY_AND_SEARCH_FOR__/g, 'and search for')
                .replace(/__SUNDAY_AND_GO_TO__/g, 'and go to')
                .trim()
        )
        .filter(Boolean);
}

function isCompoundAutomationRequest(text = '') {
    const clauses = splitCompoundClauses(text);
    if (clauses.length < 2) {
        return false;
    }

    const actionableClauses = clauses.filter((clause) =>
        /^(?:then\s+|and\s+)?(set|create|add|put|schedule|write|draft|send|open|close|search|remind|launch|quit|delete|remove|uninstall)\b/i.test(clause)
    );

    return actionableClauses.length >= 2;
}

function detectIntent(text) {
    const normalizedText = normalizeIntentInput(text);
    if (/^\s*(remember|learn|save)\b/i.test(normalizedText)) {
        return 'memory';
    }

    if (/\bwhat do you (know|remember) about me\b/i.test(normalizedText)
        || /\bwhat do you know about\b[\s\S]{0,20}\bme\b/i.test(normalizedText)
        || /\btell me about me\b/i.test(normalizedText)
        || /\bwho am i to you\b/i.test(normalizedText)) {
        return 'memory';
    }

    if (isWebsiteWorkflowRequest(normalizedText)) {
        return 'multiStep';
    }

    if (isCompoundAutomationRequest(normalizedText)) {
        return 'multiStep';
    }

    if (isExplicitCodingRequest(normalizedText)) {
        return 'coding';
    }

    if (intentPatterns.screen.some((pattern) => pattern.test(normalizedText))) {
        return 'screen';
    }

    if (
        /\b(play|pause|resume|continue|next|skip|previous)\b[\s\S]{0,40}\b(music|song|track|apple music|player)\b/i.test(normalizedText) ||
        /\b(download|install|get)\s+.+\s+(from|on|in)\s+(the\s+)?app\s+store\b/i.test(normalizedText) ||
        /\bapp\s+store\b[\s\S]{0,30}\b(download|install|get|search)\b/i.test(normalizedText) ||
        /\b(ask|open|use|search)\s+(chat\s*gpt|chatgpt)\b/i.test(normalizedText)
    ) {
        return 'macControl';
    }

    if (intentPatterns.communication.some((pattern) => pattern.test(normalizedText))) {
        return 'communication';
    }

    const scores = {};

    for (const [intent, patterns] of Object.entries(intentPatterns)) {
        scores[intent] = 0;
        for (const pattern of patterns) {
            if (pattern.test(normalizedText)) {
                scores[intent]++;
            }
        }
    }

    if (/^\s*(open|launch|start|close|quit|delete|remove|uninstall|trash)\b/i.test(normalizedText)) {
        scores.macControl += 1;
    }

    // Find the intent with the highest score
    let maxScore = 0;
    let detectedIntent = 'chat';

    for (const [intent, score] of Object.entries(scores)) {
        if (score > maxScore) {
            maxScore = score;
            detectedIntent = intent;
        }
    }

    return detectedIntent;
}

function isFastFactualPrompt(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized || normalized.length > 90) {
        return false;
    }

    if (responseModePatterns.deep.some(pattern => pattern.test(normalized))) {
        return false;
    }

    return /^(who|what|where|when|which|whats|what's|tell me|name)\b/.test(normalized);
}

function isHighValueDeepPrompt(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    if (/\b(reason step by step|think step by step|think deeply|deeply analyze|deep analysis|architecture|system design|design strategy|reason carefully)\b/.test(normalized)) {
        return true;
    }

    return normalized.length > 180
        && /\b(explain|why|how does|how do|what are the pros|what are the cons|tradeoff|tradeoffs|strategy|analyze|analysis|compare)\b/.test(normalized);
}

function isCodingArtifactPrompt(text = '') {
    const normalized = String(text).trim().toLowerCase();
    if (!normalized) {
        return false;
    }

    if (!/^(write|create|make|generate|build)\b/.test(normalized)) {
        return false;
    }

    return /\b(code|function|script|program|component|class|api|server|file|app|algorithm|snippet|calculator|system|service|module|library|manager|crud|exception handling|linked list|stack|queue|login system|rest api)\b/.test(normalized)
        || /\b(javascript|typescript|python|java|react|node|html|css|sql|go|rust|swift|kotlin|php|ruby|c\+\+|cpp|c#|c language|c)\b/.test(normalized);
}

function detectResponseMode(text, context = {}) {
    if (context.responseMode) {
        return context.responseMode;
    }

    if (isCodingArtifactPrompt(text)) {
        return 'coding';
    }

    if (responseModePatterns.workflow.some(pattern => pattern.test(text))) {
        return 'workflow';
    }

    if (responseModePatterns.coding.some(pattern => pattern.test(text))) {
        return 'coding';
    }

    if (responseModePatterns.fast.some(pattern => pattern.test(text))) {
        return 'fast';
    }

    if (isFastFactualPrompt(text)) {
        return 'fast';
    }

    if (isHighValueDeepPrompt(text)) {
        return 'deep';
    }

    return 'standard';
}

async function routeToAgent(intent, context = {}) {
    actionLogger.logAction('router_route', { intent, context }, 'pending');

    const agentRoutes = {
        chat: 'nova',
        math: 'nova',
        screen: 'nova',
        coding: 'dex',
        multiStep: 'milo',
        macControl: 'rex',
        memory: 'nora',
        communication: 'ivy'
    };

    const agent = agentRoutes[intent] || 'nova';
    const responseMode = detectResponseMode(context.originalRequest || '', context);
    const modelSelection = await modelProfileManager.getSelectionForRequest({
        intent,
        responseMode
    });
    
    actionLogger.logAction('router_route', { intent, agent }, 'success');
    
    const routeDetails = {
        agent,
        intent,
        responseMode,
        modelRole: modelSelection.modelRole,
        preferredModel: modelSelection.preferredModel,
        fallbackModel: modelSelection.fallbackModel,
        machineTier: modelSelection.machine?.tier || 'default',
        profileSource: modelSelection.profileSource,
        confidence: 1.0,
        reason: isWebsiteWorkflowRequest(context.originalRequest || '')
            ? 'Website workflow routed to Milo for Atlas execution'
            : isPresentationWorkflowRequest(context.originalRequest || '')
                ? 'Presentation workflow routed to Milo for Prism execution'
                : `Intent "${intent}" routed to ${agent} agent`
    };

    // Log passive routing details
    if (context.taskId) {
        shadowEvaluator.recordEvent(context.taskId, 'router_route', { route: routeDetails });
    }

    return routeDetails;
}

async function routeRequest(request, context = {}) {
    const intent = detectIntent(request);
    const route = await routeToAgent(intent, {
        ...context,
        originalRequest: request
    });
    
    return {
        ...route,
        originalRequest: request,
        timestamp: new Date().toISOString()
    };
}

async function getRouterStatus() {
    const profile = await modelProfileManager.getActiveProfile();

    return {
        active: true,
        availableIntents: Object.keys(intentPatterns),
        availableResponseModes: ['fast', 'standard', 'deep', 'coding', 'workflow'],
        availableAgents: ['nova', 'dex', 'milo', 'rex', 'nora', 'ivy'],
        patterns: intentPatterns,
        modelProfile: profile.selections,
        machineTier: profile.machine?.tier || 'default'
    };
}

module.exports = {
    detectIntent,
    detectResponseMode,
    routeToAgent,
    routeRequest,
    getRouterStatus,
    splitCompoundClauses,
    isCompoundAutomationRequest,
    isPresentationWorkflowRequest
};
