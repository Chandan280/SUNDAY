const assert = require('assert');
const webSearchTool = require('../tools/webSearchTool');

(async () => {
  assert.strictEqual(await webSearchTool.shouldUseWebSearch('What is photosynthesis?'), false, 'Evergreen knowledge should stay local');
  assert.strictEqual(await webSearchTool.shouldUseWebSearch('What is the latest OpenAI news?'), true, 'Latest/news requests should use live web');
  assert.strictEqual(await webSearchTool.shouldUseWebSearch('Who is the CEO of Microsoft?'), true, 'Role-holder queries should use live web');
  assert.strictEqual(await webSearchTool.shouldUseWebSearch('What time is it now?'), false, 'System clock questions should not use web search');
  assert.strictEqual(await webSearchTool.shouldUseWebSearch('Search the web for Apple stock price'), true, 'Explicit web search requests should use live web');

  console.log('live web heuristics ok');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
