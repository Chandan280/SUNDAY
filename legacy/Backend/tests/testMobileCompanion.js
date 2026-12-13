const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.SUNDAY_MOBILE_WORKSPACE_DIR = path.join(os.tmpdir(), 'Sunday Mobile Companion Test Workspace');

const mobileCompanion = require('../core/mobileCompanion');

async function main() {
    const marker = `codex-mobile-v3-${Date.now()}`;
    const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.ok(!serverSource.includes('/api/mobile/voice'), 'mobile companion must not expose mobile voice endpoints');
    assert.strictEqual(mobileCompanion._private.isLongTaskInput('close safari'), true, 'mobile close commands should run as tracked desktop tasks');
    assert.strictEqual(mobileCompanion._private.isLongTaskInput('quit chrome'), true, 'mobile quit commands should run as tracked desktop tasks');
    assert.strictEqual(mobileCompanion._private.isLongTaskInput('play music'), true, 'mobile music commands should run as tracked desktop tasks');
    assert.strictEqual(mobileCompanion._private.isMobileDesktopControlInput('play music'), true, 'play music should route as desktop control from mobile');
    assert.strictEqual(mobileCompanion._private.isMobileDesktopControlInput('open ChatGPT and search for explain recursion simply'), true, 'ChatGPT desktop bridge should route as desktop control from mobile');
    assert.strictEqual(mobileCompanion._private.isMobileScreenAwareInput("what's on my mac's screen right now"), true, 'mobile Mac screen questions should route to screen awareness');
    assert.strictEqual(mobileCompanion._private.isMobileDesktopControlInput("what's on my mac's screen right now"), true, 'mobile Mac screen questions should run as desktop-aware tasks');
    assert.strictEqual(mobileCompanion._private.isMobileDesktopControlInput('open App Store and search Instagram'), true, 'App Store searches should route as desktop control from mobile');
    assert.strictEqual(mobileCompanion._private.isTailscaleAddress('100.64.0.1'), true, 'Tailscale lower CGNAT range should be detected');
    assert.strictEqual(mobileCompanion._private.isTailscaleAddress('100.127.255.254'), true, 'Tailscale upper CGNAT range should be detected');
    assert.strictEqual(mobileCompanion._private.isTailscaleAddress('100.128.0.1'), false, 'Non-Tailscale 100.x addresses should not be treated as remote mode');
    assert.strictEqual(mobileCompanion._private.isPrivateLanAddress('192.168.0.100'), true, 'LAN private address should be detected');
    await mobileCompanion.ensureSchema();

    const pairing = await mobileCompanion.createPairingCode({
        headers: { host: '127.0.0.1:3001' },
        protocol: 'http',
        ip: '127.0.0.1'
    });
    assert.strictEqual(pairing.success, true, 'pairing code should be created');
    assert.match(pairing.code, /^\d{6}$/, 'pairing code should be six digits');
    assert.ok(pairing.qrPayload.includes(pairing.code), 'QR payload should include code');
    assert.ok(pairing.serverUrls?.preferred, 'pairing should include preferred mobile server URL');
    assert.ok(Array.isArray(pairing.serverUrls?.all), 'pairing should include mobile server URL candidates');

    const paired = await mobileCompanion.pairDevice({
        code: pairing.code,
        name: marker,
        platform: 'test'
    });
    assert.strictEqual(paired.success, true, 'device should pair');
    assert.ok(paired.deviceId, 'device id should be returned');
    assert.ok(paired.token, 'device token should be returned once');
    assert.strictEqual(paired.codeType, 'temporary', 'generated pairing code should be temporary');

    const permanentPaired = await mobileCompanion.pairDevice({
        code: '2126',
        name: `${marker}-permanent`,
        userName: 'Codex Tester',
        platform: 'test'
    });
    assert.strictEqual(permanentPaired.success, true, 'permanent mobile code should pair a device');
    assert.strictEqual(permanentPaired.codeType, 'permanent', '2126 should be treated as permanent code');
    assert.strictEqual(permanentPaired.userName, 'Codex Tester', 'permanent pairing should preserve user name');

    const auth = await mobileCompanion.authenticateRequest({
        headers: {
            authorization: `Bearer ${paired.deviceId}:${paired.token}`
        }
    });
    assert.strictEqual(auth.success, true, 'paired token should authenticate');
    assert.strictEqual(auth.device.deviceId, paired.deviceId, 'auth device id should match');

    const chatCreated = await mobileCompanion.createConversation({
        deviceId: paired.deviceId,
        title: `${marker} command thread`
    });
    assert.strictEqual(chatCreated.success, true, 'chat should be created');
    assert.ok(chatCreated.chat.chatId, 'chat id should be returned');

    const chatMessage = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: `What is photosynthesis? ${marker}`
    });
    assert.strictEqual(chatMessage.success, true, 'chat message should submit');
    assert.strictEqual(chatMessage.userMessage.role, 'user', 'user message should persist');
    assert.strictEqual(chatMessage.assistantMessage.role, 'assistant', 'assistant acknowledgement should persist');

    const messages = await mobileCompanion.listMessages(chatCreated.chat.chatId);
    assert.ok(messages.messages.length >= 2, 'chat should have persisted messages');

    assert.strictEqual(
        mobileCompanion._private.classifyUpload({ fileName: 'lesson.pdf', mimeType: 'application/pdf' }),
        'pdf',
        'PDF uploads should classify as pdf attachments'
    );
    assert.strictEqual(
        mobileCompanion._private.classifyUpload({ fileName: 'photo.jpg', mimeType: 'image/jpeg' }),
        'image',
        'image uploads should classify as image attachments'
    );
    assert.ok(
        mobileCompanion._private.wantsAttachmentFollowUp('teach me these questions properly'),
        'teaching follow-up should bind to the active attachment'
    );
    const teachingPrompt = mobileCompanion._private.buildChatGptTeachingPrompt('teach me these questions properly', {
        fileName: 'maths.pdf',
        extractedText: 'Question 1: Solve 2x + 3 = 7.'
    });
    assert.match(teachingPrompt, /step-by-step teaching answer/i, 'PDF teaching prompt should request teaching mode');
    assert.match(teachingPrompt, /Solve 2x \+ 3 = 7/i, 'PDF teaching prompt should include extracted question text');

    const uploadResult = await mobileCompanion.saveUpload({
        deviceId: paired.deviceId,
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        fileName: `${marker}-math-notes.txt`,
        mimeType: 'text/plain',
        text: 'Question 1: Solve 2x + 3 = 7. Question 2: Find the area of a rectangle with length 8 and width 5.',
        autoSummarize: true
    });
    assert.strictEqual(uploadResult.success, true, 'chat attachment upload should save');
    assert.ok(uploadResult.userMessage, 'upload should create a user chat message');
    assert.ok(uploadResult.assistantMessage, 'upload should create an assistant summary message');
    assert.match(uploadResult.assistantMessage.content, /Question 1/i, 'attachment summary should include readable uploaded content');
    const uploadChat = await mobileCompanion.getConversation(chatCreated.chat.chatId);
    assert.ok(uploadChat.context.attachments.some((item) => item.uploadId === uploadResult.upload.uploadId), 'chat should remember uploaded attachment context');

    const memorySave = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'remember this mobile test phrase: silver orbit'
    });
    assert.strictEqual(memorySave.success, true, 'mobile memory save should succeed');
    assert.match(memorySave.assistantMessage.content, /silver orbit/i, 'memory save should acknowledge the phrase');

    const memoryRecall = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'what phrase did i ask you to remember earlier, and why is persistent chat useful here?'
    });
    assert.strictEqual(memoryRecall.success, true, 'mobile memory recall should succeed');
    assert.match(memoryRecall.assistantMessage.content, /silver orbit/i, 'memory recall should return the remembered phrase');

    await mobileCompanion.setSetting('identity.creator', 'Chandan and Lavanya');
    const creatorRecall = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'who created you brother?'
    });
    assert.strictEqual(creatorRecall.success, true, 'creator question should be handled natively');
    assert.match(creatorRecall.assistantMessage.content, /Chandan and Lavanya/i, 'creator answer should use SUNDAY identity memory');
    assert.ok(!/gemma|google|deepmind/i.test(creatorRecall.assistantMessage.content), 'creator answer must not leak base model identity');

    const creatorCorrection = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'NO, You are created by Chandan and Lavanya'
    });
    assert.strictEqual(creatorCorrection.success, true, 'creator correction should persist');
    assert.match(creatorCorrection.assistantMessage.content, /created by Chandan and Lavanya/i, 'creator correction should acknowledge stored identity');

    const creatorRecallAfterCorrection = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'who created you?'
    });
    assert.strictEqual(creatorRecallAfterCorrection.success, true, 'creator recall should succeed after correction');
    assert.match(creatorRecallAfterCorrection.assistantMessage.content, /Chandan and Lavanya/i, 'creator recall should use corrected identity');
    assert.ok(!/gemma|google|deepmind/i.test(creatorRecallAfterCorrection.assistantMessage.content), 'corrected identity must override base model identity');

    const naturalRename = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'Rename this chat to Mobile QA Test.'
    });
    assert.strictEqual(naturalRename.success, true, 'natural rename should succeed');
    assert.strictEqual(naturalRename.chat.title, 'Mobile QA Test', 'natural rename should update chat title');

    const statusCheck = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'run a small status check and show me what you are doing'
    });
    assert.strictEqual(statusCheck.success, true, 'mobile status check should succeed');
    assert.match(statusCheck.assistantMessage.content, /Mobile status check/i, 'status check should be handled natively');
    assert.match(statusCheck.assistantMessage.content, /Mac automation:/i, 'status check should include Mac automation readiness');
    assert.ok(!/command not found/i.test(statusCheck.assistantMessage.content), 'status check must not route to shell');

    const mobileStatus = await mobileCompanion.status();
    assert.ok(mobileStatus.desktopAutomation, 'mobile status should expose desktop automation readiness');
    assert.ok(['online', 'needs_permissions'].includes(mobileStatus.readiness), 'mobile readiness should reflect automation state');

    const approvalRequest = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'prepare to create a file called mobile_approval_test.txt in the Sunday Workspace and request approval before writing it'
    });
    assert.strictEqual(approvalRequest.success, true, 'approval request should be accepted');
    assert.match(approvalRequest.assistantMessage.content, /Reply approve/i, 'approval request should ask for a chat reply');
    const approvalListAfterRequest = await mobileCompanion.listApprovals(paired.deviceId);
    assert.ok(approvalListAfterRequest.approvals.some((item) => item.action === 'mobile_requested_approval'), 'explicit mobile approval should be visible');
    const approvalChatDecision = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'deny'
    });
    assert.strictEqual(approvalChatDecision.success, true, 'chat approval decision should succeed');
    assert.match(approvalChatDecision.assistantMessage.content, /Denied/i, 'chat approval decision should acknowledge denial');

    const observableTask = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: chatCreated.chat.chatId,
        input: 'start a small task that takes a few steps so I can watch progress'
    });
    assert.strictEqual(observableTask.success, true, 'observable task should start');
    assert.strictEqual(observableTask.command.accepted, true, 'observable task should be tracked as a task');
    assert.ok(observableTask.command.taskId, 'observable task should return a task id');

    const autoTitleChat = await mobileCompanion.createConversation({
        deviceId: paired.deviceId,
        title: 'New SUNDAY thread'
    });
    const autoTitleMessage = await mobileCompanion.submitChatMessage({
        device: auth.device,
        chatId: autoTitleChat.chat.chatId,
        input: 'plan a weekend workout routine'
    });
    assert.strictEqual(autoTitleMessage.chat.title, 'Workout Plan', 'generic chat title should auto-update from the topic');

    const pinned = await mobileCompanion.pinConversation(chatCreated.chat.chatId, true);
    assert.strictEqual(pinned.chat.pinned, true, 'chat should be pinnable');
    const renamed = await mobileCompanion.updateConversation(chatCreated.chat.chatId, { title: `${marker} renamed` });
    assert.strictEqual(renamed.chat.title, `${marker} renamed`, 'chat should be renameable');
    const chats = await mobileCompanion.listConversations({ deviceId: paired.deviceId, includeArchived: true });
    assert.ok(chats.chats.some((chat) => chat.chatId === chatCreated.chat.chatId), 'chat should list for device');

    const liveSnapshot = await mobileCompanion.getLiveSnapshot({ after: 0, limit: 500 });
    assert.ok(liveSnapshot.events.some((event) => event.chatId === chatCreated.chat.chatId), 'live snapshot should include chat events');

    const suggestionResult = await mobileCompanion.listSuggestions(paired.deviceId, chatCreated.chat.chatId);
    assert.ok(suggestionResult.suggestions.length > 0, 'mobile suggestions should be available');

    const archived = await mobileCompanion.archiveConversation(chatCreated.chat.chatId);
    assert.strictEqual(archived.chat.status, 'archived', 'chat should archive');
    const deleted = await mobileCompanion.deleteConversation(chatCreated.chat.chatId);
    assert.strictEqual(deleted.chat.status, 'deleted', 'chat should soft-delete');

    const saved = await mobileCompanion.saveOutput({
        commandId: null,
        title: marker,
        content: '# Mobile V3 test\n\nSUNDAY saved this from a simulated phone.',
        extension: 'md',
        mimeType: 'text/markdown'
    });
    assert.strictEqual(saved.success, true, 'output should save');
    assert.ok(fs.existsSync(saved.output.filePath), 'saved output should exist');

    const output = await mobileCompanion.getOutput(saved.output.outputId);
    assert.strictEqual(output.success, true, 'saved output should be readable');
    assert.ok(output.output.content.includes('Mobile V3 test'), 'output preview should include content');

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sunday-mobile-v3-'));
    const notePath = path.join(tempDir, `${marker}.txt`);
    fs.writeFileSync(notePath, 'SUNDAY V3 mobile companion lets the phone send remote commands, track tasks, and save reports on the desktop.', 'utf8');

    const commandId = await mobileCompanion.createCommand(paired.deviceId, `Summarize ${marker}.txt`);
    const taskId = `test_task_${Date.now()}`;
    const fileResult = await mobileCompanion.runMobileTask({
        taskId,
        commandId,
        device: auth.device,
        input: `Summarize ${notePath} and save a report.`
    });
    assert.strictEqual(fileResult.success, true, 'file command should summarize text-like files');
    assert.ok(fileResult.output?.filePath, 'file command should save report path');
    assert.ok(fs.existsSync(fileResult.output.filePath), 'summary report should exist');

    const reportCommandId = await mobileCompanion.createCommand(paired.deviceId, `${marker} AI report`);
    const reportTaskId = `test_report_${Date.now()}`;
    const reportResult = await mobileCompanion.runMobileTask({
        taskId: reportTaskId,
        commandId: reportCommandId,
        device: auth.device,
        input: `Write a very detailed 1000 word report on AI and save it. ${marker}`
    });
    assert.strictEqual(reportResult.success, true, 'long save command should complete');
    assert.ok(reportResult.output?.filePath, 'long save command should return an output path');
    const savedReport = fs.readFileSync(reportResult.output.filePath, 'utf8');
    assert.ok(savedReport.includes('Detailed Report on AI'), 'saved report should have a real title');
    assert.ok(!/Nora saved that to memory/i.test(savedReport), 'saved report must not contain memory acknowledgement');
    assert.ok(savedReport.trim().split(/\s+/).length >= 700, '1000 word report request should save a substantial document');

    const mobileOutputCommandId = await mobileCompanion.createCommand(paired.deviceId, `${marker} mobile outputs note`);
    const mobileOutputResult = await mobileCompanion.runMobileTask({
        taskId: `test_mobile_outputs_${Date.now()}`,
        commandId: mobileOutputCommandId,
        device: auth.device,
        input: `create a one paragraph note about focus and save it to mobile outputs. ${marker}`
    });
    assert.strictEqual(mobileOutputResult.success, true, 'mobile outputs note should complete');
    assert.ok(mobileOutputResult.output.filePath.includes('Mobile Outputs'), 'mobile outputs note should save to Mobile Outputs');
    assert.notStrictEqual(mobileOutputResult.destination?.type, 'apple_notes', 'mobile outputs request should not create Apple Notes');

    const pdfCommandId = await mobileCompanion.createCommand(paired.deviceId, `${marker} PDF essay`);
    const pdfTaskId = `test_pdf_${Date.now()}`;
    const pdfResult = await mobileCompanion.runMobileTask({
        taskId: pdfTaskId,
        commandId: pdfCommandId,
        device: auth.device,
        input: `Write an essay on love and save it in .pdf form. ${marker}`
    });
    assert.strictEqual(pdfResult.success, true, 'PDF save command should complete');
    assert.strictEqual(pdfResult.requestedOutput.extension, 'pdf', 'PDF request should detect pdf output');
    assert.ok(pdfResult.output.filePath.endsWith('.pdf'), 'PDF output should have .pdf extension');
    assert.strictEqual(pdfResult.output.format, 'pdf', 'PDF output should include format metadata');
    assert.strictEqual(pdfResult.output.openableOnMac, true, 'PDF output should be openable on Mac');
    const pdfHeader = fs.readFileSync(pdfResult.output.filePath).subarray(0, 5).toString('utf8');
    assert.strictEqual(pdfHeader, '%PDF-', 'PDF output should be a real PDF file');

    const locations = await mobileCompanion.listLocations();
    assert.ok(locations.safeLocations.some((location) => location.id === 'desktop'), 'safe locations should include Desktop');
    assert.ok(locations.safeLocations.some((location) => location.id === 'downloads'), 'safe locations should include Downloads');
    const typoLocation = mobileCompanion._private.extractRequestedSaveLocation('write an essay and save to desktoo');
    assert.strictEqual(typoLocation.location.id, 'desktop', 'desktoo typo should resolve to Desktop');

    const blockedCommandId = await mobileCompanion.createCommand(paired.deviceId, `${marker} blocked path`);
    const blockedResult = await mobileCompanion.runMobileTask({
        taskId: `test_blocked_${Date.now()}`,
        commandId: blockedCommandId,
        device: auth.device,
        input: `Write an essay on love and save it to /System/test.pdf. ${marker}`
    });
    assert.strictEqual(blockedResult.status, 'blocked', 'protected system path should be blocked');

    const inbox = await mobileCompanion.enqueueInboxCommand({
        device: auth.device,
        input: `What is photosynthesis? ${marker}`,
        runNow: false
    });
    assert.strictEqual(inbox.success, true, 'inbox command should queue');
    const inboxList = await mobileCompanion.listInbox(auth.device.deviceId);
    assert.ok(inboxList.inbox.some((item) => item.inboxId === inbox.inboxId), 'queued inbox command should be listed');

    const approval = await mobileCompanion.createApproval({
        deviceId: paired.deviceId,
        action: 'test_sensitive_action',
        riskLevel: 'ask_first',
        target: marker
    });
    assert.strictEqual(approval.success, true, 'approval should be created');
    const approvals = await mobileCompanion.listApprovals(paired.deviceId);
    assert.ok(approvals.approvals.some((item) => item.approvalId === approval.approvalId), 'approval should be visible to mobile');
    const denied = await mobileCompanion.decideApproval(approval.approvalId, 'deny');
    assert.strictEqual(denied.success, true, 'approval should be deniable');
    assert.strictEqual(denied.status, 'denied', 'approval status should be denied');

    const stopped = await mobileCompanion.emergencyStop();
    assert.strictEqual(stopped.success, true, 'emergency stop should return success');

    await mobileCompanion.revokeDevice(paired.deviceId);
    await mobileCompanion.revokeDevice(permanentPaired.deviceId);
    const revokedAuth = await mobileCompanion.authenticateRequest({
        headers: {
            authorization: `Bearer ${paired.deviceId}:${paired.token}`
        }
    });
    assert.strictEqual(revokedAuth.success, false, 'revoked device should not authenticate');

    try {
        fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    await mobileCompanion.cleanupTestArtifacts(marker);

    console.log('Mobile companion tests passed.');
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
