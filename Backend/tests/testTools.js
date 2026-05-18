// Tool Testing Script
const toolManager = require('../tools/toolManager');
const permissionSystem = require('../core/permissionSystem');

async function testFileTool() {
    console.log('Testing File Tool...');
    try {
        // Test write
        const writeResult = await toolManager.execute({
            tool: 'file',
            action: 'writeFile',
            args: {
                filePath: '/tmp/test_sunday.txt',
                content: 'Test content from Sunday'
            },
            timeout_ms: 5000,
            safety_level: 'guarded-write',
            retry_policy: {
                max_attempts: 1
            },
            task_id: 'test_file_write'
        });
        
        if (!writeResult.success || writeResult.tool !== 'file' || !writeResult.message || typeof writeResult.latency_ms !== 'number') {
            console.log('❌ File write failed');
            return false;
        }
        
        // Test read
        const readResult = await toolManager.execute({
            tool: 'file',
            action: 'readFile',
            args: {
                filePath: '/tmp/test_sunday.txt'
            },
            timeout_ms: 5000,
            safety_level: 'safe-read',
            retry_policy: {
                max_attempts: 1
            },
            task_id: 'test_file_read'
        });
        
        const passed = readResult.success && readResult.data?.content === 'Test content from Sunday';
        console.log('✅ File tool test passed:', passed);
        return passed;
    } catch (error) {
        console.log('❌ File tool test failed:', error.message);
        return false;
    }
}

async function testPermissionSystem() {
    console.log('Testing Permission System...');
    try {
        // Test dangerous operation detection
        const isDangerous = permissionSystem.isDangerousOperation('rm -rf /');
        const isSafe = !permissionSystem.isDangerousOperation('echo hello');
        
        const passed = isDangerous && isSafe;
        console.log('✅ Permission system test passed:', passed);
        return passed;
    } catch (error) {
        console.log('❌ Permission system test failed:', error.message);
        return false;
    }
}

async function testToolManager() {
    console.log('Testing Tool Manager...');
    try {
        const status = toolManager.getToolStatus();
        const passed = status.availableTools.length > 0 && status.availableTools.includes('browser') && status.availableTools.includes('terminal');
        console.log('✅ Tool manager test passed:', passed);
        return passed;
    } catch (error) {
        console.log('❌ Tool manager test failed:', error.message);
        return false;
    }
}

async function testStructuredContract() {
    console.log('Testing Structured ToolManager contract...');
    try {
        const events = [];
        const result = await toolManager.execute({
            tool: 'file',
            action: 'readFile',
            args: {
                filePath: '/tmp/test_sunday.txt'
            },
            timeout_ms: 5000,
            safety_level: 'safe-read',
            retry_policy: {
                max_attempts: 1
            },
            task_id: 'contract_test',
            event_sink: (event, content, details) => {
                events.push({ event, content, details });
            }
        });

        const passed = (
            result.success &&
            result.tool === 'file' &&
            result.action === 'readFile' &&
            result.task_id === 'contract_test' &&
            typeof result.message === 'string' &&
            typeof result.latency_ms === 'number' &&
            events.some(event => event.event === 'tool_start') &&
            events.some(event => event.event === 'tool_result')
        );

        console.log('✅ Structured contract test passed:', passed);
        return passed;
    } catch (error) {
        console.log('❌ Structured contract test failed:', error.message);
        return false;
    }
}

async function testTimeoutHandling() {
    console.log('Testing timeout handling...');
    try {
        const result = await toolManager.execute({
            tool: 'terminal',
            action: 'executeCommand',
            args: {
                command: 'sleep 1'
            },
            timeout_ms: 100,
            safety_level: 'shell-guarded',
            retry_policy: {
                max_attempts: 1
            },
            task_id: 'timeout_test'
        });

        const passed = !result.success && result.error_code === 'TOOL_TIMEOUT' && result.recoverable === true;
        console.log('✅ Timeout handling test passed:', passed);
        return passed;
    } catch (error) {
        console.log('❌ Timeout handling test failed:', error.message);
        return false;
    }
}

async function runAllTests() {
    console.log('\n=== Running Tool Tests ===\n');
    
    const results = {
        fileTool: await testFileTool(),
        permissionSystem: await testPermissionSystem(),
        toolManager: await testToolManager(),
        structuredContract: await testStructuredContract(),
        timeoutHandling: await testTimeoutHandling()
    };
    
    console.log('\n=== Test Summary ===');
    const passed = Object.values(results).filter(r => r).length;
    const total = Object.keys(results).length;
    console.log(`Passed: ${passed}/${total}`);
    
    return results;
}

if (require.main === module) {
    runAllTests().then(results => {
        process.exit(Object.values(results).every(r => r) ? 0 : 1);
    });
}

module.exports = {
    testFileTool,
    testPermissionSystem,
    testToolManager,
    testStructuredContract,
    testTimeoutHandling,
    runAllTests
};
