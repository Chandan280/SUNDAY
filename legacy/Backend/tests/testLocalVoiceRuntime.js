const assert = require('assert');
process.env.SUNDAY_DISABLE_VOICE_BACKGROUND_WARMUP = '1';
const voiceTool = require('../tools/voiceTool');

(async () => {
  try {
    const deps = await voiceTool.checkDependencies();
    assert.ok(deps.preferred && deps.preferred.ready, 'Preferred local voice stack should be ready');

    const synth = await voiceTool.synthesizeToAudio('Hello from Sunday. This is a local voice test.');
    assert.ok(synth.success, synth.error || 'Synthesis should succeed');
    assert.ok(synth.audioBase64 && synth.audioBase64.length > 1000, 'Expected synthesized audio payload');

    const transcription = await voiceTool.transcribeAudioBase64(synth.audioBase64, {
      mimeType: synth.mimeType || 'audio/wav',
      language: 'en',
      modelSize: 'small'
    });
    assert.ok(transcription.success, transcription.error || 'Transcription should succeed');
    const normalized = String(transcription.transcription || '').toLowerCase();
    assert.ok(normalized.includes('hello') || normalized.includes('sunday'), `Unexpected transcription: ${transcription.transcription}`);

    console.log('local voice runtime ok');
  } finally {
    voiceTool.cleanupLocalVoiceRuntime();
  }
})().catch((error) => {
  voiceTool.cleanupLocalVoiceRuntime();
  console.error(error);
  process.exit(1);
});
