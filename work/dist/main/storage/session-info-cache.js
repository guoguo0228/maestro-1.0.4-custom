"use strict";
/**
 * Session Info Cache
 *
 * Disk-backed (with an in-memory hot path) cache of PARSED session metadata,
 * keyed by a cheap per-file fingerprint. It exists because every agent's
 * `listSessions()` has the same shape: enumerate a folder of transcripts, then
 * read and parse each one to recover tokens/cost/preview. The enumeration is
 * cheap (readdir + stat); the parse is not - a machine with thousands of Claude
 * sessions is several GB of JSONL, and re-reading all of it on every call is
 * what made the Cost & Tokens dashboard take many seconds to render, every time.
 *
 * The invariant: a transcript file is append-only, so `mtimeMs + size` is a
 * sufficient change signal. Unchanged files are served from cache and never
 * touched; only new or grown files are parsed. That makes the steady-state cost
 * proportional to what actually changed since the last call rather than to the
 * whole history, mirroring the fingerprint approach already used by
 * `history-bucket-cache.ts` and `token-usage-cache.ts`.
 *
 * Entries are stored per SCOPE (typically one project's transcript folder) so a
 * write only rewrites the sessions of the folder that changed instead of one
 * monolithic file.
 *
 * Adopting this from a storage implementation is ~10 lines: stat the files you
 * were about to parse, hand {@link SessionInfoCache.resolve} a ref per file plus
 * the parse function you already have, and attach your own mutable metadata
 * (origin, starred, session name) to what comes back. Do NOT cache that mutable
 * metadata: it changes without the transcript changing, so the fingerprint
 * would not catch it.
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
exports.SessionInfoCache = exports.SESSION_INFO_CACHE_VERSION = void 0;
exports.fileFingerprint = fileFingerprint;
exports.getSessionInfoCache = getSessionInfoCache;
exports.setSessionInfoCacheForTest = setSessionInfoCacheForTest;
const path = __importStar(require("path"));
const fsp = __importStar(require("fs/promises"));
const crypto = __importStar(require("crypto"));
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const session_read_errors_1 = require("../utils/session-read-errors");
const atomic_json_store_1 = require("../utils/atomic-json-store");
const concurrency_1 = require("../utils/concurrency");
const cache_checkpointer_1 = require("../utils/cache-checkpointer");
const stats_indexing_1 = require("../stats/stats-indexing");
const LOG_CONTEXT = '[SessionInfoCache]';
/**
 * Bump to discard every persisted entry (e.g. when `AgentSessionInfo` gains a
 * field that existing cached entries would be missing), or when the DERIVATION
 * of an existing field changes - the fingerprint cannot see that.
 * v2: Claude usage counted once per API response, not once per JSONL line.
 * v3: Claude subagent transcripts priced into their parent session.
 * v4: Claude messages counted as prompts and responses, not transcript lines.
 * v5: Claude sessions carry per-call token speed buckets (`speed`).
 */
exports.SESSION_INFO_CACHE_VERSION = 5;
/** Fingerprint a source file from the stats an enumeration already returns. */
function fileFingerprint(sizeBytes, mtimeMs) {
    return `${mtimeMs}-${sizeBytes}`;
}
/**
 * Per-agent cache of parsed {@link AgentSessionInfo}, partitioned into scopes.
 *
 * Returned infos are the cached objects themselves, not copies: callers must
 * treat them as frozen and layer their own fields on with a spread rather than
 * mutating in place.
 */
class SessionInfoCache {
    constructor(agentId, baseDir) {
        this.scopes = new Map();
        /** In-flight scope loads, so concurrent callers share one disk read. */
        this.loading = new Map();
        /** Serializes writes per scope file so two resolves can't clobber each other. */
        this.writes = (0, atomic_json_store_1.createKeyedWriteQueue)();
        /**
         * Scopes whose file was written by an older `SESSION_INFO_CACHE_VERSION`, so
         * their next parse is an upgrade rather than a first index. Cleared once the
         * scope is saved under the current version.
         */
        this.upgradingScopes = new Set();
        this.agentId = agentId;
        this.dir = path.join(baseDir ?? path.join(electron_1.app.getPath('userData'), 'stats-cache'), 'session-info', agentId);
    }
    /** Hash the scope key so the file name stays bounded and filesystem-safe. */
    filePathFor(scopeKey) {
        const hash = crypto.createHash('sha256').update(scopeKey).digest('hex').slice(0, 32);
        return path.join(this.dir, `${hash}.json`);
    }
    /** Load (once) the entries for a scope. A missing or stale file yields an empty map. */
    async loadScope(scopeKey) {
        const cached = this.scopes.get(scopeKey);
        if (cached)
            return cached;
        const inflight = this.loading.get(scopeKey);
        if (inflight)
            return inflight;
        const load = (async () => {
            const entries = new Map();
            try {
                const raw = await fsp.readFile(this.filePathFor(scopeKey), 'utf-8');
                const parsed = JSON.parse(raw);
                if (parsed.version === exports.SESSION_INFO_CACHE_VERSION && parsed.entries) {
                    for (const [key, entry] of Object.entries(parsed.entries)) {
                        entries.set(key, entry);
                    }
                }
                else if (parsed.version < exports.SESSION_INFO_CACHE_VERSION) {
                    this.upgradingScopes.add(scopeKey);
                }
            }
            catch (error) {
                // A missing file is the expected cold-start case; a corrupt one just
                // costs a reparse. Neither should break listing, so both degrade to an
                // empty scope. The rest of the environmental set (EACCES/EPERM on a
                // userData dir we cannot read, EISDIR, ...) is the same MAESTRO-YH
                // boundary the transcript reads guard, so it stays local too.
                if (!(0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                    logger_1.logger.warn(`Failed to read cache for scope ${scopeKey}`, LOG_CONTEXT, { error });
                    void (0, sentry_1.captureException)(error, { operation: 'sessionInfoCache:read', scopeKey });
                }
            }
            this.scopes.set(scopeKey, entries);
            return entries;
        })();
        this.loading.set(scopeKey, load);
        try {
            return await load;
        }
        finally {
            this.loading.delete(scopeKey);
        }
    }
    /** Persist one scope to disk. Failures are logged, never thrown at the caller. */
    async persistScope(scopeKey) {
        const entries = this.scopes.get(scopeKey);
        if (!entries)
            return;
        const payload = {
            version: exports.SESSION_INFO_CACHE_VERSION,
            agentId: this.agentId,
            scopeKey,
            savedAt: Date.now(),
            entries: Object.fromEntries(entries),
        };
        try {
            await fsp.mkdir(this.dir, { recursive: true });
            await (0, atomic_json_store_1.atomicWriteFile)(this.filePathFor(scopeKey), JSON.stringify(payload));
            this.upgradingScopes.delete(scopeKey);
        }
        catch (error) {
            logger_1.logger.warn(`Failed to write cache for scope ${scopeKey}`, LOG_CONTEXT, { error });
            void (0, sentry_1.captureException)(error, { operation: 'sessionInfoCache:write', scopeKey });
        }
    }
    /**
     * Resolve every ref to its parsed info, parsing only the ones whose
     * fingerprint changed.
     *
     * @param scopeKey - Partition key, normally the folder the files live in.
     * @param refs - One entry per source file, in the order results should come back.
     * @param parse - Parses a single file on a cache miss. `null` means "skip this
     *   file" (unreadable, oversized, empty) and is not cached, so a later call
     *   retries it.
     * @returns The parsed infos in `refs` order, with skipped files omitted.
     */
    async resolve(scopeKey, refs, parse, options) {
        const entries = await this.loadScope(scopeKey);
        const resolved = new Array(refs.length).fill(null);
        const misses = [];
        refs.forEach((ref, index) => {
            const hit = entries.get(ref.key);
            if (hit && hit.fingerprint === ref.fingerprint) {
                resolved[index] = hit.info;
            }
            else {
                misses.push({ ref, index });
            }
        });
        let dirty = false;
        if (misses.length > 0) {
            // Every miss is entered into the scope as soon as it parses, and the
            // scope is checkpointed while the rest run, so a large first index (or
            // a version upgrade) killed part way resumes instead of starting over.
            // The final write below still runs for whatever the last checkpoint missed.
            const checkpoint = (0, cache_checkpointer_1.createCacheCheckpointer)(() => this.writes.enqueue(scopeKey, () => this.persistScope(scopeKey)));
            await (0, stats_indexing_1.withStatsIndexing)({
                id: 'session-index',
                label: 'Session list and token usage',
                reason: this.upgradingScopes.has(scopeKey) ? 'upgrade' : 'index',
            }, async (progress) => {
                progress.addWork(misses.length, misses.reduce((sum, { ref }) => sum + (ref.sizeBytes ?? 0), 0));
                await (0, concurrency_1.mapWithConcurrency)(misses, options?.concurrency ?? concurrency_1.LOCAL_SESSION_READ_CONCURRENCY, async ({ ref, index }) => {
                    try {
                        const info = await parse(ref);
                        if (!info)
                            return;
                        entries.set(ref.key, { fingerprint: ref.fingerprint, info });
                        resolved[index] = info;
                        dirty = true;
                    }
                    finally {
                        progress.advance(1, ref.sizeBytes ?? 0);
                        if (dirty)
                            checkpoint.maybe();
                    }
                });
            });
            await checkpoint.settle();
        }
        if (options?.prune) {
            const live = new Set(refs.map((ref) => ref.key));
            for (const key of entries.keys()) {
                if (!live.has(key)) {
                    entries.delete(key);
                    dirty = true;
                }
            }
        }
        if (dirty) {
            // Serialized per scope, and awaited so a caller that immediately exits
            // (CLI, quit) doesn't drop the write.
            await this.writes.enqueue(scopeKey, () => this.persistScope(scopeKey));
        }
        if (misses.length > 0) {
            logger_1.logger.debug(`Scope ${scopeKey}: ${refs.length - misses.length} cached, ${misses.length} parsed`, LOG_CONTEXT);
        }
        return resolved.filter((info) => info !== null);
    }
    /** Forget a scope's in-memory entries and delete its file. Primarily for tests/reset. */
    async invalidate(scopeKey) {
        this.scopes.delete(scopeKey);
        try {
            await fsp.unlink(this.filePathFor(scopeKey));
        }
        catch (error) {
            if (error?.code !== 'ENOENT') {
                logger_1.logger.warn(`Failed to delete cache for scope ${scopeKey}`, LOG_CONTEXT, { error });
            }
        }
    }
}
exports.SessionInfoCache = SessionInfoCache;
const instances = new Map();
/** Shared per-agent cache instance. */
function getSessionInfoCache(agentId) {
    let instance = instances.get(agentId);
    if (!instance) {
        instance = new SessionInfoCache(agentId);
        instances.set(agentId, instance);
    }
    return instance;
}
/** Test seam: swap in a cache with a temp base dir, or reset with `null`. */
function setSessionInfoCacheForTest(agentId, cache) {
    if (cache) {
        instances.set(agentId, cache);
    }
    else {
        instances.delete(agentId);
    }
}
