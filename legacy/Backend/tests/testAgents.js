// Agent Testing Script
const novaAgent = require('../agents/nova');
const dexAgent = require('../agents/dex');
const miloAgent = require('../agents/milo');
const rexAgent = require('../agents/rex');
const noraAgent = require('../agents/nora');
const ivyAgent = require('../agents/ivy');

async function testNova() {
    console.log('Testing Nova Agent...');
    try {
        const result = await novaAgent.process('Hello, how are you?');
        console.log('✅ Nova test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Nova test failed:', error.message);
        return false;
    }
}

async function testNovaTemporalGrounding() {
    console.log('Testing Nova temporal grounding...');
    try {
        const result = await novaAgent.process('What day is it today');
        const expectedDate = new Intl.DateTimeFormat('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        }).format(new Date());

        const expectedYear = String(new Date().getFullYear());

        console.log('✅ Nova temporal test passed:', result.success);
        return result.success && result.response.includes(expectedYear) && result.response.includes(expectedDate);
    } catch (error) {
        console.log('❌ Nova temporal test failed:', error.message);
        return false;
    }
}

async function testDex() {
    console.log('Testing Dex Agent...');
    try {
        const result = await dexAgent.process('Write a function to add two numbers in JavaScript');
        console.log('✅ Dex test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Dex test failed:', error.message);
        return false;
    }
}

async function testMilo() {
    console.log('Testing Milo Agent...');
    try {
        const result = await miloAgent.process('Create a simple text file');
        console.log('✅ Milo test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Milo test failed:', error.message);
        return false;
    }
}

async function testRex() {
    console.log('Testing Rex Agent...');
    try {
        const result = await rexAgent.process('List running apps');
        console.log('✅ Rex test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Rex test failed:', error.message);
        return false;
    }
}

async function testNora() {
    console.log('Testing Nora Agent...');
    try {
        const result = await noraAgent.process('Remember that I like coffee');
        console.log('✅ Nora test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Nora test failed:', error.message);
        return false;
    }
}

async function testIvy() {
    console.log('Testing Ivy Agent...');
    try {
        const result = await ivyAgent.process('Draft a message to John saying hello');
        console.log('✅ Ivy test passed:', result.success);
        return result.success;
    } catch (error) {
        console.log('❌ Ivy test failed:', error.message);
        return false;
    }
}

async function runAllTests() {
    console.log('\n=== Running Agent Tests ===\n');
    
    const results = {
        nova: await testNova(),
        novaTemporal: await testNovaTemporalGrounding(),
        dex: await testDex(),
        milo: await testMilo(),
        rex: await testRex(),
        nora: await testNora(),
        ivy: await testIvy()
    };
    
    console.log('\n=== Test Summary ===');
    const passed = Object.values(results).filter(r => r).length;
    const total = Object.keys(results).length;
    console.log(`Passed: ${passed}/${total}`);
    
    return results;
}

// Run tests if called directly
if (require.main === module) {
    runAllTests().then(results => {
        process.exit(Object.values(results).every(r => r) ? 0 : 1);
    });
}

module.exports = {
    testNova,
    testNovaTemporalGrounding,
    testDex,
    testMilo,
    testRex,
    testNora,
    testIvy,
    runAllTests
};
