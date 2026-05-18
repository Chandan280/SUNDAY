const assert = require('assert');
const { CacheManager } = require('../core/cacheManager');

async function run() {
    const cache = new CacheManager(5);
    cache.set('fresh', { ok: true }, 1000);
    assert.deepStrictEqual(cache.get('fresh'), { ok: true }, 'Fresh entries should be returned');

    cache.set('expired', { stale: true }, 5);
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.strictEqual(cache.get('expired'), null, 'Expired entries should not be returned');
    assert.strictEqual(cache.has('expired'), false, 'Expired entries should be removed from the cache');

    console.log('cache manager ttl ok');
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
