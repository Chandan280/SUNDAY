// Test Memory System - End-to-end test
const memoryDb = require('../memory/db');
const novaAgent = require('../agents/nova');

async function testMemorySystem() {
    console.log('=== Testing Memory System ===\n');
    const uniqueMemoryEntry = 'Memory test marker: Orion enjoys cardamom coffee during late-night planning';
    const uniqueConversationEntry = 'Memory test conversation: Orion asked about cardamom coffee habits';
    
    // Initialize database
    console.log('1. Initializing database...');
    memoryDb.initDB();
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Check initial state
    console.log('2. Checking initial memory state...');
    const stats = await memoryDb.getMemoryStats();
    console.log('   Memory Stats:', JSON.stringify(stats, null, 2));
    
    // Test adding a conversation
    console.log('\n3. Adding test conversation...');
    await memoryDb.addConversationEntry('user', 'My name is John and I love coffee');
    await memoryDb.addConversationEntry('assistant', 'Hello John! I\'ll remember that you love coffee.');
    await memoryDb.addConversationEntry('user', uniqueConversationEntry);
    await memoryDb.addConversationEntry('assistant', 'Noted. Orion and cardamom coffee are now in the memory test conversation.');
    
    // Test adding a memory entry
    console.log('4. Adding memory entry...');
    await memoryDb.addMemoryEntry('User name is John', 'preference', 80, ['user-info']);
    await memoryDb.addMemoryEntry('User loves coffee', 'preference', 70, ['user-info']);
    await memoryDb.addMemoryEntry(uniqueMemoryEntry, 'preference', 95, ['memory-test', 'orion']);
    await memoryDb.setUserPreference('favorite_drink', 'coffee', 'test');
    await memoryDb.saveProjectContext('sunday', 'Improving memory and task persistence');
    await memoryDb.upsertTaskRun({
        taskId: 'task_memory_test',
        agent: 'Milo',
        description: 'Remember user preferences',
        status: 'in_progress',
        plan: { test: true },
        steps: [{ id: 1, description: 'Store preference', status: 'completed' }],
        results: [{ id: 1, success: true }],
        metadata: { source: 'test' }
    });
    await memoryDb.addTaskSnapshot('task_memory_test', 'Remember user preferences', 'in_progress', { category: 'task' });
    
    // Check updated state
    console.log('5. Checking updated memory state...');
    const updatedStats = await memoryDb.getMemoryStats();
    console.log('   Updated Stats:', JSON.stringify(updatedStats, null, 2));
    
    // Test retrieving conversations
    console.log('\n6. Retrieving recent conversations...');
    const conversations = await memoryDb.getRecentConversations(5);
    console.log('   Recent conversations:', JSON.stringify(conversations, null, 2));
    
    // Test searching memory
    console.log('\n7. Searching memory by keyword...');
    const memories = await memoryDb.searchMemoryByKeyword('Orion', 5);
    console.log('   Found memories:', JSON.stringify(memories, null, 2));

    console.log('\n8. Searching memory with multi-term ranking...');
    const rankedMemories = await memoryDb.searchMemoryByKeyword('orion cardamom coffee', 5);
    console.log('   Ranked memories:', JSON.stringify(rankedMemories, null, 2));

    console.log('\n9. Searching related conversations...');
    const relatedConversations = await memoryDb.searchConversationsByKeyword('orion cardamom coffee', 5);
    console.log('   Related conversations:', JSON.stringify(relatedConversations, null, 2));

    console.log('\n10. Reading enriched memory snapshot...');
    const fullMemory = await memoryDb.getMemory();
    console.log('   Active tasks:', JSON.stringify(fullMemory.activeTasks, null, 2));
    console.log('   Preferences:', JSON.stringify(fullMemory.preferences, null, 2));
    console.log('   Project contexts:', JSON.stringify(fullMemory.projectContexts, null, 2));

    // Test Nova agent memory context
    console.log('\n11. Testing Nova agent memory context...');
    const memoryContext = await novaAgent.getMemoryContext('Do you remember Orion cardamom coffee?');
    console.log('   Memory context:', memoryContext);
    
    // Test Nova agent with a question
    console.log('\n12. Testing Nova agent response...');
    const testInput = 'What is my name?';
    const result = await novaAgent.process(testInput);
    console.log('   Agent response:', JSON.stringify(result, null, 2));

    const passChecks = [
        updatedStats.taskRuns >= 1,
        updatedStats.activeTaskRuns >= 1,
        Boolean(fullMemory.preferences.favorite_drink),
        fullMemory.activeTasks.some(task => task.taskId === 'task_memory_test'),
        fullMemory.projectContexts.some(project => project.key === 'sunday'),
        memories.some(memory => memory.content === uniqueMemoryEntry),
        rankedMemories.some(memory => memory.content === uniqueMemoryEntry),
        relatedConversations.some(entry => entry.content === uniqueConversationEntry),
        memoryContext.some(entry => entry.includes('Orion') || entry.includes('cardamom coffee'))
    ];

    const passed = passChecks.every(Boolean);
    console.log('\n13. Assertions:', passed ? 'PASSED ✅' : 'FAILED ❌');
    
    console.log('\n=== Memory System Test Complete ===');
    return passed;
}

testMemorySystem()
    .then(passed => process.exit(passed ? 0 : 1))
    .catch(error => {
        console.error(error);
        process.exit(1);
    });
