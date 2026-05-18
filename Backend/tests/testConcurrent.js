// Concurrent Request Testing Script
const http = require('http');

const BASE_URL = 'http://localhost:3001';
const ENDPOINTS = [
    { method: 'GET', path: '/api/health' },
    { method: 'GET', path: '/api/diagnostics' },
    { method: 'GET', path: '/api/tools' },
    { method: 'GET', path: '/api/logs?limit=10' },
    { method: 'GET', path: '/api/performance/stats' },
    { method: 'GET', path: '/api/backups' },
    { method: 'GET', path: '/api/confirmations' }
];

function makeRequest(endpoint) {
    return new Promise((resolve, reject) => {
        const url = new URL(endpoint.path, BASE_URL);
        const options = {
            method: endpoint.method,
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            headers: {
                'Content-Type': 'application/json'
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                resolve({
                    path: endpoint.path,
                    status: res.statusCode,
                    success: res.statusCode >= 200 && res.statusCode < 300
                });
            });
        });

        req.on('error', (err) => {
            resolve({
                path: endpoint.path,
                status: 0,
                success: false,
                error: err.message
            });
        });

        req.setTimeout(5000, () => {
            req.destroy();
            resolve({
                path: endpoint.path,
                status: 0,
                success: false,
                error: 'Timeout'
            });
        });

        req.end();
    });
}

async function testConcurrentRequests(concurrency = 10, iterations = 5) {
    console.log(`\n=== Concurrent Request Testing ===`);
    console.log(`Concurrency: ${concurrency}, Iterations: ${iterations}\n`);

    const allResults = [];
    let totalRequests = 0;
    let successfulRequests = 0;

    for (let i = 0; i < iterations; i++) {
        console.log(`Iteration ${i + 1}/${iterations}...`);
        
        const promises = [];
        for (let j = 0; j < concurrency; j++) {
            const endpoint = ENDPOINTS[j % ENDPOINTS.length];
            promises.push(makeRequest(endpoint));
            totalRequests++;
        }

        const results = await Promise.all(promises);
        allResults.push(...results);
        
        const iterationSuccess = results.filter(r => r.success).length;
        successfulRequests += iterationSuccess;
        
        console.log(`  Requests: ${results.length}, Success: ${iterationSuccess}, Failed: ${results.length - iterationSuccess}`);
        
        // Log first few errors for debugging
        const errors = results.filter(r => !r.success);
        if (errors.length > 0 && i === 0) {
            console.log('  Sample errors:');
            errors.slice(0, 3).forEach(err => {
                console.log(`    ${err.path}: ${err.error || `Status ${err.status}`}`);
            });
        }
        
        // Longer delay between iterations to avoid rate limit
        await new Promise(resolve => setTimeout(resolve, 2000));
    }

    console.log('\n=== Test Summary ===');
    console.log(`Total Requests: ${totalRequests}`);
    console.log(`Successful: ${successfulRequests} (${((successfulRequests / totalRequests) * 100).toFixed(2)}%)`);
    console.log(`Failed: ${totalRequests - successfulRequests} (${(((totalRequests - successfulRequests) / totalRequests) * 100).toFixed(2)}%)`);

    // Check for specific endpoint failures
    const endpointFailures = {};
    allResults.forEach(result => {
        if (!result.success) {
            endpointFailures[result.path] = (endpointFailures[result.path] || 0) + 1;
        }
    });

    if (Object.keys(endpointFailures).length > 0) {
        console.log('\nEndpoint Failures:');
        Object.entries(endpointFailures).forEach(([path, count]) => {
            console.log(`  ${path}: ${count} failures`);
        });
    }

    const successRate = successfulRequests / totalRequests;
    return {
        totalRequests,
        successfulRequests,
        failedRequests: totalRequests - successfulRequests,
        successRate,
        passed: successRate >= 0.95 // 95% success rate threshold
    };
}

// Run tests if called directly
if (require.main === module) {
    testConcurrentRequests(5, 5).then(result => {
        console.log(`\nTest Result: ${result.passed ? 'PASSED ✅' : 'FAILED ❌'}`);
        process.exit(result.passed ? 0 : 1);
    });
}

module.exports = { testConcurrentRequests };
