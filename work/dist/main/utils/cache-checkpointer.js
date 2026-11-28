"use strict";
/**
 * Periodic saves for a long scan that mutates a cache in place, so a scan the
 * user kills part way resumes from the last checkpoint instead of from zero.
 *
 * Shared by the global stats scan, the per-project stats scan, and the session
 * info cache. Its own module rather than a member of `statsCache.ts` so the
 * session info cache does not have to depend on the stats cache to use it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STATS_CACHE_CHECKPOINT_INTERVAL_MS = void 0;
exports.createCacheCheckpointer = createCacheCheckpointer;
/** How often a long scan saves its cache part way through. */
exports.STATS_CACHE_CHECKPOINT_INTERVAL_MS = 5000;
/**
 * Periodic saves for a scan that mutates its cache in place. `save` must
 * swallow its own failures (both cache savers do); a checkpoint that fails is
 * simply a lost checkpoint, and the final save still runs.
 */
function createCacheCheckpointer(save, intervalMs = exports.STATS_CACHE_CHECKPOINT_INTERVAL_MS) {
    let lastSavedAt = Date.now();
    let inFlight = null;
    return {
        maybe() {
            if (inFlight || Date.now() - lastSavedAt < intervalMs)
                return;
            lastSavedAt = Date.now();
            inFlight = save().finally(() => {
                inFlight = null;
            });
        },
        async settle() {
            await inFlight;
        },
    };
}
