const assert = require('assert');
const webSearchTool = require('../tools/webSearchTool');

async function run() {
    const original = {
        fetchOpenAINewsResults: webSearchTool.fetchOpenAINewsResults.bind(webSearchTool),
        fetchDuckDuckGoSearch: webSearchTool.fetchDuckDuckGoSearch.bind(webSearchTool),
        fetchWikipediaRoleSummary: webSearchTool.fetchWikipediaRoleSummary.bind(webSearchTool),
        fetchWikipediaSearchResults: webSearchTool.fetchWikipediaSearchResults.bind(webSearchTool)
    };

    try {
        webSearchTool.searchCache.clear();

        let openAiSourceCalls = 0;
        webSearchTool.fetchOpenAINewsResults = async (query) => {
            openAiSourceCalls += 1;
            return {
                success: true,
                query,
                source: 'openai-news',
                results: [{
                    title: 'OpenAI launches new feature',
                    snippet: 'Latest posts from OpenAI News.',
                    url: 'https://openai.com/news/',
                    source: 'openai.com'
                }]
            };
        };
        webSearchTool.fetchDuckDuckGoSearch = async () => ({ success: true, source: 'duckduckgo', results: [] });
        webSearchTool.fetchWikipediaRoleSummary = async () => ({ success: true, source: 'wikipedia-summary', results: [] });
        webSearchTool.fetchWikipediaSearchResults = async () => ({ success: true, source: 'wikipedia', results: [] });

        const openAiNews = await webSearchTool.search('What is the latest OpenAI news?');
        assert.strictEqual(openAiNews.source, 'openai-news', 'OpenAI news queries should prefer the direct OpenAI source');
        assert.strictEqual(openAiSourceCalls, 1, 'OpenAI source should be called once');

        const openAiNewsCached = await webSearchTool.search('What is the latest OpenAI news?');
        assert.strictEqual(openAiNewsCached.cached, true, 'Repeated live queries should come from cache');
        assert.strictEqual(openAiSourceCalls, 1, 'Cached results should avoid a second network provider call');

        webSearchTool.searchCache.clear();

        let wikiRoleCalls = 0;
        webSearchTool.fetchOpenAINewsResults = original.fetchOpenAINewsResults;
        webSearchTool.fetchDuckDuckGoSearch = async () => ({ success: true, source: 'duckduckgo', results: [] });
        webSearchTool.fetchWikipediaRoleSummary = async (entity, query) => {
            wikiRoleCalls += 1;
            return {
                success: true,
                query,
                source: 'wikipedia-summary',
                results: [{
                    title: entity,
                    snippet: 'OpenAI is an American artificial intelligence organization whose CEO is Sam Altman.',
                    url: 'https://en.wikipedia.org/wiki/OpenAI',
                    source: 'en.wikipedia.org'
                }]
            };
        };
        webSearchTool.fetchWikipediaSearchResults = async () => ({ success: true, source: 'wikipedia', results: [] });

        const ceoResult = await webSearchTool.search('Who is the CEO of OpenAI?');
        assert.strictEqual(ceoResult.source, 'wikipedia-summary', 'Role-holder queries should fall back to Wikipedia summaries');
        assert.strictEqual(wikiRoleCalls, 1, 'Wikipedia role summary should be queried once');

        webSearchTool.searchCache.clear();

        webSearchTool.fetchOpenAINewsResults = async () => ({ success: true, source: 'openai-news', results: [] });
        webSearchTool.fetchDuckDuckGoSearch = async () => ({
            success: true,
            source: 'duckduckgo',
            results: [{
                title: 'The Opera News',
                snippet: 'Wikipedia page about Opera News.',
                url: 'https://en.wikipedia.org/wiki/The_Opera_News',
                source: 'en.wikipedia.org'
            }]
        });
        webSearchTool.fetchWikipediaRoleSummary = async () => ({ success: true, source: 'wikipedia-summary', results: [] });
        webSearchTool.fetchWikipediaSearchResults = async () => ({
            success: true,
            source: 'wikipedia',
            results: [{
                title: 'The Opera News',
                snippet: 'Wikipedia page about Opera News.',
                url: 'https://en.wikipedia.org/wiki/The_Opera_News',
                source: 'en.wikipedia.org'
            }]
        });

        const filteredNews = await webSearchTool.search('What is the latest OpenAI news?');
        assert.strictEqual(filteredNews.results.length, 0, 'Fresh OpenAI news should reject irrelevant Wikipedia-style fallback results');
    } finally {
        webSearchTool.fetchOpenAINewsResults = original.fetchOpenAINewsResults;
        webSearchTool.fetchDuckDuckGoSearch = original.fetchDuckDuckGoSearch;
        webSearchTool.fetchWikipediaRoleSummary = original.fetchWikipediaRoleSummary;
        webSearchTool.fetchWikipediaSearchResults = original.fetchWikipediaSearchResults;
        webSearchTool.searchCache.clear();
    }

    console.log('live web providers ok');
}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});
