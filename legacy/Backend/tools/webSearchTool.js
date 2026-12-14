const https = require('https');
const actionLogger = require('../logs/actionLogger');
const { CacheManager } = require('../core/cacheManager');

class WebSearchTool {
    constructor() {
        this.name = 'webSearchTool';
        this.defaultTimeoutMs = 6000;
        this.defaultMaxResults = 5;
        this.userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
        this.searchCache = new CacheManager(100);
        this.searchCacheTtlMs = 5 * 60 * 1000;
    }

    async search(query, options = {}) {
        actionLogger.logAction('web_search', { query }, 'pending');

        const normalizedQuery = this.normalizeQuery(query);
        const maxResults = Number(options.maxResults) > 0 ? Number(options.maxResults) : this.defaultMaxResults;
        const cacheKey = this.buildCacheKey(normalizedQuery, maxResults);
        const cached = this.searchCache.get(cacheKey);

        if (cached) {
            actionLogger.logAction('web_search_cache_hit', {
                query: normalizedQuery,
                source: cached.source,
                resultCount: cached.results?.length || 0
            }, 'success');
            return {
                ...cached,
                cached: true
            };
        }

        const candidateQueries = this.buildSearchQueries(normalizedQuery);
        let lastOutcome = null;
        let lastFilteredResults = [];

        for (const candidateQuery of candidateQueries) {
            const providers = this.getProviderChain(candidateQuery, options);
            for (const provider of providers) {
                const outcome = await provider();
                lastOutcome = outcome;
                const filteredResults = this.filterResultsForQuery(outcome.results, candidateQuery, outcome.source);
                lastFilteredResults = filteredResults;
                if (outcome.success && filteredResults.length > 0) {
                    const result = {
                        ...outcome,
                        results: filteredResults,
                        query: candidateQuery,
                        originalQuery: normalizedQuery
                    };
                    this.searchCache.set(cacheKey, result, this.getSearchCacheTtl(normalizedQuery));
                    actionLogger.logAction('web_search', {
                        query,
                        usedQuery: candidateQuery,
                        source: outcome.source,
                        resultCount: outcome.results.length
                    }, 'success');
                    return result;
                }
            }
        }

        const emptyResult = {
            success: true,
            query: lastOutcome?.query || normalizedQuery,
            originalQuery: normalizedQuery,
            results: Array.isArray(lastFilteredResults) ? lastFilteredResults : [],
            source: lastOutcome?.source || 'web'
        };

        this.searchCache.set(cacheKey, emptyResult, 30 * 1000);
        actionLogger.logAction('web_search', {
            query,
            usedQuery: lastOutcome?.query || normalizedQuery,
            source: lastOutcome?.source || 'web',
            resultCount: emptyResult.results.length
        }, 'success');

        return emptyResult;
    }

    buildCacheKey(query = '', maxResults = this.defaultMaxResults) {
        return `live-search:${this.normalizeQuery(query).toLowerCase()}::${Number(maxResults) || this.defaultMaxResults}`;
    }

    getSearchCacheTtl(query = '') {
        if (this.isFreshnessSensitiveQuestion(query) || this.isExplicitSearchRequest(query)) {
            return this.searchCacheTtlMs;
        }
        return 15 * 60 * 1000;
    }

    getProviderChain(query, options = {}) {
        const providers = [];
        const freshnessSensitive = this.isFreshnessSensitiveQuestion(query);
        const openAiNews = this.shouldUseOpenAINewsSource(query);

        if (openAiNews) {
            providers.push(() => this.fetchOpenAINewsResults(query, options));
        }

        const roleEntity = this.extractRoleHolderEntity(query);
        if (roleEntity) {
            providers.push(() => this.fetchWikipediaRoleSummary(roleEntity, query, options));
        }

        providers.push(() => this.fetchDuckDuckGoSearch(query, options));

        if (!freshnessSensitive || roleEntity) {
            providers.push(() => this.fetchWikipediaSearchResults(query, options));
        }

        return providers;
    }

    async fetchDuckDuckGoSearch(query, options = {}) {
        const maxResults = Number(options.maxResults) > 0 ? Number(options.maxResults) : this.defaultMaxResults;
        const searchUrl = `https://html.duckduckgo.com/html/?kl=us-en&q=${encodeURIComponent(query)}`;

        try {
            const response = await this.fetchUrl(searchUrl, {
                headers: {
                    'accept-language': 'en-US,en;q=0.9'
                },
                timeoutMs: options.timeoutMs
            });

            if (!response.success) {
                return {
                    success: false,
                    query,
                    source: 'duckduckgo',
                    error: response.error || `HTTP ${response.statusCode || 'error'}`
                };
            }

            return {
                success: true,
                query,
                results: this.parseDuckDuckGoResults(response.body, maxResults),
                source: 'duckduckgo'
            };
        } catch (error) {
            actionLogger.logError(error, { query, provider: 'duckduckgo' });
            return {
                success: false,
                query,
                source: 'duckduckgo',
                error: error.message
            };
        }
    }

    async fetchWikipediaSearchResults(query, options = {}) {
        const maxResults = Number(options.maxResults) > 0 ? Number(options.maxResults) : this.defaultMaxResults;
        const url = `https://en.wikipedia.org/w/api.php?action=opensearch&limit=${maxResults}&namespace=0&format=json&search=${encodeURIComponent(query)}`;

        try {
            const response = await this.fetchJson(url, options);
            if (!response.success || !Array.isArray(response.data)) {
                return {
                    success: false,
                    query,
                    source: 'wikipedia',
                    error: response.error || 'Invalid Wikipedia response'
                };
            }

            const titles = Array.isArray(response.data[1]) ? response.data[1] : [];
            const snippets = Array.isArray(response.data[2]) ? response.data[2] : [];
            const urls = Array.isArray(response.data[3]) ? response.data[3] : [];
            const results = [];

            for (let index = 0; index < titles.length && results.length < maxResults; index += 1) {
                const title = String(titles[index] || '').trim();
                const snippet = this.decodeHtmlEntities(String(snippets[index] || '').trim());
                const resultUrl = String(urls[index] || '').trim();
                if (!title || !resultUrl) {
                    continue;
                }

                results.push({
                    title,
                    snippet,
                    url: resultUrl,
                    source: 'en.wikipedia.org'
                });
            }

            return {
                success: true,
                query,
                results,
                source: 'wikipedia'
            };
        } catch (error) {
            actionLogger.logError(error, { query, provider: 'wikipedia' });
            return {
                success: false,
                query,
                source: 'wikipedia',
                error: error.message
            };
        }
    }

    async fetchWikipediaRoleSummary(entity, query, options = {}) {
        const searchOutcome = await this.fetchWikipediaSearchResults(entity, {
            ...options,
            maxResults: 3
        });

        if (!searchOutcome.success || !Array.isArray(searchOutcome.results) || searchOutcome.results.length === 0) {
            return searchOutcome;
        }

        for (const candidate of searchOutcome.results) {
            const pageTitle = this.extractWikipediaPageTitle(candidate.url || candidate.title);
            if (!pageTitle) {
                continue;
            }

            const summaryOutcome = await this.fetchWikipediaSummary(pageTitle, options);
            if (!summaryOutcome.success || !summaryOutcome.result) {
                continue;
            }

            if (this.summaryLooksUsefulForRoleQuery(summaryOutcome.result.snippet, query)) {
                return {
                    success: true,
                    query,
                    results: [summaryOutcome.result],
                    source: 'wikipedia-summary'
                };
            }
        }

        return {
            success: true,
            query,
            results: [],
            source: 'wikipedia-summary'
        };
    }

    async fetchWikipediaSummary(pageTitle, options = {}) {
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`;

        try {
            const response = await this.fetchJson(url, options);
            if (!response.success || !response.data || typeof response.data !== 'object') {
                return {
                    success: false,
                    source: 'wikipedia-summary',
                    error: response.error || 'Invalid Wikipedia summary response'
                };
            }

            const title = String(response.data.title || pageTitle).trim();
            const snippet = String(response.data.extract || '').replace(/\s+/g, ' ').trim();
            const summaryUrl = String(response.data.content_urls?.desktop?.page || response.data.content_urls?.mobile?.page || '').trim();

            if (!title || !snippet) {
                return {
                    success: false,
                    source: 'wikipedia-summary',
                    error: 'Wikipedia summary was empty'
                };
            }

            return {
                success: true,
                source: 'wikipedia-summary',
                result: {
                    title,
                    snippet,
                    url: summaryUrl || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`,
                    source: 'en.wikipedia.org'
                }
            };
        } catch (error) {
            actionLogger.logError(error, { pageTitle, provider: 'wikipedia-summary' });
            return {
                success: false,
                source: 'wikipedia-summary',
                error: error.message
            };
        }
    }

    async fetchOpenAINewsResults(query, options = {}) {
        try {
            const response = await this.fetchUrl('https://openai.com/news/', {
                headers: {
                    'accept-language': 'en-US,en;q=0.9'
                },
                timeoutMs: options.timeoutMs
            });

            if (!response.success || !response.body) {
                return {
                    success: false,
                    query,
                    source: 'openai-news',
                    error: response.error || `HTTP ${response.statusCode || 'error'}`
                };
            }

            const results = this.parseOpenAINewsResults(response.body, Number(options.maxResults) || this.defaultMaxResults);
            return {
                success: true,
                query,
                results,
                source: 'openai-news'
            };
        } catch (error) {
            actionLogger.logError(error, { query, provider: 'openai-news' });
            return {
                success: false,
                query,
                source: 'openai-news',
                error: error.message
            };
        }
    }

    async fetchJson(url, options = {}) {
        const response = await this.fetchUrl(url, {
            headers: {
                'accept': 'application/json'
            },
            timeoutMs: options.timeoutMs
        });

        if (!response.success) {
            return response;
        }

        try {
            return {
                success: true,
                statusCode: response.statusCode,
                data: JSON.parse(response.body)
            };
        } catch (error) {
            return {
                success: false,
                statusCode: response.statusCode,
                error: `Invalid JSON response: ${error.message}`
            };
        }
    }

    async fetchUrl(url, options = {}, redirectCount = 0) {
        const timeoutMs = Number(options.timeoutMs) || this.defaultTimeoutMs;
        const headers = {
            'user-agent': this.userAgent,
            ...options.headers
        };

        return new Promise((resolve) => {
            const request = https.get(url, { headers }, (res) => {
                const statusCode = Number(res.statusCode) || 0;
                const location = res.headers.location;

                if (statusCode >= 300 && statusCode < 400 && location && redirectCount < 3) {
                    const redirectedUrl = new URL(location, url).toString();
                    res.resume();
                    resolve(this.fetchUrl(redirectedUrl, options, redirectCount + 1));
                    return;
                }

                let data = '';
                res.setEncoding('utf8');
                res.on('data', (chunk) => {
                    data += chunk;
                });

                res.on('end', () => {
                    resolve({
                        success: statusCode >= 200 && statusCode < 300,
                        statusCode,
                        body: data,
                        url
                    });
                });
            });

            request.setTimeout(timeoutMs, () => {
                request.destroy(new Error('Web request timed out'));
            });

            request.on('error', (error) => {
                resolve({
                    success: false,
                    error: error.message,
                    url
                });
            });
        });
    }

    normalizeQuery(query = '') {
        return String(query || '').trim().replace(/\s+/g, ' ');
    }

    buildSearchQueries(query = '') {
        const normalized = this.normalizeQuery(query);
        const variants = [normalized];
        const cleaned = normalized.replace(/[?]/g, '').trim();
        const lowered = cleaned.toLowerCase();

        let rewritten = cleaned
            .replace(/^(what is|what's|tell me|give me|show me)\s+/i, '')
            .replace(/^(who is|who's)\s+the\s+/i, '')
            .replace(/\b(latest|current|recent|today's|todays|today)\b/ig, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        if (/^ceo of /i.test(rewritten)) {
            rewritten = `${rewritten.replace(/^ceo of /i, '').trim()} CEO`;
        }

        if (/^(president|prime minister|governor|mayor) of /i.test(rewritten)) {
            rewritten = rewritten.replace(/^(president|prime minister|governor|mayor) of /i, (_, title) => `${cleaned.replace(/[?]/g, '').replace(/^who is the /i, '').replace(/^who is /i, '')}`);
        }

        if (/\bnews\b/i.test(lowered) && !/\bnews\b/i.test(rewritten)) {
            rewritten = `${rewritten} news`.trim();
        }

        if (rewritten && rewritten !== normalized) {
            variants.push(rewritten);
        }

        if (/\bnews\b/i.test(lowered)) {
            const subjectOnly = cleaned
                .replace(/^(what is|what's|tell me|give me|show me)\s+(the\s+)?/i, '')
                .replace(/\b(latest|current|recent)\b/ig, ' ')
                .replace(/\bnews\b/ig, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            if (subjectOnly) {
                variants.push(`${subjectOnly} news`);
            }
        }

        return [...new Set(variants.filter(Boolean))];
    }

    decodeHtmlEntities(text = '') {
        return String(text || '')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, '\'')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&#x27;/g, '\'')
            .replace(/&#x2F;/g, '/');
    }

    extractResolvedUrl(rawUrl = '') {
        try {
            const parsed = new URL(rawUrl, 'https://duckduckgo.com');
            const uddg = parsed.searchParams.get('uddg');
            if (uddg) {
                return decodeURIComponent(uddg);
            }

            return parsed.toString();
        } catch (error) {
            return rawUrl;
        }
    }

    extractSourceLabel(url = '') {
        try {
            const hostname = new URL(url).hostname.replace(/^www\./i, '');
            return hostname || 'web';
        } catch (error) {
            return 'web';
        }
    }

    extractWikipediaPageTitle(urlOrTitle = '') {
        const value = String(urlOrTitle || '').trim();
        if (!value) {
            return '';
        }

        try {
            const parsed = new URL(value);
            const match = parsed.pathname.match(/\/wiki\/(.+)$/);
            return match ? decodeURIComponent(match[1]) : '';
        } catch (error) {
            return value.replace(/\s+/g, '_');
        }
    }

    shouldUseOpenAINewsSource(query = '') {
        const normalized = this.normalizeQuery(query).toLowerCase();
        return /\bopenai\b/.test(normalized) && /\b(news|latest|recent|update)\b/.test(normalized);
    }

    filterResultsForQuery(results = [], query = '', providerSource = '') {
        if (!Array.isArray(results) || results.length === 0) {
            return [];
        }

        const normalizedQuery = this.normalizeQuery(query).toLowerCase();
        const freshnessSensitive = this.isFreshnessSensitiveQuestion(normalizedQuery);
        const openAiNews = this.shouldUseOpenAINewsSource(normalizedQuery);
        const roleEntity = this.extractRoleHolderEntity(normalizedQuery);

        const filtered = results.filter((result) => this.isResultRelevantForQuery(result, normalizedQuery, {
            freshnessSensitive,
            openAiNews,
            roleEntity,
            providerSource
        }));

        return filtered;
    }

    isResultRelevantForQuery(result = {}, normalizedQuery = '', flags = {}) {
        const title = String(result.title || '').toLowerCase();
        const snippet = String(result.snippet || '').toLowerCase();
        const url = String(result.url || '').toLowerCase();
        const source = String(result.source || this.extractSourceLabel(result.url)).toLowerCase();
        const providerSource = String(flags.providerSource || '').toLowerCase();
        const haystack = `${title} ${snippet} ${url} ${source}`;

        if (!haystack.trim()) {
            return false;
        }

        if (flags.freshnessSensitive && /\bwikipedia\b/.test(source) && providerSource !== 'wikipedia-summary') {
            return false;
        }

        if (flags.openAiNews) {
            if (!/\bopenai\b/.test(haystack)) {
                return false;
            }

            if (!/\b(news|launch|release|update|announc|gpt|chatgpt|model)\b/.test(haystack)) {
                return false;
            }
        }

        return true;
    }

    extractRoleHolderEntity(query = '') {
        const normalized = this.normalizeQuery(query);
        const match = normalized.match(/^(?:who is|who's|what is|what's)\s+(?:the\s+)?(?:current\s+|latest\s+)?(ceo|president|prime minister|mayor|governor|minister|chairman|chairperson)\s+of\s+(.+?)\??$/i);
        if (!match) {
            return '';
        }

        return String(match[2] || '').trim();
    }

    summaryLooksUsefulForRoleQuery(summary = '', query = '') {
        const normalizedSummary = String(summary || '').toLowerCase();
        const normalizedQuery = this.normalizeQuery(query).toLowerCase();
        const roleMatch = normalizedQuery.match(/\b(ceo|president|prime minister|mayor|governor|minister|chairman|chairperson)\b/);
        if (!roleMatch) {
            return Boolean(normalizedSummary);
        }

        return normalizedSummary.includes(roleMatch[1]);
    }

    formatResultsForPrompt(results = [], maxResults = this.defaultMaxResults) {
        return results
            .slice(0, maxResults)
            .map((result, index) => {
                const source = result.source || this.extractSourceLabel(result.url);
                const title = this.decodeHtmlEntities(result.title || '');
                const snippet = this.decodeHtmlEntities(result.snippet || '');
                const url = result.url || '';
                return `${index + 1}. [${source}] ${title}\nSnippet: ${snippet}\nURL: ${url}`;
            })
            .join('\n\n');
    }

    parseDuckDuckGoResults(html, maxResults = this.defaultMaxResults) {
        const results = [];
        const titleMatches = [...html.matchAll(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
        const snippetMatches = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi)];

        for (let index = 0; index < titleMatches.length && results.length < maxResults; index += 1) {
            const titleMatch = titleMatches[index];
            const rawUrl = titleMatch[1];
            const resolvedUrl = this.extractResolvedUrl(rawUrl);
            const title = this.decodeHtmlEntities(titleMatch[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
            const snippetMatch = snippetMatches[index];
            const snippet = this.decodeHtmlEntities(
                String((snippetMatch && snippetMatch[1]) || '')
                    .replace(/<[^>]+>/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim()
            );

            if (!title || !resolvedUrl) {
                continue;
            }

            results.push({
                url: resolvedUrl,
                title,
                snippet,
                source: this.extractSourceLabel(resolvedUrl)
            });
        }

        return results;
    }

    parseOpenAINewsResults(html = '', maxResults = this.defaultMaxResults) {
        const articleResults = [];
        const fallbackResults = [];
        const matches = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];

        for (const match of matches) {
            const href = String(match[1] || '').trim();
            const title = this.decodeHtmlEntities(String(match[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
            if (!href || !title) {
                continue;
            }

            if (!/^\/|^https:\/\/openai\.com\//i.test(href)) {
                continue;
            }

            if (!/\/news\/|\/index\//i.test(href)) {
                continue;
            }

            const url = new URL(href, 'https://openai.com').toString();
            if (articleResults.some((result) => result.url === url) || fallbackResults.some((result) => result.url === url)) {
                continue;
            }

            const result = {
                title,
                snippet: 'Latest posts from OpenAI News.',
                url,
                source: 'openai.com'
            };

            if (/\/index\/[^/]+/i.test(url) && title.length >= 18 && !/^(research|company announcements|product releases|news|sora|chatgpt)$/i.test(title)) {
                articleResults.push(result);
            } else {
                fallbackResults.push(result);
            }
        }

        const combined = [...articleResults, ...fallbackResults];
        if (combined.length > maxResults) {
            return combined.slice(0, maxResults);
        }

        return combined;
    }

    isSystemTemporalQuestion(query = '') {
        const normalized = this.normalizeQuery(query)
            .toLowerCase()
            .replace(/[?.!]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
        return /^(what time is it(?: now)?|what'?s the time(?: now)?|tell me the time(?: now)?|what date is it(?: today)?|what'?s the date(?: today)?|tell me the date(?: today)?|what day is it(?: today)?|what'?s the day(?: today)?|current date and time|what is today'?s date and time)$/.test(normalized);
    }

    isFreshnessSensitiveQuestion(query = '') {
        const normalized = this.normalizeQuery(query).toLowerCase();
        if (!normalized) {
            return false;
        }

        const freshnessPatterns = [
            /\b(latest|current|recent|today|today's|todays|now|right now|live|breaking|update|updated)\b/,
            /\b(news|weather|forecast|temperature|rain|price|stock|market cap|score|scores|standings|schedule|release date|version)\b/,
            /\b(ceo|president|prime minister|mayor|governor|minister|chairman|chairperson)\b/,
            /\b(net worth|box office|exchange rate|interest rate)\b/,
            /^(who is the|what is the)\s+(current|latest)\b/,
            /^(who is)\s+(the\s+)?(ceo|president|prime minister|mayor|governor)\b/
        ];

        return freshnessPatterns.some((pattern) => pattern.test(normalized));
    }

    isExplicitSearchRequest(query = '') {
        return /\b(search|google|look up|look it up|find online|find on the web|search the web|web search)\b/i.test(query);
    }

    async isBasicQuestion(query) {
        if (this.isSystemTemporalQuestion(query)) {
            return true;
        }

        const basicPatterns = [
            /^what is \d+[\+\-\*\/]\d+/i,
            /^calculate .+/i,
            /^solve .+/i,
            /^who are you/i,
            /^what can you do/i,
            /^help/i,
            /^hello/i,
            /^hi/i
        ];

        for (const pattern of basicPatterns) {
            if (pattern.test(query)) {
                return true;
            }
        }

        return false;
    }

    async shouldUseWebSearch(query) {
        if (await this.isBasicQuestion(query)) {
            return false;
        }

        if (this.isExplicitSearchRequest(query)) {
            return true;
        }

        return this.isFreshnessSensitiveQuestion(query);
    }
}

const webSearchTool = new WebSearchTool();

module.exports = webSearchTool;
