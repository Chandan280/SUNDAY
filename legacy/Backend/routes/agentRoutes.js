// Agent Routes - API endpoints for agent interactions
const router = require('../core/router');
const novaAgent = require('../agents/nova');
const dexAgent = require('../agents/dex');
const miloAgent = require('../agents/milo');
const rexAgent = require('../agents/rex');
const noraAgent = require('../agents/nora');
const ivyAgent = require('../agents/ivy');
const actionLogger = require('../logs/actionLogger');
const memoryDb = require('../memory/db');
const progressStream = require('../core/progressStream');
const jarvisOrchestrator = require('../core/jarvisResponseOrchestrator');
const reliabilityOS = require('../core/reliabilityOS');
const shadowEvaluator = require('../core/shadowEvaluator');
const autoTrainingMode = require('../core/autoTrainingMode');

const STREAM_CONTRACT_VERSION = '2026-04-24.v2';
const LATENCY_POLICY = {
    first_answer_deadline_ms: 2000,
    completion_deadline_ms: 3000,
    verified_start_allowed: true
};
const STREAM_EVENTS = [
    'ack',
    'thinking',
    'task_progress',
    'tool_start',
    'tool_result',
    'partial_response',
    'task_complete',
    'task_error'
];
const STREAM_EVENT_SET = new Set(STREAM_EVENTS);

function normalizeStreamEvent(event) {
    return STREAM_EVENT_SET.has(event) ? event : 'task_progress';
}

function buildStreamPayload({ taskId, startTime, sequence, event, content = '', extra = {} }) {
    const normalizedEvent = normalizeStreamEvent(event);
    const safeContent = typeof content === 'string'
        ? content
        : content == null
            ? ''
            : JSON.stringify(content);

    return {
        task_id: taskId,
        event: normalizedEvent,
        content: safeContent,
        contract_version: STREAM_CONTRACT_VERSION,
        sequence,
        timestamp: new Date().toISOString(),
        latency_ms: Date.now() - startTime,
        ...extra
    };
}

function resolveLatencyClass(event, extra = {}) {
    if (typeof extra.latency_class === 'string' && extra.latency_class.trim()) {
        return extra.latency_class.trim();
    }

    switch (event) {
        case 'ack':
            return 'instant';
        case 'thinking':
        case 'task_progress':
            return 'fast';
        case 'tool_start':
        case 'tool_result':
            return 'background';
        case 'partial_response':
        case 'task_complete':
        case 'task_error':
            return 'streaming';
        default:
            return 'fast';
    }
}

function isMeaningfulStreamEvent(event, content = '', extra = {}) {
    if (extra.verified_start === true) {
        return true;
    }

    if (event === 'tool_start') {
        return true;
    }

    if (typeof content !== 'string' || !content.trim()) {
        return false;
    }

    return ['task_progress', 'tool_result', 'partial_response', 'task_complete', 'task_error'].includes(event);
}

function resolveDeadlineStatus(event, latencyMs, extra = {}) {
    if (typeof extra.deadline_status === 'string' && extra.deadline_status.trim()) {
        return extra.deadline_status.trim();
    }

    const completionEvents = new Set(['task_complete', 'task_error']);
    const budgetMs = completionEvents.has(event)
        ? LATENCY_POLICY.completion_deadline_ms
        : LATENCY_POLICY.first_answer_deadline_ms;

    return latencyMs <= budgetMs ? 'hit' : 'miss';
}

function getAgents() {
    return {
        nova: novaAgent,
        dex: dexAgent,
        milo: miloAgent,
        rex: rexAgent,
        nora: noraAgent,
        ivy: ivyAgent
    };
}

function generateTaskId() {
    return `task_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function previewForTerminal(value, limit = 140) {
    const text = typeof value === 'string'
        ? value
        : value == null
            ? ''
            : JSON.stringify(value);

    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.length <= limit) {
        return normalized;
    }

    return `${normalized.slice(0, limit - 3)}...`;
}

function logTerminalEvent(taskId, label, details = '') {
    const suffix = details ? ` ${details}` : '';
    console.log(`[SUNDAY ${taskId}] ${label}${suffix}`);
}

function getResultContent(result = {}) {
    if (typeof result.finalResponse === 'string' && result.finalResponse.trim()) {
        return result.finalResponse;
    }
    if (typeof result.response === 'string' && result.response.trim()) {
        return result.response;
    }
    if (typeof result.reply === 'string' && result.reply.trim()) {
        return result.reply;
    }
    if (typeof result.message === 'string' && result.message.trim()) {
        return result.message;
    }
    if (typeof result.summary === 'string' && result.summary.trim()) {
        return result.summary;
    }
    if (result.summary && typeof result.summary === 'object') {
        return 'Task completed successfully.';
    }
    return result.success ? 'Done.' : '';
}

function chooseAcknowledgementContent(input = '') {
    const normalized = String(input || '').trim().toLowerCase();
    const pickVariant = (options = []) => {
        const hash = normalized.split('').reduce((total, char) => total + char.charCodeAt(0), 0);
        return options[hash % options.length] || options[0] || 'Checking that.';
    };

    if (!normalized) {
        return 'Checking that.';
    }

    if (/\b(open|close|quit|launch|delete|remove|uninstall|trash|visit|browse|go to|navigate)\b/.test(normalized)) {
        return pickVariant(['On it.', 'I\'ll take care of that.', 'Handling that now.']);
    }

    if (/\b(code|function|script|program|component|class|api|database|bug|debug|fix|java|python|javascript|react|save it)\b/.test(normalized)) {
        return pickVariant(['Working on that.', 'Building that now.', 'I\'m on it.']);
    }

    return pickVariant(['Checking that.', 'Let me take a look.', 'I\'m on it.']);
}

function chooseThinkingContent(route = {}, agentName = '') {
    const normalizedAgent = String(agentName || route.agent || '').trim().toLowerCase();
    const intent = String(route.intent || '').trim().toLowerCase();

    if (normalizedAgent === 'dex' || intent === 'coding') {
        return "I'm building that now.";
    }

    if (normalizedAgent === 'rex' || intent === 'maccontrol') {
        return "I'm taking care of your Mac.";
    }

    if (normalizedAgent === 'nora' || intent === 'memory') {
        return "I'm checking what I remember.";
    }

    if (normalizedAgent === 'ivy' || intent === 'communication') {
        return "I'm getting that ready for you.";
    }

    if (normalizedAgent === 'milo' || intent === 'multistep') {
        return "I'm mapping out the steps.";
    }

    return "I'm taking a closer look.";
}

function splitIntoChunks(text, chunkSize = 420) {
    if (!text) {
        return [];
    }

    const chunks = [];
    for (let index = 0; index < text.length; index += chunkSize) {
        chunks.push(text.slice(index, index + chunkSize));
    }
    return chunks;
}

function normalizeDirectConversationInput(input = '') {
    return String(input || '')
        .trim()
        .toLowerCase()
        .replace(/\bsunday\b/g, '')
        .replace(/[!?.,]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function getDirectConversationReply(input = '') {
    const normalized = normalizeDirectConversationInput(input);

    if (!normalized) {
        return null;
    }

    const greetingPrefix = '(?:hi|hello|hey|yo|good morning|good afternoon|good evening)';
    const howAreYouPattern = "(?:how are you|how're you|how are you doing|how are you today|how r you|how are things|how is it going|how's it going|hows it going|what is up|what's up|whats up)";
    const greetingHowAreYou = new RegExp(`^(?:${greetingPrefix}\\s+)?${howAreYouPattern}$`);

    if (/^(hi|hello|hey|hey there|hello there|hi there)$/.test(normalized)) {
        return 'Hello. I am right here with you.';
    }

    if (/^(good morning)$/.test(normalized)) {
        return 'Good morning. I am here and ready for you.';
    }

    if (/^(good afternoon)$/.test(normalized)) {
        return 'Good afternoon. I am here and ready for you.';
    }

    if (/^(good evening)$/.test(normalized)) {
        return 'Good evening. I am here and ready for you.';
    }

    if (/^(good night)$/.test(normalized)) {
        return 'Good night. I will be here whenever you need me.';
    }

    if (greetingHowAreYou.test(normalized)) {
        return 'I am doing well and I am ready to help.';
    }

    if (/^(whats up|what's up|what are you doing|what are you up to)$/.test(normalized)) {
        return 'I am right here and ready for whatever you need.';
    }

    if (/^(thanks|thank you|many thanks|thank you so much|thanks so much)$/.test(normalized)) {
        return 'Always. I am here whenever you need me.';
    }

    if (/^(bye|goodbye|see you|see you later|talk to you later)$/.test(normalized)) {
        return 'See you soon. I will be right here when you come back.';
    }

    return null;
}

function isDirectMemorySummaryQuestion(input = '') {
    const normalized = normalizeDirectConversationInput(input);
    return /^(what do you know about me|what do you remember about me|tell me about me|who am i to you)$/.test(normalized);
}

function withTimeout(promise, timeoutMs, fallback) {
    return Promise.race([
        promise,
        new Promise(resolve => setTimeout(() => resolve(fallback), timeoutMs))
    ]);
}

function buildSmartMemorySummary(memory = {}) {
    const preferences = memory.preferences || {};
    const facts = Array.isArray(memory.facts) ? memory.facts : [];
    const getPreferenceValue = (key) => {
        const pref = preferences[key];
        if (!pref) {
            return null;
        }
        return pref && typeof pref === 'object' ? pref.value : pref;
    };

    const smartFacts = [];
    const userName = getPreferenceValue('name');
    const creator = getPreferenceValue('creator');
    if (userName) {
        smartFacts.push(`Your name is ${userName}.`);
    }
    if (creator) {
        smartFacts.push(creator === userName
            ? 'You created me, SUNDAY.'
            : `${creator} created me, SUNDAY.`);
    }

    Object.entries(preferences)
        .filter(([key]) => key.startsWith('favorite_'))
        .slice(0, 4)
        .forEach(([key, pref]) => {
            const value = pref && typeof pref === 'object' ? pref.value : pref;
            const label = key.replace(/^favorite_/, '').replace(/_/g, ' ');
            if (value) {
                smartFacts.push(`Your favorite ${label} is ${value}.`);
            }
        });

    facts
        .filter(Boolean)
        .slice(0, 3)
        .forEach((fact) => {
            const cleaned = String(fact).replace(/\s+/g, ' ').trim();
            if (cleaned) {
                smartFacts.push(cleaned);
            }
        });

    if (smartFacts.length > 0) {
        return `Here is what I know about you: ${smartFacts.join(' ')}`;
    }

    return 'I do not have any reliable personal memory saved about you yet.';
}

async function getDirectMemorySummaryReply(input = '') {
    if (!isDirectMemorySummaryQuestion(input)) {
        return null;
    }

    try {
        const memory = await withTimeout(memoryDb.getMemory(), 700, null);
        return buildSmartMemorySummary(memory || {});
    } catch (error) {
        return buildSmartMemorySummary({});
    }
}

async function getImmediateDirectReply(input = '') {
    return getDirectConversationReply(input) || await getDirectMemorySummaryReply(input);
}

function getAiPolicyForMode(mode) {
    const normalizedMode = (mode || '').toString().trim().toLowerCase();
    if (['research', 'web-assisted', 'web_assisted', 'optional-research'].includes(normalizedMode)) {
        return {
            purpose: 'optional_research',
            allowCloudFallback: true,
            localOnly: false
        };
    }

    return {
        purpose: 'core_chat',
        allowCloudFallback: false,
        localOnly: true
    };
}

function isHardQuestionForEscalation(input = '') {
    const text = String(input || '').trim().toLowerCase();
    if (!text || text.length < 80) {
        return false;
    }

    return text.length > 260
        || /\b(complex|hard|too hard|advanced|deeply|research|strategy|architecture|debug|fix this|explain fully|compare|derive|prove|root cause)\b/.test(text);
}

function isLowValueOutcome(result = {}, content = '') {
    const text = String(content || result.finalResponse || result.response || result.message || result.error || '').trim();
    if (/\b(Ollama is not running|Ollama not available|local model.*not running)\b/i.test(text)) {
        return false;
    }
    if (result.success === false) {
        return true;
    }
    if (!text) {
        return true;
    }
    return /\b(i could not|i couldn't|can't help|cannot help|unknown action|not sure|please repeat|failed)\b/i.test(text);
}

async function tryChatGptEscalation({ input, context = {}, emitEvent = null } = {}) {
    if (context.allowChatGptEscalation === false || context.chatGptEscalated === true) {
        return null;
    }
    if (!isHardQuestionForEscalation(input)) {
        return null;
    }

    if (emitEvent) {
        emitEvent('task_progress', "This is a hard one, so I'm asking ChatGPT on your Mac for a second opinion.", {
            agent: 'rex',
            verified_start: true,
            escalation: 'chatgpt_desktop'
        });
    }

    const result = await rexAgent.process(`ask ChatGPT ${input}`, {
        ...context,
        chatGptEscalated: true,
        runtime: {
            taskId: context.runtime?.taskId || context.taskId || null,
            emitEvent
        }
    });

    if (!result?.success) {
        return null;
    }

    return {
        success: true,
        agent: 'Sunday',
        response: result.response,
        finalResponse: result.finalResponse || result.response,
        model: 'chatgpt-desktop-bridge',
        contextUsed: true,
        escalated: true,
        escalation: {
            provider: 'ChatGPT desktop app',
            sourceAgent: 'rex'
        }
    };
}

function isConfirmationReply(input = '') {
    return /^(yes|yeah|yep|confirm|approved?|go ahead|do it|send it|yes send it|okay|ok|sure|no|nope|cancel|stop|don't|do not|no dont|no don't)\b/i.test(
        String(input).trim()
    );
}

function getStickyAgentForConfirmation(input, context = {}) {
    if (!isConfirmationReply(input)) {
        return null;
    }

    if (typeof miloAgent.hasPendingContinuation === 'function' && miloAgent.hasPendingContinuation()) {
        return 'milo';
    }

    const candidate = String(context.currentAgent || '').trim().toLowerCase();
    const agents = getAgents();

    if (agents[candidate]) {
        return candidate;
    }

    if (typeof ivyAgent.getPendingConfirmation === 'function' && ivyAgent.getPendingConfirmation()) {
        return 'ivy';
    }

    if (typeof rexAgent.getPendingConfirmation === 'function' && rexAgent.getPendingConfirmation()) {
        return 'rex';
    }

    return null;
}

async function processAgentRequest({ input, specifiedAgent, context = {}, taskId = null, emitEvent = null }) {
    if (!input) {
        throw new Error('Input is required');
    }

    if (taskId) {
        reliabilityOS.transition('routing', {
            requestId: taskId,
            inputLength: String(input || '').length,
            specifiedAgent: specifiedAgent || null
        });
    }

    memoryDb.addConversationEntry('user', input).catch(err => console.error('Failed to store user input:', err));

    const stickyAgent = !specifiedAgent ? getStickyAgentForConfirmation(input, context) : null;
    const directConversationReply = !specifiedAgent && !stickyAgent ? await getImmediateDirectReply(input) : null;

    if (directConversationReply) {
        const route = {
            agent: 'sunday',
            intent: 'chat',
            responseMode: 'fast',
            confidence: 1,
            reason: 'Direct small-talk fast path'
        };

        const result = {
            success: true,
            agent: 'Sunday',
            response: directConversationReply,
            finalResponse: directConversationReply,
            fastPreview: directConversationReply,
            model: 'direct-conversation',
            contextUsed: false
        };

        logTerminalEvent(taskId || 'direct', 'RESULT', `agent=sunday ${previewForTerminal(directConversationReply)}`);
        memoryDb.addConversationEntry('assistant', directConversationReply).catch(err => console.error('Failed to store assistant response:', err));
        jarvisOrchestrator.observeInteraction(input, directConversationReply);
        if (taskId) {
            reliabilityOS.transition('completed', {
                requestId: taskId,
                route: route.agent,
                model: result.model
            });
        }

        return {
            success: true,
            taskId,
            route,
            result,
            content: directConversationReply
        };
    }

    const orchestration = await jarvisOrchestrator.prepareRequest({
        input,
        context,
        specifiedAgent
    });
    const preparedContext = orchestration.context;
    const routed = await router.routeRequest(input, preparedContext);
    const route = stickyAgent
        ? {
            ...routed,
            agent: stickyAgent,
            confidence: 1,
            reason: `Confirmation reply routed to ${stickyAgent} agent`
        }
        : routed;
    preparedContext.autoTrainingLessons = autoTrainingMode.getPromptLessons(input, route);
    const agentName = specifiedAgent || route.agent;
    const agents = getAgents();
    const agent = agents[agentName];

    if (!agent) {
        throw new Error(`Unknown agent: ${agentName}`);
    }

    logTerminalEvent(taskId || 'direct', 'ROUTE', `intent=${route.intent} agent=${agentName} model=${route.preferredModel || 'default'}`);

    if (emitEvent) {
        reliabilityOS.transition('thinking', {
            requestId: taskId,
            route: route.agent,
            model: route.preferredModel || null
        });
        emitEvent('thinking', chooseThinkingContent(route, agentName), {
            route,
            agent: agentName,
            response_lane: orchestration.lane,
            memory_policy: orchestration.memory.memoryPolicy,
            jarvis_prepare_latency_ms: orchestration.latencyMs
        });
    }

    const runtimeContext = {
        taskId,
        emitEvent
    };

    let result = await agent.process(input, {
        ...preparedContext,
        route,
        preferredModel: route.preferredModel,
        modelRole: route.modelRole,
        responseMode: route.responseMode,
        aiPolicy: preparedContext.aiPolicy || getAiPolicyForMode(preparedContext.mode),
        runtime: runtimeContext
    });

    let finalResultContent = getResultContent(result);
    if (isLowValueOutcome(result, finalResultContent)) {
        const lesson = autoTrainingMode.observeOutcome({
            input,
            route,
            result,
            content: finalResultContent
        });

        const escalation = await tryChatGptEscalation({
            input,
            context: {
                ...preparedContext,
                route,
                taskId,
                runtime: runtimeContext
            },
            emitEvent
        });
        if (escalation) {
            result = {
                ...escalation,
                autoTrainingLesson: lesson
            };
            finalResultContent = getResultContent(result);
        }
    } else {
        autoTrainingMode.observeOutcome({
            input,
            route,
            result,
            content: finalResultContent
        });
    }

    if (result.success) {
        logTerminalEvent(taskId || 'direct', 'RESULT', `agent=${agentName} ${previewForTerminal(getResultContent(result))}`);
    } else {
        logTerminalEvent(taskId || 'direct', 'ERROR', `agent=${agentName} ${previewForTerminal(result.error || 'Unknown error')}`);
    }

    if (result.success && finalResultContent) {
        memoryDb.addConversationEntry('assistant', finalResultContent).catch(err => console.error('Failed to store assistant response:', err));
        jarvisOrchestrator.observeInteraction(input, finalResultContent);
        if (taskId) {
            reliabilityOS.transition('completed', {
                requestId: taskId,
                route: agentName,
                model: result.model || null
            });
        }
    } else if (taskId) {
        reliabilityOS.transition('failed', {
            requestId: taskId,
            route: agentName,
            error: result.error || 'Agent request failed'
        });
    }

    if (result && typeof result === 'object') {
        if (!result.finalResponse && finalResultContent) {
            result.finalResponse = finalResultContent;
        }
        if (!result.fastPreview && typeof result.preview === 'string' && result.preview.trim()) {
            result.fastPreview = result.preview;
        }
    }

    return {
        success: Boolean(result.success),
        taskId,
        route,
        result,
        content: getResultContent(result)
    };
}

async function handleAgentRequest(req, res) {
    const { input, agent: specifiedAgent, context, mode } = req.body;
    
    if (!input) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Input is required' }));
    }
    
    try {
        const payload = await processAgentRequest({
            input,
            specifiedAgent,
            context: {
                ...(context || {}),
                mode,
                aiPolicy: (context && context.aiPolicy) || getAiPolicyForMode(mode)
            }
        });

        if (!payload.success) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({
                success: false,
                route: payload.route,
                result: payload.result,
                error: payload.result?.error || 'Agent request failed'
            }));
        }
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
            success: true,
            route: payload.route,
            result: payload.result
        }));
        
    } catch (error) {
        actionLogger.logError(error, { input });
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

async function handleChatStream(req, res) {
    const { input, agent: specifiedAgent, context, mode } = req.body;

    if (!input) {
        return res.status(400).json({ error: 'Input is required' });
    }

    const taskId = generateTaskId();

    shadowEvaluator.startTrace(taskId, { input, mode });

    progressStream.createTask(taskId, input, { mode: mode || 'auto' });
    reliabilityOS.transition('routing', {
        requestId: taskId,
        inputLength: String(input || '').length,
        mode: mode || 'auto'
    });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');

    let sequence = 0;
    const startTime = Date.now();
    let firstMeaningfulLatencyMs = null;

    const sendEvent = (event, content = '', extra = {}) => {
        const normalizedEvent = normalizeStreamEvent(event);
        if (normalizedEvent === 'partial_response') {
            reliabilityOS.transition('speaking', {
                requestId: taskId,
                agent: extra.agent || extra.route?.agent || null,
                model: extra.model || null
            });
        }
        const eventRecord = progressStream.pushEvent(taskId, normalizedEvent, content, extra);
        const latencyMs = Date.now() - startTime;
        const verifiedStart = extra.verified_start === true || normalizedEvent === 'tool_start';
        const meaningful = isMeaningfulStreamEvent(normalizedEvent, content, {
            ...extra,
            verified_start: verifiedStart
        });

        if (meaningful && firstMeaningfulLatencyMs == null) {
            firstMeaningfulLatencyMs = latencyMs;
        }

        const payload = buildStreamPayload({
            taskId,
            startTime,
            sequence: ++sequence,
            event: normalizedEvent,
            content,
            extra: {
                event_id: eventRecord.id,
                deadline_status: resolveDeadlineStatus(normalizedEvent, latencyMs, extra),
                latency_class: resolveLatencyClass(normalizedEvent, extra),
                verified_start: verifiedStart,
                first_meaningful_latency_ms: firstMeaningfulLatencyMs,
                latency_policy: LATENCY_POLICY,
                ...extra
            }
        });

        logTerminalEvent(
            taskId,
            normalizedEvent.toUpperCase(),
            `agent=${extra.agent || extra.route?.agent || 'n/a'} ${previewForTerminal(content)}`
        );
        res.write(`data: ${JSON.stringify(payload)}\n\n`);

        shadowEvaluator.recordEvent(taskId, normalizedEvent, { content, ...extra });

        return payload;
    };

    const heartbeat = setInterval(() => {
        res.write(': heartbeat\n\n');
    }, 15000);

    req.on('close', () => {
        clearInterval(heartbeat);
    });

    const stickyAgent = !specifiedAgent ? getStickyAgentForConfirmation(input, context || {}) : null;
    const immediateReply = !specifiedAgent && !stickyAgent ? await getImmediateDirectReply(input) : null;
    if (immediateReply) {
        const route = {
            agent: isDirectMemorySummaryQuestion(input) ? 'nora' : 'sunday',
            intent: isDirectMemorySummaryQuestion(input) ? 'memory' : 'chat',
            responseMode: 'fast',
            confidence: 1,
            reason: 'Immediate direct stream path'
        };
        const result = {
            success: true,
            agent: route.agent === 'nora' ? 'Nora' : 'Sunday',
            response: immediateReply,
            finalResponse: immediateReply,
            fastPreview: immediateReply,
            model: route.intent === 'memory' ? 'sqlite-memory-snapshot' : 'direct-conversation',
            contextUsed: route.intent === 'memory'
        };

        memoryDb.addConversationEntry('user', input).catch(err => console.error('Failed to store user input:', err));
        memoryDb.addConversationEntry('assistant', immediateReply).catch(err => console.error('Failed to store assistant response:', err));
        jarvisOrchestrator.observeInteraction(input, immediateReply);

        sendEvent('partial_response', immediateReply, {
            agent: route.agent,
            model: result.model,
            route,
            result,
            response_lane: 'instant_lane',
            memory_policy: route.intent === 'memory' ? 'identity_snapshot' : 'none'
        });
        sendEvent('task_complete', immediateReply, {
            success: true,
            agent: route.agent,
            model: result.model,
            route,
            result,
            verified_start: true,
            response_lane: 'instant_lane',
            memory_policy: route.intent === 'memory' ? 'identity_snapshot' : 'none'
        });
        reliabilityOS.transition('completed', {
            requestId: taskId,
            route: route.agent,
            model: result.model
        });

        shadowEvaluator.endTrace(taskId, { success: true, result });

        clearInterval(heartbeat);

        return res.end();
    }

    sendEvent('ack', chooseAcknowledgementContent(input));

    try {
        const payload = await processAgentRequest({
            input,
            specifiedAgent,
            context: {
                ...(context || {}),
                mode,
                aiPolicy: (context && context.aiPolicy) || getAiPolicyForMode(mode)
            },
            taskId,
            emitEvent: sendEvent
        });

        if (!payload.success) {
            const message = payload.result?.error || payload.content || 'Task failed';
            sendEvent('task_error', message, {
                success: false,
                agent: payload.route?.agent || null,
                model: payload.result?.model || null,
                route: payload.route,
                result: payload.result,
                error_code: 'agent_failed'
            });
            reliabilityOS.transition('failed', {
                requestId: taskId,
                error: message
            });
            shadowEvaluator.endTrace(taskId, { success: false, error: message });
            return;
        }

        if (!payload.result.streamedResponse) {
            const chunks = splitIntoChunks(payload.content);
            for (const chunk of chunks) {
                sendEvent('partial_response', chunk, {
                    agent: payload.route.agent,
                    model: payload.result.model || null,
                    synthetic_chunk: true
                });
            }
        }

        sendEvent('task_complete', payload.content, {
            success: true,
            agent: payload.route.agent,
            model: payload.result.model || null,
            route: payload.route,
            result: payload.result,
            verified_start: Boolean(payload.result?.verifiedStart)
        });
        reliabilityOS.transition('completed', {
            requestId: taskId,
            route: payload.route.agent,
            model: payload.result.model || null
        });

        shadowEvaluator.endTrace(taskId, { success: true, result: payload.result });
    } catch (error) {
        const message = error.message || 'Task failed';
        sendEvent('task_error', message, {
            success: false,
            error_code: 'task_failed'
        });
        reliabilityOS.transition('failed', {
            requestId: taskId,
            error: message
        });
        shadowEvaluator.endTrace(taskId, { success: false, error: message });
    } finally {
        clearInterval(heartbeat);
        res.end();
    }
}

function handleChatContract(req, res) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
        success: true,
        contract_version: STREAM_CONTRACT_VERSION,
        transport: 'sse',
        endpoint: '/api/chat',
        envelope: {
            required: [
                'task_id',
                'event',
                'content',
                'contract_version',
                'sequence',
                'timestamp',
                'latency_ms'
            ],
            optional: [
                'event_id',
                'agent',
                'model',
                'route',
                'result',
                'success',
                'error_code',
                'deadline_status',
                'latency_class',
                'verified_start',
                'first_meaningful_latency_ms',
                'latency_policy',
                'response_lane',
                'memory_policy',
                'jarvis_prepare_latency_ms',
                'synthetic_chunk'
            ]
        },
        events: STREAM_EVENTS,
        latency_policy: LATENCY_POLICY
    }));
}

async function handleAgentStatus(req, res) {
    const { agent } = req.params;
    
    try {
        const agents = {
            nova: novaAgent,
            dex: dexAgent,
            milo: miloAgent,
            rex: rexAgent,
            nora: noraAgent,
            ivy: ivyAgent
        };
        
        if (agent && agents[agent]) {
            const status = agents[agent].getStatus();
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(status));
        } else {
            const allStatus = {};
            for (const [name, agentInstance] of Object.entries(agents)) {
                allStatus[name] = agentInstance.getStatus();
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify(allStatus));
        }
    } catch (error) {
        actionLogger.logError(error, { agent });
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: error.message }));
    }
}

module.exports = {
    processAgentRequest,
    handleAgentRequest,
    handleAgentStatus,
    handleChatStream,
    handleChatContract,
    STREAM_CONTRACT_VERSION,
    STREAM_EVENTS,
    LATENCY_POLICY,
    normalizeStreamEvent,
    buildStreamPayload,
    chooseAcknowledgementContent,
    chooseThinkingContent,
    getStickyAgentForConfirmation
};
