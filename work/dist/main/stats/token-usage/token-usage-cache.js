"use strict";
/**
 * Token-Usage Cache
 *
 * Disk-backed (with in-memory hot path) cache of per-session token breakdowns
 * for the Cost & Tokens dashboard. Each agent's session storage parses its
 * transcript into per-session (and per-model) token totals; that parse is the
 * expensive step once a machine accumulates thousands of sessions, so we cache
 * the derived {@link SessionTokenBreakdown} keyed by a cheap source fingerprint.
 *
 * Cache invalidation is per-session: the fingerprint is the session's
 * `modifiedAt` + `sizeBytes` (from `AgentSessionInfo`). When a session grows or
 * is touched, its fingerprint changes and the accessor re-derives just that
 * session; every unchanged session is served from cache. This mirrors the
 * fingerprint approach in `history-bucket-cache.ts`.
 *
 * Note: the enumeration step (`listSessions`) still reads a project's files as a
 * unit - there is no uniform, cheap per-file change signal across the five
 * agents. The accessor pairs this cache with a short in-memory TTL and
 * stale-while-revalidate at the IPC layer so the UI stays instant; this cache is
 * what makes a cold restart cheap (unchanged sessions are never re-derived).
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TokenUsageCache = exports.TOKEN_USAGE_CACHE_VERSION = void 0;
exports.tokenCacheKey = tokenCacheKey;
exports.sessionFingerprint = sessionFingerprint;
exports.getTokenUsageCache = getTokenUsageCache;
exports.setTokenUsageCacheForTest = setTokenUsageCacheForTest;
const fsp = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const LOG_CONTEXT = '[TokenUsageCache]';
/**
 * Bump to invalidate every persisted entry (e.g. when the breakdown shape
 * changes, or when the DERIVATION changes for files whose fingerprint won't).
 * v2 added `accountKey` to `SessionTokenBreakdown`; v3 added `origin`; v4 fixed
 * Codex token accounting (its cumulative `total_token_usage` was being summed)
 * and added OpenAI pricing, neither of which touches a transcript's mtime or
 * size, so the fingerprint alone would keep serving the old numbers forever.
 * v5 counts Claude usage once per API response rather than once per JSONL line
 * (each content block repeats its response's usage), the same kind of fix.
 * v6 prices a session's subagent transcripts into it.
 * v7 carries per-call token speed buckets (`speed`).
 * v8 stores Codex input as fresh tokens only (cached reads were counted inside
 * it AND in `cacheReadTokens`, so every Codex total counted them twice).
 */
exports.TOKEN_USAGE_CACHE_VERSION = 8;
/** Stable cache key for a session across agents. */
function tokenCacheKey(agentType, sessionId) {
    return `${agentType}:${sessionId}`;
}
/** Fingerprint a session from the cheap metadata `listSessions` already returns. */
function sessionFingerprint(modifiedAt, sizeBytes) {
    return `${modifiedAt}-${sizeBytes}`;
}
/**
 * In-memory map backed by a single JSON file under `userData`. Lazy-loaded on
 * first access; writes are batched via {@link persist}.
 */
class TokenUsageCache {
    constructor(filePath) {
        this.mem = new Map();
        this.loaded = false;
        this.dirty = false;
        this.filePath = filePath ?? path.join(electron_1.app.getPath('userData'), 'token-usage-cache.json');
    }
    /** Load the cache from disk once. Safe to call repeatedly. */
    async load() {
        if (this.loaded)
            return;
        this.loaded = true;
        try {
            const raw = await fsp.readFile(this.filePath, 'utf-8');
            const parsed = JSON.parse(raw);
            if (parsed.version !== exports.TOKEN_USAGE_CACHE_VERSION || !parsed.sessions) {
                logger_1.logger.debug('Cache version mismatch; starting empty', LOG_CONTEXT);
                return;
            }
            for (const [key, entry] of Object.entries(parsed.sessions)) {
                this.mem.set(key, entry);
            }
            logger_1.logger.debug(`Loaded ${this.mem.size} cached session breakdowns`, LOG_CONTEXT);
        }
        catch (error) {
            // Missing file on first run is expected; anything else is worth a breadcrumb.
            if (error?.code !== 'ENOENT') {
                void (0, sentry_1.captureException)(error);
            }
        }
    }
    /** Return the cached entry for a session if its fingerprint still matches. */
    get(key, fingerprint) {
        const entry = this.mem.get(key);
        return entry && entry.fingerprint === fingerprint ? entry.breakdown : undefined;
    }
    /** Store a freshly derived breakdown for a session. */
    set(key, fingerprint, breakdown) {
        this.mem.set(key, { fingerprint, breakdown });
        this.dirty = true;
    }
    /**
     * Drop cache entries whose key is not in `liveKeys` (sessions deleted on disk),
     * so the file doesn't grow unbounded. Returns the number pruned.
     */
    prune(liveKeys) {
        let pruned = 0;
        for (const key of this.mem.keys()) {
            if (!liveKeys.has(key)) {
                this.mem.delete(key);
                pruned++;
            }
        }
        if (pruned > 0)
            this.dirty = true;
        return pruned;
    }
    /** Persist to disk if anything changed since the last write. */
    async persist() {
        if (!this.dirty)
            return;
        const payload = {
            version: exports.TOKEN_USAGE_CACHE_VERSION,
            savedAt: Date.now(),
            sessions: Object.fromEntries(this.mem),
        };
        try {
            await fsp.writeFile(this.filePath, JSON.stringify(payload), 'utf-8');
            this.dirty = false;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
        }
    }
}
exports.TokenUsageCache = TokenUsageCache;
let singleton = null;
/** Shared cache instance for the token-usage accessor. */
function getTokenUsageCache() {
    if (!singleton)
        singleton = new TokenUsageCache();
    return singleton;
}
/** Test seam: swap or reset the singleton. */
function setTokenUsageCacheForTest(cache) {
    singleton = cache;
}
