"use strict";
/**
 * statsCache.ts - Claude session statistics caching utilities
 *
 * Provides caching for Claude Code session statistics to improve performance
 * when browsing session history. Supports both per-project and global stats.
 *
 * Cache invalidation is handled via version numbers - bump the version constants
 * to force cache refresh when the data structure changes.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GLOBAL_STATS_CACHE_MIN_UPGRADABLE_VERSION = exports.GLOBAL_STATS_CACHE_VERSION = exports.STATS_CACHE_MIN_UPGRADABLE_VERSION = exports.STATS_CACHE_VERSION = exports.encodeClaudeProjectPath = void 0;
exports.statsCacheScope = statsCacheScope;
exports.loadStatsCache = loadStatsCache;
exports.saveStatsCache = saveStatsCache;
exports.loadGlobalStatsCache = loadGlobalStatsCache;
exports.saveGlobalStatsCache = saveGlobalStatsCache;
exports.rescaleArchivedEntries = rescaleArchivedEntries;
exports.isDerivationStale = isDerivationStale;
exports.accumulateUpgradeBaseline = accumulateUpgradeBaseline;
exports.finishDerivationUpgrade = finishDerivationUpgrade;
const electron_1 = require("electron");
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const crypto_1 = require("crypto");
const logger_1 = require("./logger");
const pathUtils_1 = require("../../shared/pathUtils");
Object.defineProperty(exports, "encodeClaudeProjectPath", { enumerable: true, get: function () { return pathUtils_1.encodeClaudeProjectPath; } });
const sentry_1 = require("./sentry");
const atomic_json_store_1 = require("./atomic-json-store");
/**
 * Current per-project stats cache version. Bump to force cache invalidation.
 *
 * Version history:
 * - v1: Initial version (sessions dropped when JSONL files deleted - BUG)
 * - v2: Added archived flag to preserve session stats when JSONL files are deleted
 * - v3: Claude usage counted once per API response instead of once per JSONL line
 *       (each content block repeats the response's usage). Derivation-only, so a
 *       v2 cache is upgraded in place rather than dropped - see
 *       `rescaleArchivedEntries`.
 * - v4: Subagent transcripts (`<sessionId>/subagents/*.jsonl`) priced into their
 *       session. Derivation-only, upgraded in place like v3.
 * - v5: Messages counted as prompts and model responses
 *       (`countClaudeTranscriptMessages`), not transcript lines. Upgraded in place.
 * - v6: `tokens` counts cache reads and writes too (it was input + output only,
 *       about 1% of what a session is billed for), and `tokenSplit` is stored.
 *       Upgraded in place; archived sessions keep a rescaled total, no split.
 */
exports.STATS_CACHE_VERSION = 6;
/**
 * Oldest per-project cache version with the CURRENT shape. Anything from here up
 * to `STATS_CACHE_VERSION` differs only in how its numbers were derived, so it is
 * loaded and upgraded instead of discarded: discarding it would erase every
 * archived session, whose transcript no longer exists to rebuild it from.
 */
exports.STATS_CACHE_MIN_UPGRADABLE_VERSION = 2;
/**
 * Get the cache file path for a project's stats.
 * @param projectPath - The project directory path
 * @returns Absolute path to the cache JSON file
 */
function getStatsCachePath(projectPath, scope) {
    const encodedPath = (0, pathUtils_1.encodeClaudeProjectPath)(projectPath);
    const suffix = scope ? `--${(0, crypto_1.createHash)('sha1').update(scope).digest('hex').slice(0, 12)}` : '';
    return path_1.default.join(electron_1.app.getPath('userData'), 'stats-cache', `${encodedPath}${suffix}.json`);
}
/**
 * The cache scope for a project read from `projectDir`, or `undefined` when it
 * is the default account's pool.
 *
 * Two accounts with separate transcript pools must not share one cache file, or
 * each would archive the other's sessions as deleted. Accounts that share a pool
 * through a symlinked `projects/` resolve to the same directory and keep the
 * unscoped file, so moving an agent to an explicit `CLAUDE_CONFIG_DIR` over the
 * same pool never orphans the archived sessions already cached for it.
 */
async function statsCacheScope(projectDir, defaultProjectDir) {
    const real = (dir) => promises_1.default.realpath(dir).catch(() => path_1.default.resolve(dir));
    const [actual, fallback] = await Promise.all([real(projectDir), real(defaultProjectDir)]);
    return actual === fallback ? undefined : actual;
}
/**
 * Load stats cache for a project.
 * Returns null if cache doesn't exist, is corrupted, or has an unusable version.
 * A cache older than `STATS_CACHE_VERSION` but at least
 * `STATS_CACHE_MIN_UPGRADABLE_VERSION` is returned as-is; the caller must
 * re-parse every live session and `rescaleArchivedEntries` the rest.
 * @param projectPath - The project directory path
 */
async function loadStatsCache(projectPath, scope) {
    try {
        const cachePath = getStatsCachePath(projectPath, scope);
        const content = await promises_1.default.readFile(cachePath, 'utf-8');
        const cache = JSON.parse(content);
        if (cache.version < exports.STATS_CACHE_MIN_UPGRADABLE_VERSION || cache.version > exports.STATS_CACHE_VERSION) {
            return null;
        }
        return cache;
    }
    catch {
        return null;
    }
}
/**
 * Save stats cache for a project.
 * Creates the cache directory if it doesn't exist.
 * @param projectPath - The project directory path
 * @param cache - The cache object to save
 */
async function saveStatsCache(projectPath, cache, scope) {
    try {
        const cachePath = getStatsCachePath(projectPath, scope);
        const cacheDir = path_1.default.dirname(cachePath);
        await promises_1.default.mkdir(cacheDir, { recursive: true });
        await (0, atomic_json_store_1.atomicWriteFile)(cachePath, JSON.stringify(cache));
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to save stats cache', 'ClaudeSessions', { projectPath, error });
    }
}
/**
 * Current global stats cache version. Bump to force cache invalidation, including
 * when only the DERIVATION changes - entries are fingerprinted on a transcript's
 * mtime, so a parsing fix (v4: Codex's cumulative `total_token_usage` was being
 * summed) is invisible to the fingerprint and would keep serving old numbers.
 * v5: Claude usage counted once per API response instead of once per JSONL line.
 * v6: Claude subagent transcripts priced into their parent session.
 * v7: Claude messages counted as prompts and responses, not transcript lines.
 */
exports.GLOBAL_STATS_CACHE_VERSION = 7;
/**
 * Oldest global cache version with the current shape whose CLAUDE entries can be
 * upgraded in place (see `STATS_CACHE_MIN_UPGRADABLE_VERSION`). Codex entries in
 * such a cache were derived by the current Codex parser and are kept as they are.
 */
exports.GLOBAL_STATS_CACHE_MIN_UPGRADABLE_VERSION = 4;
/**
 * Get the cache file path for global stats.
 * @returns Absolute path to the global stats cache JSON file
 */
function getGlobalStatsCachePath() {
    return path_1.default.join(electron_1.app.getPath('userData'), 'stats-cache', 'global-stats.json');
}
/**
 * Load global stats cache.
 * Returns null if cache doesn't exist, is corrupted, or has version mismatch.
 */
async function loadGlobalStatsCache() {
    try {
        const cachePath = getGlobalStatsCachePath();
        const content = await promises_1.default.readFile(cachePath, 'utf-8');
        const cache = JSON.parse(content);
        if (cache.version < exports.GLOBAL_STATS_CACHE_MIN_UPGRADABLE_VERSION ||
            cache.version > exports.GLOBAL_STATS_CACHE_VERSION) {
            return null;
        }
        return cache;
    }
    catch {
        return null;
    }
}
/**
 * Save global stats cache.
 * Creates the cache directory if it doesn't exist.
 * @param cache - The cache object to save
 */
async function saveGlobalStatsCache(cache) {
    try {
        const cachePath = getGlobalStatsCachePath();
        const cacheDir = path_1.default.dirname(cachePath);
        await promises_1.default.mkdir(cacheDir, { recursive: true });
        await (0, atomic_json_store_1.atomicWriteFile)(cachePath, JSON.stringify(cache));
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to save global stats cache', 'ClaudeSessions', { error });
    }
}
/**
 * Carry ARCHIVED sessions across a fix to how their numbers are derived.
 *
 * Live sessions are simply re-parsed. Archived ones cannot be: their transcript
 * is gone, and that is the whole reason they are kept. So each listed field is
 * scaled by how much the fix moved that same field on the sessions that WERE
 * re-parsed (old cached value vs new parse, summed across the set). It is an
 * estimate, but far closer than the stale number, and the only alternative is
 * erasing those sessions from lifetime totals.
 *
 * `entries` is the upgraded map (re-parsed live entries already in it) and is
 * mutated in place; `before` is the map as loaded from the stale cache. A field
 * with no re-parsed baseline is left unscaled rather than guessed. Scaled values
 * are rounded, since they are counts (tokens, messages); list money fields in
 * `fractional` to keep their cents.
 */
function rescaleArchivedEntries(entries, before, fields, fractional = []) {
    const baseline = {};
    for (const [key, entry] of Object.entries(entries)) {
        const previous = before[key];
        if (entry.archived || !previous || previous === entry)
            continue;
        accumulateUpgradeBaseline(baseline, previous, entry, fields);
    }
    scaleArchivedByBaseline(Object.values(entries), baseline, fields, fractional);
}
/**
 * Whether an entry's numbers predate `currentVersion`. An entry without its own
 * stamp was derived under the cache file's version.
 */
function isDerivationStale(entry, cacheVersion, currentVersion) {
    return (entry.derivedVersion ?? cacheVersion) < currentVersion;
}
/** Add one re-parsed session's old and new numbers to the running sums. */
function accumulateUpgradeBaseline(baseline, previous, next, fields) {
    var _a;
    for (const field of fields) {
        const sums = (baseline[_a = field] ?? (baseline[_a] = { oldSum: 0, newSum: 0 }));
        sums.oldSum += previous[field] ?? 0;
        sums.newSum += next[field] ?? 0;
    }
}
/**
 * Scale every archived entry still derived before `currentVersion` by the
 * baseline's ratios, then stamp it so it is never scaled twice.
 */
function finishDerivationUpgrade(entries, cacheVersion, currentVersion, baseline, fields, fractional = []) {
    const stale = Object.values(entries).filter((entry) => entry.archived && isDerivationStale(entry, cacheVersion, currentVersion));
    scaleArchivedByBaseline(stale, baseline, fields, fractional);
    for (const entry of stale)
        entry.derivedVersion = currentVersion;
}
function scaleArchivedByBaseline(entries, baseline, fields, fractional) {
    for (const field of fields) {
        const sums = baseline[field];
        // A field with no re-parsed baseline is left unscaled rather than guessed.
        if (!sums || sums.oldSum <= 0)
            continue;
        const ratio = sums.newSum / sums.oldSum;
        for (const entry of entries) {
            const value = entry[field];
            if (!entry.archived || typeof value !== 'number')
                continue;
            const scaled = value * ratio;
            entry[field] = (fractional.includes(field) ? scaled : Math.round(scaled));
        }
    }
}
