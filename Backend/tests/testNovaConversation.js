const assert = require('assert');

const novaAgent = require('../agents/nova');
const unifiedAI = require('../core/unifiedAI');

async function testNovaUsesChatHistoryForFollowUps() {
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        unifiedAI.chatCompletion = async (model, messages) => {
            const assistantPrompt = messages.find((message) =>
                message.role === 'assistant' && /background or the company history/i.test(message.content)
            );
            const userFollowUp = messages.find((message) =>
                message.role === 'user' && /yes, tell me about the background/i.test(message.content)
            );

            assert.ok(assistantPrompt, 'Nova should include the previous assistant turn in the prompt');
            assert.ok(userFollowUp, 'Nova should include the current user follow-up in the prompt');

            return {
                success: true,
                response: 'Zara started as a Spanish fashion retailer and grew through Inditex.'
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Yes, tell me about the background', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'user', content: 'Do you know about the company Zara?' },
                { role: 'assistant', content: 'Would you like to know about the background or the company history?' },
                { role: 'user', content: 'Yes, tell me about the background' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova follow-up request should succeed');
        assert.ok(/Spanish fashion retailer/i.test(result.response), 'Nova should return the model response');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaNeverReturnsBlankReply() {
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        unifiedAI.chatCompletion = async () => ({
            success: true,
            response: ''
        });

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Yes, tell me about the background', {
            responseMode: 'standard',
            chatHistory: [
                { role: 'assistant', content: 'Would you like to know about the background or the company history?' },
                { role: 'user', content: 'Yes, tell me about the background' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova should still succeed when the model returns blank text');
        assert.ok(result.response.trim().length > 0, 'Nova should never return an empty follow-up reply');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaKeepsIndependentFactualQuestionsOnFastPath() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        let generateCalls = 0;
        let chatCalls = 0;

        unifiedAI.generateResponse = async (model, prompt) => {
            generateCalls += 1;
            assert.strictEqual(model, 'gemma3:4b', 'Nova should use the routed fast model for independent factual questions');
            assert.ok(/Who is Donald Trump/i.test(prompt), 'Nova should send the factual question to the fast prompt path');

            return {
                success: true,
                response: 'Donald Trump is an American businessman and politician.'
            };
        };

        unifiedAI.chatCompletion = async () => {
            chatCalls += 1;
            return {
                success: true,
                response: 'This should not be used.'
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Who is Donald Trump', {
            responseMode: 'fast',
            inputMode: 'voice',
            preferredModel: 'gemma3:4b',
            chatHistory: [
                { role: 'user', content: 'Hey' },
                { role: 'assistant', content: 'Hello. I am right here with you.' },
                { role: 'user', content: 'What are you doing' },
                { role: 'assistant', content: 'I am right here and ready for whatever you need.' },
                { role: 'user', content: 'Who is Donald Trump' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova factual fast path should succeed');
        assert.strictEqual(generateCalls, 1, 'Nova should use the fast factual generator');
        assert.strictEqual(chatCalls, 0, 'Nova should skip the slower chat completion path');
        assert.ok(/businessman and politician/i.test(result.response), 'Nova should return the fast factual response');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaTreatsPronounFollowUpsAsContextualChat() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        let generateCalls = 0;
        let chatCalls = 0;

        unifiedAI.generateResponse = async () => {
            generateCalls += 1;
            return {
                success: true,
                response: 'This should not be used.'
            };
        };

        unifiedAI.chatCompletion = async () => {
            chatCalls += 1;
            return {
                success: true,
                response: 'He was the 45th President of the United States.'
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Tell me more about him', {
            responseMode: 'fast',
            preferredModel: 'gemma3:4b',
            chatHistory: [
                { role: 'user', content: 'Who is Donald Trump' },
                { role: 'assistant', content: 'Donald Trump is a businessman and politician.' },
                { role: 'user', content: 'Tell me more about him' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova follow-up chat should succeed');
        assert.strictEqual(generateCalls, 0, 'Nova should not use the fast factual path for pronoun follow-ups');
        assert.strictEqual(chatCalls, 1, 'Nova should keep contextual follow-ups on the chat path');
        assert.ok(/45th President/i.test(result.response), 'Nova should return the contextual chat reply');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaPrioritizesActiveThreadOverPersonalMemoryForPronouns() {
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        let capturedMessages = [];

        unifiedAI.chatCompletion = async (_model, messages) => {
            capturedMessages = messages;
            const allSystem = messages
                .filter((message) => message.role === 'system')
                .map((message) => message.content)
                .join('\n');
            const allContent = messages.map((message) => message.content).join('\n');

            assert.ok(/Active chat referent:\s*Narendra Modi/i.test(allSystem), 'Nova should pin the active chat referent for pronoun follow-ups');
            assert.ok(/who is narendra modi/i.test(allContent), 'Nova should include the previous user topic');
            assert.ok(/current Prime Minister of India/i.test(allContent), 'Nova should include the previous assistant answer');
            assert.ok(!/Chandan is 20 years old/i.test(allSystem), 'Nova should not inject personal profile age memory into unrelated pronoun follow-ups');
            assert.ok(!/name=Chandan|age=20/i.test(allSystem), 'Nova should suppress identity memory when the active thread supplies the pronoun subject');

            return {
                success: true,
                response: 'Narendra Modi is 75 years old as of May 8, 2026.'
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('what is his age?', {
            responseMode: 'fast',
            preferredModel: 'gemma3:4b',
            memoryContext: 'Chandan is 20 years old as of Friday, May 8, 2026.',
            identitySnapshot: 'SUNDAY identity memory snapshot:\n- Preferences: name=Chandan; age=20',
            chatHistory: [
                { role: 'user', content: 'who is narendra modi' },
                { role: 'assistant', content: 'Narendra Modi is the current Prime Minister of India.' },
                { role: 'user', content: 'what is his age?' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova pronoun age follow-up should succeed');
        assert.ok(/Narendra Modi is 75/i.test(result.response), 'Nova should answer about the active chat subject');
        assert.ok(capturedMessages.length > 0, 'Nova should call the contextual chat path');
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaUsesInternalHistoryWhenUiHistoryLags() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalChatCompletion = unifiedAI.chatCompletion;

    try {
        let generateCalls = 0;
        let chatCalls = 0;

        unifiedAI.generateResponse = async () => {
            generateCalls += 1;
            return {
                success: true,
                response: 'Narendra Modi is the current Prime Minister of India.'
            };
        };

        unifiedAI.chatCompletion = async (_model, messages) => {
            chatCalls += 1;
            const allSystem = messages
                .filter((message) => message.role === 'system')
                .map((message) => message.content)
                .join('\n');
            assert.ok(/Active chat referent:\s*Narendra Modi/i.test(allSystem), 'Nova should recover the referent from internal history');
            return {
                success: true,
                response: 'Narendra Modi is 75 years old as of May 8, 2026.'
            };
        };

        novaAgent.clearHistory();

        const first = await novaAgent.process('who is narendra modi', {
            responseMode: 'fast',
            preferredModel: 'gemma3:4b',
            chatHistory: [
                { role: 'user', content: 'who is narendra modi' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });
        assert.strictEqual(first.success, true, 'First turn should succeed');

        const second = await novaAgent.process('what is his age?', {
            responseMode: 'fast',
            preferredModel: 'gemma3:4b',
            chatHistory: [
                { role: 'user', content: 'what is his age?' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(second.success, true, 'Follow-up should succeed even with lagging UI history');
        assert.strictEqual(generateCalls, 1, 'Nova should not send the pronoun follow-up through the standalone fast factual path');
        assert.strictEqual(chatCalls, 1, 'Nova should use contextual chat for the pronoun follow-up');
        assert.ok(/Narendra Modi is 75/i.test(second.response), 'Nova should answer about the internal-history subject');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        unifiedAI.chatCompletion = originalChatCompletion;
        novaAgent.clearHistory();
    }
}

async function testNovaStreamsLiveChunksWhenEmitterExists() {
    const originalChatCompletion = unifiedAI.chatCompletion;
    const originalChatCompletionStream = unifiedAI.chatCompletionStream;

    try {
        const emitted = [];
        let standardCalls = 0;
        let streamCalls = 0;

        unifiedAI.chatCompletion = async () => {
            standardCalls += 1;
            return {
                success: true,
                response: 'This should not be used.'
            };
        };

        unifiedAI.chatCompletionStream = async (_model, _messages, options = {}) => {
            streamCalls += 1;
            await options.onChunk?.({ content: 'Donald Trump ' });
            await options.onChunk?.({ content: 'served as president.' });
            return {
                success: true,
                response: 'Donald Trump served as president.'
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Who is Donald Trump?', {
            responseMode: 'standard',
            preferredModel: 'gemma3:4b',
            runtime: {
                emitEvent(event, content) {
                    emitted.push({ event, content });
                }
            },
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova streamed request should succeed');
        assert.strictEqual(streamCalls, 1, 'Nova should use the streaming chat path when an emitter exists');
        assert.strictEqual(standardCalls, 0, 'Nova should skip the non-streaming chat path when streaming is available');
        assert.strictEqual(result.streamedResponse, true, 'Nova should mark the response as already streamed');
        assert.deepStrictEqual(
            emitted,
            [
                { event: 'partial_response', content: 'Donald Trump ' },
                { event: 'partial_response', content: 'served as president.' }
            ],
            'Nova should forward live partial chunks to the route emitter'
        );
    } finally {
        unifiedAI.chatCompletion = originalChatCompletion;
        unifiedAI.chatCompletionStream = originalChatCompletionStream;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaUsesBriefAnswerPathForShortExplainers() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalChatCompletion = unifiedAI.chatCompletion;
    const originalChatCompletionStream = unifiedAI.chatCompletionStream;

    try {
        let generateCalls = 0;
        let chatCalls = 0;
        let streamCalls = 0;

        unifiedAI.generateResponse = async (model, prompt) => {
            generateCalls += 1;
            assert.strictEqual(model, 'gemma3:4b', 'Nova should use the fast factual model for brief explainers');
            assert.ok(/2 or 3 short sentences/i.test(prompt), 'Nova should request a concise brief answer');
            assert.ok(/yoga/i.test(prompt), 'Nova should include the user topic in the brief prompt');
            return {
                success: true,
                response: 'Yoga is a mind-body practice that combines movement, breathing, and focus. It is often used for flexibility, strength, and stress relief.'
            };
        };

        unifiedAI.chatCompletion = async () => {
            chatCalls += 1;
            return { success: true, response: 'This should not be used.' };
        };

        unifiedAI.chatCompletionStream = async () => {
            streamCalls += 1;
            return { success: true, response: 'This should not be used.' };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('What do you know about yoga tell me briefly', {
            responseMode: 'fast',
            preferredModel: 'qwen3:4b',
            chatHistory: [
                { role: 'user', content: 'How are you' },
                { role: 'assistant', content: 'I am doing well and I am ready to help.' },
                { role: 'user', content: 'What do you know about yoga tell me briefly' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova brief-answer path should succeed');
        assert.strictEqual(generateCalls, 1, 'Nova should use the brief answer generator');
        assert.strictEqual(chatCalls, 0, 'Nova should skip normal chat for brief explainers');
        assert.strictEqual(streamCalls, 0, 'Nova should skip streamed chat for brief explainers');
        assert.ok(/mind-body practice/i.test(result.response), 'Nova should return the concise explainer');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        unifiedAI.chatCompletion = originalChatCompletion;
        unifiedAI.chatCompletionStream = originalChatCompletionStream;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaFallsBackWhenStreamedChatIsBlank() {
    const originalGenerateResponse = unifiedAI.generateResponse;
    const originalChatCompletionStream = unifiedAI.chatCompletionStream;

    try {
        let generateCalls = 0;
        let streamCalls = 0;

        unifiedAI.generateResponse = async () => {
            generateCalls += 1;
            return {
                success: true,
                response: 'Yoga is a practice that links breathing, movement, and attention for health and calm.'
            };
        };

        unifiedAI.chatCompletionStream = async () => {
            streamCalls += 1;
            return {
                success: true,
                response: ''
            };
        };

        novaAgent.conversationHistory = [];
        const result = await novaAgent.process('Explain yoga in simple words', {
            responseMode: 'standard',
            preferredModel: 'qwen3:4b',
            runtime: {
                emitEvent() {}
            },
            chatHistory: [
                { role: 'user', content: 'Explain yoga in simple words' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(result.success, true, 'Nova should recover from blank streamed chat');
        assert.strictEqual(streamCalls, 1, 'Nova should attempt the streamed chat path first');
        assert.strictEqual(generateCalls, 1, 'Nova should fall back to a brief generator after blank streamed output');
        assert.ok(/breathing, movement, and attention/i.test(result.response), 'Nova should return the fallback brief answer');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        unifiedAI.chatCompletionStream = originalChatCompletionStream;
        novaAgent.conversationHistory = [];
    }
}

async function testNovaReusesStableFastAnswerAcrossTypedAndVoiceAsks() {
    const originalGenerateResponse = unifiedAI.generateResponse;

    try {
        let generateCalls = 0;

        unifiedAI.generateResponse = async () => {
            generateCalls += 1;
            return {
                success: true,
                response: 'Yoga is a mind-body practice that combines movement, breathing, and focus. It can help with flexibility, strength, and stress relief.'
            };
        };

        novaAgent.clearHistory();
        const first = await novaAgent.process('What do you know about yoga tell me briefly', {
            responseMode: 'fast',
            inputMode: 'chat',
            preferredModel: 'qwen3:4b',
            chatHistory: [
                { role: 'user', content: 'What do you know about yoga tell me briefly' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        const second = await novaAgent.process('What do you know about yoga tell me briefly', {
            responseMode: 'fast',
            inputMode: 'voice',
            preferredModel: 'qwen3:4b',
            chatHistory: [
                { role: 'user', content: 'What do you know about yoga tell me briefly' }
            ],
            aiPolicy: {
                purpose: 'core_chat',
                allowCloudFallback: false,
                localOnly: true
            }
        });

        assert.strictEqual(first.success, true, 'The first short explainer should succeed');
        assert.strictEqual(second.success, true, 'The repeated live-style short explainer should succeed');
        assert.strictEqual(generateCalls, 1, 'Nova should reuse the same stable fast answer instead of regenerating it');
        assert.strictEqual(second.response, first.response, 'Live and typed asks should reuse the same short-answer text');
        assert.ok(/\+cache$/i.test(second.model), 'The repeated answer should come from the stable fast-answer cache');
    } finally {
        unifiedAI.generateResponse = originalGenerateResponse;
        novaAgent.clearHistory();
    }
}

async function run() {
    await testNovaUsesChatHistoryForFollowUps();
    await testNovaNeverReturnsBlankReply();
    await testNovaKeepsIndependentFactualQuestionsOnFastPath();
    await testNovaTreatsPronounFollowUpsAsContextualChat();
    await testNovaPrioritizesActiveThreadOverPersonalMemoryForPronouns();
    await testNovaUsesInternalHistoryWhenUiHistoryLags();
    await testNovaStreamsLiveChunksWhenEmitterExists();
    await testNovaUsesBriefAnswerPathForShortExplainers();
    await testNovaFallsBackWhenStreamedChatIsBlank();
    await testNovaReusesStableFastAnswerAcrossTypedAndVoiceAsks();
    console.log('Nova conversation tests passed.');
}

run().catch((error) => {
    console.error('Nova conversation tests failed:', error);
    process.exit(1);
});
