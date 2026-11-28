"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDiscoveryHandlers = registerDiscoveryHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../../../utils/logger");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const sentry_1 = require("../../../utils/sentry");
const fetchWithTimeout_1 = require("../../../utils/fetchWithTimeout");
const symphony_constants_1 = require("../../../../shared/symphony-constants");
const symphony_types_1 = require("../../../../shared/symphony-types");
const shared_1 = require("./shared");
/**
 * Read cache from disk. Only the discovery handlers below read the cache
 * (everyone else only writes it), so this stays local rather than in shared.ts.
 */
async function readCache(app) {
    try {
        const content = await promises_1.default.readFile((0, shared_1.getCachePath)(app), 'utf-8');
        return JSON.parse(content);
    }
    catch {
        return null;
    }
}
/**
 * Check if cached data is still valid.
 */
function isCacheValid(fetchedAt, ttlMs) {
    return Date.now() - fetchedAt < ttlMs;
}
/** Maximum body size to parse (1MB) to prevent performance issues */
const MAX_BODY_SIZE = 1024 * 1024;
/**
 * Parse document references from issue body.
 * Supports both repository-relative paths and GitHub attachment links.
 */
function parseDocumentPaths(body) {
    // Guard against extremely large bodies that could cause performance issues
    if (body.length > MAX_BODY_SIZE) {
        logger_1.logger.warn('Issue body too large, truncating for document parsing', shared_1.LOG_CONTEXT, {
            bodyLength: body.length,
            maxSize: MAX_BODY_SIZE,
        });
        body = body.substring(0, MAX_BODY_SIZE);
    }
    const docs = new Map();
    // Pattern for markdown links: [filename.md](url)
    // Captures: [1] = filename (link text), [2] = URL
    const markdownLinkPattern = /\[([^\]]+\.md)\]\(([^)]+)\)/gi;
    // First, check for markdown links (GitHub attachments)
    let match;
    while ((match = markdownLinkPattern.exec(body)) !== null) {
        const filename = match[1];
        const url = match[2];
        // Only add if it's a GitHub attachment URL or similar external URL
        if (url.startsWith('http')) {
            const key = filename.toLowerCase(); // Dedupe by filename
            if (!docs.has(key)) {
                docs.set(key, {
                    name: filename,
                    path: url,
                    isExternal: true,
                });
            }
        }
    }
    // Then check for repo-relative paths using existing patterns
    for (const pattern of symphony_constants_1.DOCUMENT_PATH_PATTERNS) {
        // Reset lastIndex for global regex
        pattern.lastIndex = 0;
        while ((match = pattern.exec(body)) !== null) {
            const docPath = match[1];
            if (docPath && !docPath.startsWith('http')) {
                const filename = docPath.split('/').pop() || docPath;
                const key = filename.toLowerCase();
                // Don't overwrite external links with same filename
                if (!docs.has(key)) {
                    docs.set(key, {
                        name: filename,
                        path: docPath,
                        isExternal: false,
                    });
                }
            }
        }
    }
    return Array.from(docs.values());
}
/**
 * Redact a URL for safe logging - strips credentials, query params, and fragments.
 */
function redactUrlForLog(rawUrl) {
    try {
        const parsed = new URL(rawUrl);
        parsed.username = '';
        parsed.password = '';
        parsed.search = '';
        parsed.hash = '';
        return parsed.toString();
    }
    catch {
        return '[invalid-url]';
    }
}
/**
 * Fetch a single symphony registry from a URL.
 * Returns null on failure instead of throwing (isolated error handling per URL).
 */
async function fetchSingleRegistry(url) {
    const safeUrl = redactUrlForLog(url);
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {}, shared_1.SYMPHONY_DOCUMENT_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            logger_1.logger.warn(`Failed to fetch registry from ${safeUrl}: ${response.status}`, shared_1.LOG_CONTEXT);
            return null;
        }
        const data = (await response.json());
        if (!data.repositories || !Array.isArray(data.repositories)) {
            logger_1.logger.warn(`Invalid registry structure from ${safeUrl}`, shared_1.LOG_CONTEXT);
            return null;
        }
        logger_1.logger.info(`Fetched ${data.repositories.length} repos from ${safeUrl}`, shared_1.LOG_CONTEXT);
        return data;
    }
    catch (error) {
        logger_1.logger.warn(`Network error fetching registry from ${safeUrl}: ${error instanceof Error ? error.message : String(error)}`, shared_1.LOG_CONTEXT);
        return null;
    }
}
/**
 * Fetch and merge symphony registries from all configured URLs.
 * Default URL always fetched first (wins on slug conflicts).
 * Custom URL failures are isolated - other registries still load.
 */
async function fetchRegistries(customUrls) {
    logger_1.logger.info(`Fetching Symphony registries (1 default + ${customUrls.length} custom)`, shared_1.LOG_CONTEXT);
    const allUrls = [symphony_constants_1.SYMPHONY_REGISTRY_URL, ...customUrls];
    const results = await Promise.allSettled(allUrls.map(fetchSingleRegistry));
    const seenSlugs = new Set();
    const mergedRepos = [];
    for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
            for (const repo of result.value.repositories) {
                if (!seenSlugs.has(repo.slug)) {
                    seenSlugs.add(repo.slug);
                    mergedRepos.push(repo);
                }
            }
        }
    }
    if (mergedRepos.length === 0) {
        throw new symphony_types_1.SymphonyError('Failed to fetch registry from all configured URLs', 'network');
    }
    logger_1.logger.info(`Merged registry: ${mergedRepos.length} repos from ${allUrls.length} sources`, shared_1.LOG_CONTEXT);
    return {
        schemaVersion: '1.0',
        lastUpdated: new Date().toISOString(),
        repositories: mergedRepos,
    };
}
/**
 * Fetch GitHub star counts for multiple repositories.
 * Uses concurrent requests with a concurrency limit to stay within rate limits.
 */
async function fetchStarCounts(repoSlugs) {
    const CONCURRENCY = 5;
    const counts = {};
    for (let i = 0; i < repoSlugs.length; i += CONCURRENCY) {
        const batch = repoSlugs.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(batch.map(async (slug) => {
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${symphony_constants_1.GITHUB_API_BASE}/repos/${slug}`, {
                headers: {
                    Accept: 'application/vnd.github.v3+json',
                    'User-Agent': 'Maestro-Symphony',
                },
            }, shared_1.SYMPHONY_GITHUB_API_TIMEOUT_MS);
            if (!response.ok)
                return { slug, stars: 0 };
            const data = (await response.json());
            return { slug, stars: data.stargazers_count ?? 0 };
        }));
        for (const result of results) {
            if (result.status === 'fulfilled') {
                counts[result.value.slug] = result.value.stars;
            }
        }
    }
    return counts;
}
/**
 * Enrich issues with PR status by searching for linked PRs.
 * Modifies issues in place.
 */
async function enrichIssuesWithPRStatus(repoSlug, issues) {
    if (issues.length === 0)
        return;
    try {
        // Fetch open PRs for the repository
        const prsUrl = `${symphony_constants_1.GITHUB_API_BASE}/repos/${repoSlug}/pulls?state=open&per_page=100`;
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(prsUrl, {
            headers: {
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'Maestro-Symphony',
            },
        }, shared_1.SYMPHONY_GITHUB_API_TIMEOUT_MS);
        if (!response.ok) {
            logger_1.logger.warn(`Failed to fetch PRs for issue status: ${response.status}`, shared_1.LOG_CONTEXT);
            return;
        }
        const prs = (await response.json());
        // Build a map of issue numbers to PRs that reference them
        // Look for patterns like "#123", "fixes #123", "closes #123", or "Symphony: ... (#123)" in title/body
        for (const pr of prs) {
            const prText = `${pr.title} ${pr.body || ''}`;
            for (const issue of issues) {
                // Match various patterns that reference the issue number
                const patterns = [
                    new RegExp(`#${issue.number}\\b`), // #123
                    new RegExp(`\\(#${issue.number}\\)`), // (#123) - Symphony PR title format
                ];
                const isLinked = patterns.some((pattern) => pattern.test(prText));
                if (isLinked) {
                    issue.status = 'in_progress';
                    issue.claimedByPr = {
                        number: pr.number,
                        url: pr.html_url,
                        author: pr.user.login,
                        isDraft: pr.draft,
                    };
                    logger_1.logger.debug(`Issue #${issue.number} linked to PR #${pr.number}`, shared_1.LOG_CONTEXT);
                    break; // One PR per issue is enough
                }
            }
        }
    }
    catch (error) {
        // Non-fatal - just log and continue with issues as available
        logger_1.logger.warn('Failed to enrich issues with PR status', shared_1.LOG_CONTEXT, {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}
/**
 * Fetch GitHub issues with runmaestro.ai label for a repository.
 */
async function fetchIssues(repoSlug) {
    logger_1.logger.info(`Fetching issues for ${repoSlug}`, shared_1.LOG_CONTEXT);
    try {
        const url = `${symphony_constants_1.GITHUB_API_BASE}/repos/${repoSlug}/issues?labels=${encodeURIComponent(symphony_constants_1.SYMPHONY_ISSUE_LABEL)}&state=open`;
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {
            headers: {
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'Maestro-Symphony',
            },
        }, shared_1.SYMPHONY_GITHUB_API_TIMEOUT_MS);
        if (!response.ok) {
            throw new symphony_types_1.SymphonyError(`Failed to fetch issues: ${response.status}`, 'github_api');
        }
        const rawIssues = (await response.json());
        // Transform to SymphonyIssue format (initially all as available)
        const issues = rawIssues.map((issue) => ({
            number: issue.number,
            title: issue.title,
            body: issue.body || '',
            url: issue.url,
            htmlUrl: issue.html_url,
            author: issue.user.login,
            createdAt: issue.created_at,
            updatedAt: issue.updated_at,
            documentPaths: parseDocumentPaths(issue.body || ''),
            labels: (issue.labels || [])
                .filter((l) => l.name !== symphony_constants_1.SYMPHONY_ISSUE_LABEL)
                .map((l) => ({ name: l.name, color: l.color })),
            status: 'available',
        }));
        // Fetch linked PRs to determine actual status
        // Use GitHub's search API to find draft PRs that mention each issue
        await enrichIssuesWithPRStatus(repoSlug, issues);
        logger_1.logger.info(`Fetched ${issues.length} issues for ${repoSlug}`, shared_1.LOG_CONTEXT);
        return issues;
    }
    catch (error) {
        if (error instanceof symphony_types_1.SymphonyError)
            throw error;
        throw new symphony_types_1.SymphonyError(`Failed to fetch issues: ${error instanceof Error ? error.message : String(error)}`, 'github_api', error);
    }
}
/**
 * Fetch issue counts for all repos in a single GitHub Search API call.
 * Uses the search/issues endpoint with multiple repo: qualifiers (OR'd together).
 * Returns a map of slug -> open issue count with the runmaestro.ai label.
 */
async function fetchIssueCounts(repoSlugs) {
    if (repoSlugs.length === 0)
        return {};
    logger_1.logger.info(`Fetching issue counts for ${repoSlugs.length} repos via Search API`, shared_1.LOG_CONTEXT);
    // Build query: label:runmaestro.ai state:open repo:A repo:B repo:C ...
    const repoQualifiers = repoSlugs.map((s) => `repo:${s}`).join('+');
    const query = `label:${encodeURIComponent(symphony_constants_1.SYMPHONY_ISSUE_LABEL)}+state:open+${repoQualifiers}`;
    // Initialize all slugs to 0, then count from paginated results
    const counts = {};
    for (const slug of repoSlugs) {
        counts[slug] = 0;
    }
    let page = 1;
    while (true) {
        const url = `${symphony_constants_1.GITHUB_API_BASE}/search/issues?q=${query}&per_page=100&page=${page}`;
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {
            headers: {
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'Maestro-Symphony',
            },
        }, shared_1.SYMPHONY_GITHUB_API_TIMEOUT_MS);
        if (!response.ok) {
            throw new symphony_types_1.SymphonyError(`Search API failed: ${response.status}`, 'github_api');
        }
        const data = (await response.json());
        for (const item of data.items) {
            // repository_url looks like https://api.github.com/repos/RunMaestro/Maestro
            const slug = item.repository_url.replace(`${symphony_constants_1.GITHUB_API_BASE}/repos/`, '');
            if (slug in counts) {
                counts[slug]++;
            }
        }
        // Stop if we got fewer than a full page or hit GitHub's 1,000-result cap
        if (data.items.length < 100 || page >= 10)
            break;
        page++;
    }
    logger_1.logger.info(`Issue counts fetched: ${JSON.stringify(counts)}`, shared_1.LOG_CONTEXT);
    return counts;
}
/**
 * Enrich registry repositories with star counts.
 * Uses a 24-hour cache; fetches fresh counts only when cache is expired.
 *
 * Promoted from a closure inside registerSymphonyHandlers (it used to capture
 * `app` implicitly) to a top-level function taking `app` explicitly, matching
 * every sibling helper in this file.
 */
async function enrichWithStars(app, registry, cache, forceRefresh) {
    const slugs = registry.repositories.filter((r) => r.isActive).map((r) => r.slug);
    if (slugs.length === 0)
        return registry;
    // Use cached star counts if valid
    if (!forceRefresh && cache?.stars && isCacheValid(cache.stars.fetchedAt, symphony_constants_1.STARS_CACHE_TTL_MS)) {
        return {
            ...registry,
            repositories: registry.repositories.map((r) => ({
                ...r,
                stars: cache.stars.data[r.slug],
            })),
        };
    }
    // Fetch fresh star counts (non-critical - fall back to stale cache or undefined)
    try {
        const counts = await fetchStarCounts(slugs);
        // Persist to cache
        const updatedCache = {
            ...cache,
            issues: cache?.issues ?? {},
            stars: { data: counts, fetchedAt: Date.now() },
        };
        await (0, shared_1.writeCache)(app, updatedCache);
        return {
            ...registry,
            repositories: registry.repositories.map((r) => ({
                ...r,
                stars: counts[r.slug],
            })),
        };
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to fetch star counts', shared_1.LOG_CONTEXT, { error });
        // Fall back to stale cache if available
        if (cache?.stars) {
            return {
                ...registry,
                repositories: registry.repositories.map((r) => ({
                    ...r,
                    stars: cache.stars.data[r.slug],
                })),
            };
        }
        return registry;
    }
}
/**
 * Register discovery Symphony IPC handlers: getRegistry, getIssues, getIssueCounts.
 */
function registerDiscoveryHandlers({ app, settingsStore, }) {
    /**
     * Get the symphony registry (with caching).
     */
    electron_1.ipcMain.handle('symphony:getRegistry', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getRegistry'), async (forceRefresh) => {
        const cache = await readCache(app);
        // Runtime-validate custom URLs from settings
        const rawCustomUrls = settingsStore.get('symphonyRegistryUrls');
        const customUrls = Array.isArray(rawCustomUrls)
            ? rawCustomUrls.filter((u) => typeof u === 'string' && u.trim().length > 0)
            : [];
        // Skip cache when custom sources are configured - cache doesn't track
        // which source URLs produced it, so URL changes would serve stale data.
        const hasCustomSources = customUrls.length > 0;
        // Check cache validity
        if (!forceRefresh &&
            !hasCustomSources &&
            cache?.registry &&
            isCacheValid(cache.registry.fetchedAt, symphony_constants_1.REGISTRY_CACHE_TTL_MS)) {
            const enriched = await enrichWithStars(app, cache.registry.data, cache, false);
            return {
                registry: enriched,
                fromCache: true,
                cacheAge: Date.now() - cache.registry.fetchedAt,
            };
        }
        // Fetch fresh data from all configured registries
        try {
            const registry = await fetchRegistries(customUrls);
            const enriched = await enrichWithStars(app, registry, cache, !!forceRefresh);
            // Update cache (enriched registry includes stars on repo objects,
            // but the canonical star data lives in cache.stars)
            const newCache = {
                ...(await readCache(app)), // Re-read to get stars written by enrichWithStars
                registry: {
                    data: registry, // Store unenriched registry (stars are in cache.stars)
                    fetchedAt: Date.now(),
                },
                issues: cache?.issues ?? {},
            };
            await (0, shared_1.writeCache)(app, newCache);
            return {
                registry: enriched,
                fromCache: false,
            };
        }
        catch (error) {
            logger_1.logger.warn('Failed to fetch Symphony registry from GitHub', shared_1.LOG_CONTEXT, { error });
            // Fallback to expired cache if available (better than showing nothing)
            if (cache?.registry) {
                const cacheAge = Date.now() - cache.registry.fetchedAt;
                logger_1.logger.info(`Using expired cache as fallback (age: ${Math.round(cacheAge / 1000)}s)`, shared_1.LOG_CONTEXT);
                const enriched = await enrichWithStars(app, cache.registry.data, cache, false);
                return {
                    registry: enriched,
                    fromCache: true,
                    cacheAge,
                };
            }
            // No cache available - re-throw to show error to user
            throw error;
        }
    }));
    /**
     * Get issues for a repository (with caching).
     */
    electron_1.ipcMain.handle('symphony:getIssues', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getIssues'), async (repoSlug, forceRefresh) => {
        const cache = await readCache(app);
        // Check cache
        const cached = cache?.issues?.[repoSlug];
        if (!forceRefresh && cached && isCacheValid(cached.fetchedAt, symphony_constants_1.ISSUES_CACHE_TTL_MS)) {
            return {
                issues: cached.data,
                fromCache: true,
                cacheAge: Date.now() - cached.fetchedAt,
            };
        }
        // Fetch fresh
        try {
            const issues = await fetchIssues(repoSlug);
            // Update cache
            const newCache = {
                ...cache,
                registry: cache?.registry,
                issues: {
                    ...cache?.issues,
                    [repoSlug]: {
                        data: issues,
                        fetchedAt: Date.now(),
                    },
                },
            };
            await (0, shared_1.writeCache)(app, newCache);
            return {
                issues,
                fromCache: false,
            };
        }
        catch (error) {
            logger_1.logger.warn('Failed to fetch Symphony issues from GitHub', shared_1.LOG_CONTEXT, {
                repoSlug,
                error,
            });
            // Fallback to expired cache if available (better than showing nothing)
            if (cached?.data) {
                const cacheAge = Date.now() - cached.fetchedAt;
                logger_1.logger.info(`Using expired issues cache as fallback (age: ${Math.round(cacheAge / 1000)}s)`, shared_1.LOG_CONTEXT);
                return {
                    issues: cached.data,
                    fromCache: true,
                    cacheAge,
                };
            }
            // No cache available - re-throw to show error to user
            throw error;
        }
    }));
    /**
     * Get issue counts for all active repos via GitHub Search API (single call).
     */
    electron_1.ipcMain.handle('symphony:getIssueCounts', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getIssueCounts'), async (repoSlugs, forceRefresh) => {
        const cache = await readCache(app);
        const requestedSlugs = [...new Set(repoSlugs)].sort();
        const cachedSlugsMatch = (cachedSlugs) => !!cachedSlugs &&
            requestedSlugs.length === cachedSlugs.length &&
            requestedSlugs.every((s) => cachedSlugs.includes(s));
        // Check cache (must match requested slugs AND be within TTL)
        if (!forceRefresh &&
            cache?.issueCounts &&
            isCacheValid(cache.issueCounts.fetchedAt, symphony_constants_1.ISSUE_COUNTS_CACHE_TTL_MS) &&
            cachedSlugsMatch(cache.issueCounts.repoSlugs)) {
            return {
                counts: cache.issueCounts.data,
                fromCache: true,
                cacheAge: Date.now() - cache.issueCounts.fetchedAt,
            };
        }
        // Fetch fresh via Search API
        try {
            const counts = await fetchIssueCounts(repoSlugs);
            // Update cache
            const newCache = {
                ...cache,
                registry: cache?.registry,
                issues: cache?.issues ?? {},
                issueCounts: {
                    data: counts,
                    fetchedAt: Date.now(),
                    repoSlugs: requestedSlugs,
                },
            };
            await (0, shared_1.writeCache)(app, newCache);
            return {
                counts,
                fromCache: false,
            };
        }
        catch (error) {
            logger_1.logger.warn('Failed to fetch issue counts from GitHub Search API', shared_1.LOG_CONTEXT, {
                error,
            });
            // Fallback to expired cache if available for the same repo set
            if (cache?.issueCounts?.data && cachedSlugsMatch(cache.issueCounts.repoSlugs)) {
                const cacheAge = Date.now() - cache.issueCounts.fetchedAt;
                return {
                    counts: cache.issueCounts.data,
                    fromCache: true,
                    cacheAge,
                };
            }
            throw error;
        }
    }));
}
