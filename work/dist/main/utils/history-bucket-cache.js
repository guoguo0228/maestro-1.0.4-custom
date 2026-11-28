"use strict";
/**
 * History Bucket Cache
 *
 * Disk-backed (with in-memory hot path) cache for activity-graph bucket
 * aggregations. The graph view in the History panels needs to be
 * "all-encompassing" - it always covers the full history, regardless of how
 * the entry list below is paginated. Recomputing those buckets on every
 * lookback flip or fresh load gets expensive once a project's history grows
 * past tens of thousands of entries (especially the unified view across all
 * sessions), so we persist the result keyed by source-file fingerprint.
 *
 * Cache invalidation: when the underlying file's `mtimeMs`/`size` changes
 * (i.e. a new entry is appended), the cache misses and the caller is
 * expected to recompute and re-`set()`. The fingerprint is the caller's to
 * compose, and it has to cover EVERY source the aggregate reads - the history
 * graph mixes in a Cue-database stamp because its CUE series no longer comes
 * from the file (see `getCueHistoryFingerprint()`). The fingerprint is the caller's to
 * compose, and it has to cover EVERY source the aggregate reads - the history
 * graph mixes in a Cue-database stamp because its CUE series no longer comes
 * from the file (see `getCueHistoryFingerprint()`).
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
exports.HistoryBucketCache = exports.HISTORY_BUCKET_CACHE_VERSION = void 0;
exports.fileFingerprint = fileFingerprint;
exports.multiFileFingerprint = multiFileFingerprint;
exports.getHistoryBucketCache = getHistoryBucketCache;
exports.setHistoryBucketCacheForTest = setHistoryBucketCacheForTest;
const fs = __importStar(require("fs"));
const fsp = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
const electron_1 = require("electron");
const logger_1 = require("./logger");
const sentry_1 = require("./sentry");
const LOG_CONTEXT = '[HistoryBucketCache]';
/** Bump to invalidate every existing cache entry on disk. */
// v3: added the `agent` series / `agentCount` (cross-agent consults split out of
// `auto`). Cached v2 buckets tallied consults as AUTO, so they must be discarded
// rather than merged - the read path drops any entry whose version differs.
// v4: the CUE series now comes from cue_events rather than the history file.
// Both branches had independently shipped a v3 for DIFFERENT reasons (the agent
// series here, the cue_events source on main), so a cache written by either one
// is wrong for the other and the shared number could not tell them apart. This
// bump is what discards both.
exports.HISTORY_BUCKET_CACHE_VERSION = 4;
/**
 * Singleton cache. In-memory `Map` answers same-process repeats without
 * touching disk; disk persists across app restarts so cold starts skip
 * recomputation when the source files are unchanged.
 */
class HistoryBucketCache {
    constructor(baseDir) {
        this.memCache = new Map();
        /**
         * Tracks in-flight disk reads so concurrent get() calls for the same
         * key share one readFile rather than racing. Cleared as soon as the
         * read settles. Important on the cold-cache path where the activity
         * graph and the unified history view can both hit the same key in
         * the same tick.
         */
        this.inflightReads = new Map();
        this.cacheDir = path.join(baseDir ?? electron_1.app.getPath('userData'), 'history-cache');
        // Note: directory creation is deferred to the first set() so the
        // constructor stays sync. get() tolerates a missing dir by returning
        // null on read failure.
    }
    async ensureDir() {
        try {
            await fsp.mkdir(this.cacheDir, { recursive: true });
        }
        catch (err) {
            logger_1.logger.warn(`Failed to create cache dir: ${err}`, LOG_CONTEXT);
        }
    }
    /** Hash the cache key to keep filenames bounded and filesystem-safe. */
    filePathFor(cacheKey) {
        const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 32);
        return path.join(this.cacheDir, `${hash}.json`);
    }
    /**
     * Returns cached data only if `expectedFingerprint` matches what was stored.
     * Otherwise returns null - caller should recompute and call `set()`.
     *
     * Warm path (in-memory hit): returns synchronously-resolved promise; no
     * disk I/O. Cold path: reads via fs/promises so it doesn't block other
     * IPC handlers behind a sync read while the activity graph initializes.
     */
    async get(cacheKey, expectedFingerprint) {
        const mem = this.memCache.get(cacheKey);
        if (mem && mem.sourceFingerprint === expectedFingerprint)
            return mem;
        // De-dupe in-flight reads for the same key. Without this, a renderer
        // that asks for the same bucket twice in quick succession (e.g. graph
        // + summary panel) would issue two parallel disk reads.
        const existing = this.inflightReads.get(cacheKey);
        if (existing) {
            const data = await existing;
            if (data && data.sourceFingerprint === expectedFingerprint)
                return data;
            return null;
        }
        const fp = this.filePathFor(cacheKey);
        const readPromise = (async () => {
            try {
                const raw = await fsp.readFile(fp, 'utf-8');
                const data = JSON.parse(raw);
                if (data.version !== exports.HISTORY_BUCKET_CACHE_VERSION)
                    return null;
                this.memCache.set(cacheKey, data);
                return data;
            }
            catch (err) {
                const code = err.code;
                if (code === 'ENOENT')
                    return null; // cold-cache miss is expected
                logger_1.logger.warn(`Failed to read cache for ${cacheKey}: ${err}`, LOG_CONTEXT);
                return null;
            }
        })();
        this.inflightReads.set(cacheKey, readPromise);
        try {
            const data = await readPromise;
            if (data && data.sourceFingerprint !== expectedFingerprint)
                return null;
            return data;
        }
        finally {
            this.inflightReads.delete(cacheKey);
        }
    }
    async set(data) {
        this.memCache.set(data.cacheKey, data);
        try {
            await this.ensureDir();
            await fsp.writeFile(this.filePathFor(data.cacheKey), JSON.stringify(data), 'utf-8');
        }
        catch (err) {
            logger_1.logger.warn(`Failed to write cache for ${data.cacheKey}: ${err}`, LOG_CONTEXT);
            void (0, sentry_1.captureException)(err, {
                operation: 'history-bucket-cache:write',
                cacheKey: data.cacheKey,
            });
        }
    }
    async invalidate(cacheKey) {
        this.memCache.delete(cacheKey);
        const fp = this.filePathFor(cacheKey);
        try {
            await fsp.unlink(fp);
        }
        catch (err) {
            const code = err.code;
            if (code === 'ENOENT')
                return; // already gone is fine
            logger_1.logger.warn(`Failed to delete cache for ${cacheKey}: ${err}`, LOG_CONTEXT);
        }
    }
    async clear() {
        this.memCache.clear();
        try {
            const entries = await fsp.readdir(this.cacheDir);
            await Promise.all(entries
                .filter((f) => f.endsWith('.json'))
                .map((f) => fsp.unlink(path.join(this.cacheDir, f)).catch(() => undefined)));
        }
        catch (err) {
            const code = err.code;
            if (code === 'ENOENT')
                return; // cache dir doesn't exist yet - nothing to clear
            logger_1.logger.warn(`Failed to clear cache dir: ${err}`, LOG_CONTEXT);
        }
    }
    getCacheDir() {
        return this.cacheDir;
    }
}
exports.HistoryBucketCache = HistoryBucketCache;
/**
 * Fingerprint a single file from its mtime + size. `'missing'` for files
 * that don't exist so the cache invalidates if the file is later created.
 */
function fileFingerprint(filePath) {
    try {
        const stat = fs.statSync(filePath);
        return `${stat.mtimeMs}-${stat.size}`;
    }
    catch {
        return 'missing';
    }
}
/**
 * Composite fingerprint over many files. Stable under reordering by sorting
 * paths first; the hash is short enough to keep cache keys compact.
 */
function multiFileFingerprint(filePaths) {
    const sorted = [...filePaths].sort();
    const parts = sorted.map((fp) => `${fp}:${fileFingerprint(fp)}`);
    return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}
let instance = null;
function getHistoryBucketCache() {
    if (!instance)
        instance = new HistoryBucketCache();
    return instance;
}
/** Test seam - replace the singleton. */
function setHistoryBucketCacheForTest(cache) {
    instance = cache;
}
