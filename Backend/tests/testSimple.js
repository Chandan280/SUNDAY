// Simple single request test
const http = require('http');

function testHealthEndpoint() {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'localhost',
            port: 3001,
            path: '/api/health',
            method: 'GET',
            timeout: 10000
        };

        console.log('Testing /api/health endpoint...');
        
        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                console.log(`Status: ${res.statusCode}`);
                console.log('Response:', data);
                resolve({ success: true, status: res.statusCode, data });
            });
        });

        req.on('error', (err) => {
            console.error('Error:', err.message);
            resolve({ success: false, error: err.message });
        });

        req.on('timeout', () => {
            console.error('Timeout after 10 seconds');
            req.destroy();
            resolve({ success: false, error: 'Timeout' });
        });

        req.end();
    });
}

testHealthEndpoint().then(result => {
    console.log('Test Result:', result.success ? 'PASSED ✅' : 'FAILED ❌');
    process.exit(result.success ? 0 : 1);
});
