const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    STREAM_CONTRACT_VERSION,
    STREAM_EVENTS,
    LATENCY_POLICY,
    normalizeStreamEvent,
    buildStreamPayload,
    handleChatStream,
    handleChatContract,
    chooseAcknowledgementContent,
    chooseThinkingContent,
    getStickyAgentForConfirmation,
    processAgentRequest
} = require('../routes/agentRoutes');
const ivyAgent = require('../agents/ivy');
const router = require('../core/router');
const novaAgent = require('../agents/nova');

function createMockResponse() {
    let statusCode = null;
    let headers = {};
    let body = '';

    return {
        writeHead(code, nextHeaders) {
            statusCode = code;
            headers = { ...(nextHeaders || {}) };
        },
        end(chunk = '') {
            body += chunk;
            return body;
        },
        getStatusCode() {
            return statusCode;
        },
        getHeaders() {
            return headers;
        },
        getBody() {
            return body;
        }
    };
}

function createMockSseResponse() {
    const headers = {};
    const writes = [];
    let ended = false;

    return {
        setHeader(name, value) {
            headers[name] = value;
        },
        write(chunk) {
            writes.push(String(chunk));
        },
        end(chunk = '') {
            if (chunk) {
                writes.push(String(chunk));
            }
            ended = true;
        },
        getHeaders() {
            return headers;
        },
        getWrites() {
            return writes.slice();
        },
        isEnded() {
            return ended;
        }
    };
}

function testNormalizeStreamEvent() {
    console.log('Testing stream event normalization...');
    assert.strictEqual(normalizeStreamEvent('ack'), 'ack');
    assert.strictEqual(normalizeStreamEvent('tool_result'), 'tool_result');
    assert.strictEqual(normalizeStreamEvent('unknown_event'), 'task_progress');
    console.log('PASS normalizeStreamEvent');
}

function testBuildStreamPayload() {
    console.log('Testing stream payload builder...');
    const startTime = Date.now() - 25;
    const payload = buildStreamPayload({
        taskId: 'task_contract_test',
        startTime,
        sequence: 4,
        event: 'not_in_contract',
        content: { ok: true },
        extra: { agent: 'nova' }
    });

    assert.strictEqual(payload.task_id, 'task_contract_test');
    assert.strictEqual(payload.event, 'task_progress');
    assert.strictEqual(payload.content, '{"ok":true}');
    assert.strictEqual(payload.contract_version, STREAM_CONTRACT_VERSION);
    assert.strictEqual(payload.sequence, 4);
    assert.strictEqual(payload.agent, 'nova');
    assert.ok(typeof payload.timestamp === 'string' && payload.timestamp.length > 0);
    assert.ok(typeof payload.latency_ms === 'number' && payload.latency_ms >= 0);
    console.log('PASS buildStreamPayload');
}

function testHandleChatContract() {
    console.log('Testing /api/chat/contract handler...');
    const req = {};
    const res = createMockResponse();

    handleChatContract(req, res);

    const statusCode = res.getStatusCode();
    const headers = res.getHeaders();
    const body = JSON.parse(res.getBody());

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(headers['Content-Type'], 'application/json');
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.contract_version, STREAM_CONTRACT_VERSION);
    assert.strictEqual(body.transport, 'sse');
    assert.strictEqual(body.endpoint, '/api/chat');
    assert.deepStrictEqual(body.events, STREAM_EVENTS);
    assert.deepStrictEqual(body.latency_policy, LATENCY_POLICY);
    assert.ok(Array.isArray(body.envelope.required));
    assert.ok(body.envelope.required.includes('task_id'));
    assert.ok(body.envelope.required.includes('event'));
    assert.ok(body.envelope.required.includes('content'));
    assert.ok(body.envelope.optional.includes('deadline_status'));
    assert.ok(body.envelope.optional.includes('latency_class'));
    assert.ok(body.envelope.optional.includes('verified_start'));
    console.log('PASS handleChatContract');
}

function testChooseAcknowledgementContent() {
    console.log('Testing acknowledgement copy...');
    assert.ok(
        ['On it.', "I'll take care of that.", 'Handling that now.'].includes(chooseAcknowledgementContent('open Safari'))
    );
    assert.ok(
        ['Working on that.', 'Building that now.', "I'm on it."].includes(chooseAcknowledgementContent('Create a calculator in JavaScript and save it'))
    );
    assert.ok(
        ['Checking that.', 'Let me take a look.', "I'm on it."].includes(chooseAcknowledgementContent('Who is PM of India'))
    );
    console.log('PASS chooseAcknowledgementContent');
}

function testChooseThinkingContent() {
    console.log('Testing routing/thinking copy...');
    assert.strictEqual(
        chooseThinkingContent({ intent: 'chat', agent: 'nova' }, 'nova'),
        "I'm taking a closer look."
    );
    assert.strictEqual(
        chooseThinkingContent({ intent: 'coding', agent: 'dex' }, 'dex'),
        "I'm building that now."
    );
    assert.strictEqual(
        chooseThinkingContent({ intent: 'macControl', agent: 'rex' }, 'rex'),
        "I'm taking care of your Mac."
    );
    console.log('PASS chooseThinkingContent');
}

function testStickyConfirmationRouting() {
    console.log('Testing sticky confirmation routing...');
    const previousPending = ivyAgent.pendingConfirmation;

    try {
        ivyAgent.pendingConfirmation = {
            type: 'sendEmail',
            draftId: 'draft_live',
            recipient: 'lavvu@gmail.com',
            subject: 'Hi From Sunday',
            expiresAt: Date.now() + 60000
        };

        assert.strictEqual(getStickyAgentForConfirmation('send it', {}), 'ivy');
        assert.strictEqual(getStickyAgentForConfirmation('yes send it', {}), 'ivy');
        console.log('PASS getStickyAgentForConfirmation');
    } finally {
        ivyAgent.pendingConfirmation = previousPending;
    }
}

async function testDirectConversationFastPath() {
    console.log('Testing direct conversation fast path...');
    const emittedEvents = [];

    const payload = await processAgentRequest({
        input: 'Good morning Sunday',
        context: {},
        taskId: 'task_direct_conversation',
        emitEvent(event, content) {
            emittedEvents.push({ event, content });
        }
    });

    assert.strictEqual(payload.success, true);
    assert.strictEqual(payload.route.agent, 'sunday');
    assert.strictEqual(payload.route.reason, 'Direct small-talk fast path');
    assert.strictEqual(payload.result.model, 'direct-conversation');
    assert.strictEqual(payload.content, 'Good morning. I am here and ready for you.');
    assert.strictEqual(emittedEvents.length, 0);

    const followUpPayload = await processAgentRequest({
        input: 'How are you Sunday?',
        context: {},
        taskId: 'task_direct_conversation_followup'
    });

    assert.strictEqual(followUpPayload.route.agent, 'sunday');
    assert.strictEqual(followUpPayload.content, 'I am doing well and I am ready to help.');
    console.log('PASS direct conversation fast path');
}

async function testHandleChatStreamSkipsDuplicateChunksForStreamedResponses() {
    console.log('Testing live stream route behavior...');
    const originalRouteRequest = router.routeRequest;
    const originalNovaProcess = novaAgent.process;

    try {
        router.routeRequest = async () => ({
            agent: 'nova',
            intent: 'chat',
            responseMode: 'standard',
            preferredModel: 'gemma3:4b'
        });

        novaAgent.process = async (_input, context = {}) => {
            await context.runtime.emitEvent('partial_response', 'Hello ', {
                agent: 'nova',
                model: 'gemma3:4b'
            });
            await context.runtime.emitEvent('partial_response', 'world', {
                agent: 'nova',
                model: 'gemma3:4b'
            });

            return {
                success: true,
                agent: 'Nova',
                response: 'Hello world',
                model: 'gemma3:4b',
                streamedResponse: true
            };
        };

        const req = {
            body: {
                input: 'Explain TCP sockets in simple terms',
                context: {}
            },
            on() {}
        };
        const res = createMockSseResponse();

        await handleChatStream(req, res);

        const payloads = res.getWrites()
            .filter((chunk) => chunk.startsWith('data: '))
            .map((chunk) => JSON.parse(chunk.slice(6)));
        const partials = payloads.filter((payload) => payload.event === 'partial_response');
        const completed = payloads.find((payload) => payload.event === 'task_complete');

        assert.strictEqual(partials.length, 2, 'Streamed responses should preserve only live partial chunks');
        assert.strictEqual(partials[0].content, 'Hello ');
        assert.strictEqual(partials[1].content, 'world');
        assert.ok(completed, 'Streamed responses should still emit task_complete');
        assert.strictEqual(completed.content, 'Hello world');
        assert.strictEqual(res.isEnded(), true, 'SSE response should be closed');
        console.log('PASS live stream route behavior');
    } finally {
        router.routeRequest = originalRouteRequest;
        novaAgent.process = originalNovaProcess;
    }
}

async function testHandleChatStreamIncludesLatencyMetadata() {
    console.log('Testing latency metadata on streamed events...');
    const originalRouteRequest = router.routeRequest;
    const originalNovaProcess = novaAgent.process;

    try {
        router.routeRequest = async () => ({
            agent: 'nova',
            intent: 'chat',
            responseMode: 'standard',
            preferredModel: 'gemma3:4b'
        });

        novaAgent.process = async (_input, context = {}) => {
            await context.runtime.emitEvent('task_progress', 'Nova is preparing the answer.', {
                agent: 'nova',
                verified_start: true,
                latency_class: 'fast'
            });

            return {
                success: true,
                agent: 'Nova',
                response: 'Yoga supports flexibility and focus.',
                finalResponse: 'Yoga supports flexibility and focus.',
                fastPreview: 'Nova is preparing the answer.',
                verifiedStart: true,
                model: 'gemma3:4b',
                streamedResponse: false
            };
        };

        const req = {
            body: {
                input: 'What is yoga?',
                context: {}
            },
            on() {}
        };
        const res = createMockSseResponse();

        await handleChatStream(req, res);

        const payloads = res.getWrites()
            .filter((chunk) => chunk.startsWith('data: '))
            .map((chunk) => JSON.parse(chunk.slice(6)));
        const ack = payloads.find((payload) => payload.event === 'ack');
        const preview = payloads.find((payload) => payload.event === 'task_progress');
        const complete = payloads.find((payload) => payload.event === 'task_complete');

        assert.ok(ack, 'Ack event should be present');
        assert.ok(preview, 'Preview task_progress event should be present');
        assert.ok(complete, 'Completion event should be present');
        assert.strictEqual(ack.latency_class, 'instant');
        assert.strictEqual(preview.verified_start, true);
        assert.strictEqual(preview.latency_class, 'fast');
        assert.ok(['hit', 'miss'].includes(preview.deadline_status));
        assert.strictEqual(complete.verified_start, true);
        assert.ok(typeof complete.first_meaningful_latency_ms === 'number');
        assert.deepStrictEqual(complete.latency_policy, LATENCY_POLICY);
        console.log('PASS latency metadata on streamed events');
    } finally {
        router.routeRequest = originalRouteRequest;
        novaAgent.process = originalNovaProcess;
    }
}

function testServerRouteWiring() {
    console.log('Testing server route wiring for /api/chat/contract...');
    const serverPath = path.join(__dirname, '..', 'server.js');
    const serverSource = fs.readFileSync(serverPath, 'utf8');
    assert.ok(serverSource.includes("app.get('/api/chat/contract'"));
    assert.ok(serverSource.includes('agentRoutes.handleChatContract'));
    console.log('PASS server route wiring');
}

async function runAllTests() {
    console.log('\n=== Running Stream Contract Tests ===\n');
    testNormalizeStreamEvent();
    testBuildStreamPayload();
    testHandleChatContract();
    testChooseAcknowledgementContent();
    testChooseThinkingContent();
    testStickyConfirmationRouting();
    await testDirectConversationFastPath();
    await testHandleChatStreamSkipsDuplicateChunksForStreamedResponses();
    await testHandleChatStreamIncludesLatencyMetadata();
    testServerRouteWiring();
    console.log('\nAll stream contract tests passed.');
}

if (require.main === module) {
    runAllTests()
        .then(() => process.exit(0))
        .catch(error => {
            console.error('Stream contract test failed:', error.message);
            process.exit(1);
        });
}

module.exports = {
    testNormalizeStreamEvent,
    testBuildStreamPayload,
    testHandleChatContract,
    testChooseAcknowledgementContent,
    testChooseThinkingContent,
    testStickyConfirmationRouting,
    testDirectConversationFastPath,
    testServerRouteWiring,
    runAllTests
};
