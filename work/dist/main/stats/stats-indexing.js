"use strict";
/**
 * Stats indexing registry: the main-process source of truth for how far the
 * long transcript scans have got (see `src/shared/statsIndexing.ts`).
 *
 * A scan joins a group by `id`, so the per-project `listSessions` calls the
 * token-usage accessor makes in parallel all feed ONE bar instead of a modal per
 * project folder. A group ends when its last participant ends.
 *
 * Deliberately electron-free: the broadcaster is injected by the stats IPC
 * registration, so this module can be driven by a unit test, and a scan that
 * runs with no window open (the CLI asking for token usage) still updates the
 * state `maestro-cli stats-indexing` reads.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STATS_INDEXING_BROADCAST_INTERVAL_MS = exports.STATS_INDEXING_CHANNEL = void 0;
exports.setStatsIndexingBroadcaster = setStatsIndexingBroadcaster;
exports.getStatsIndexingState = getStatsIndexingState;
exports.beginStatsIndexing = beginStatsIndexing;
exports.withStatsIndexing = withStatsIndexing;
exports.resetStatsIndexingForTest = resetStatsIndexingForTest;
const statsIndexing_1 = require("../../shared/statsIndexing");
/** Push channel the renderer subscribes to. */
exports.STATS_INDEXING_CHANNEL = 'stats:indexingUpdate';
/** Progress pushes are coalesced to this interval; begin and end push at once. */
exports.STATS_INDEXING_BROADCAST_INTERVAL_MS = 250;
const groups = new Map();
let broadcaster = null;
let pendingBroadcast = null;
/** Whether the last push carried a job large enough to show. */
let lastPushVisible = false;
/** Wire the push. Called once from the stats IPC registration. */
function setStatsIndexingBroadcaster(next) {
    broadcaster = next;
}
function getStatsIndexingState() {
    if (groups.size === 0)
        return statsIndexing_1.EMPTY_STATS_INDEXING_STATE;
    return { jobs: [...groups.values()].map((group) => ({ ...group.job })) };
}
function beginStatsIndexing(options) {
    const now = Date.now();
    let group = groups.get(options.id);
    if (!group) {
        const created = {
            job: {
                id: options.id,
                label: options.label,
                reason: options.reason,
                doneFiles: 0,
                totalFiles: 0,
                doneBytes: 0,
                totalBytes: 0,
                startedAt: now,
                updatedAt: now,
            },
            participants: 0,
            revealTimer: null,
        };
        created.revealTimer = setTimeout(() => {
            created.revealTimer = null;
            push();
        }, statsIndexing_1.STATS_INDEXING_VISIBLE_AFTER_MS);
        created.revealTimer.unref?.();
        groups.set(options.id, created);
        group = created;
    }
    else if (options.reason === 'upgrade') {
        group.job.reason = 'upgrade';
    }
    group.participants += 1;
    const owned = group;
    let ended = false;
    return {
        addWork(files, bytes) {
            if (ended)
                return;
            owned.job.totalFiles += files;
            owned.job.totalBytes += bytes;
            owned.job.updatedAt = Date.now();
            scheduleBroadcast();
        },
        advance(files, bytes) {
            if (ended)
                return;
            owned.job.doneFiles = Math.min(owned.job.totalFiles, owned.job.doneFiles + files);
            owned.job.doneBytes = Math.min(owned.job.totalBytes, owned.job.doneBytes + bytes);
            owned.job.updatedAt = Date.now();
            scheduleBroadcast();
        },
        end() {
            if (ended)
                return;
            ended = true;
            owned.participants -= 1;
            if (owned.participants <= 0 && groups.get(owned.job.id) === owned) {
                if (owned.revealTimer)
                    clearTimeout(owned.revealTimer);
                owned.revealTimer = null;
                groups.delete(owned.job.id);
            }
            broadcastNow();
        },
    };
}
/**
 * Run `work` as a participant of a group, ending it however `work` settles.
 * The `end()` in a `finally` is the whole point: a scan that throws must not
 * leave a bar on screen at 40% forever.
 */
async function withStatsIndexing(options, work) {
    const handle = beginStatsIndexing(options);
    try {
        return await work(handle);
    }
    finally {
        handle.end();
    }
}
function scheduleBroadcast() {
    if (pendingBroadcast)
        return;
    pendingBroadcast = setTimeout(() => {
        pendingBroadcast = null;
        push();
    }, exports.STATS_INDEXING_BROADCAST_INTERVAL_MS);
}
function broadcastNow() {
    if (pendingBroadcast) {
        clearTimeout(pendingBroadcast);
        pendingBroadcast = null;
    }
    push();
}
/**
 * Push the state to every window, unless nothing visible changed. Listing one
 * project's sessions opens a group for a handful of files several times a
 * minute, and most dashboard opens finish their scan in seconds; none of that
 * is ever shown, so it must not cost every window an IPC message. The push
 * that takes the last visible job away still goes out, so a bar on screen is
 * always cleared.
 *
 * This is also where a slow scan is latched as `surfaced`: deciding here, in
 * the one place that owns the clock, keeps the desktop, the web mirror, and
 * `maestro-cli stats-indexing` agreeing about whether a scan is showing.
 */
function push() {
    const now = Date.now();
    for (const group of groups.values()) {
        if (!group.job.surfaced && (0, statsIndexing_1.shouldSurfaceIndexingJob)(group.job, now)) {
            group.job.surfaced = true;
        }
    }
    const state = getStatsIndexingState();
    const visible = (0, statsIndexing_1.visibleIndexingJobs)(state).length > 0;
    if (!visible && !lastPushVisible)
        return;
    lastPushVisible = visible;
    broadcaster?.(state);
}
/** Test seam: forget every group and any pending push. */
function resetStatsIndexingForTest() {
    for (const group of groups.values()) {
        if (group.revealTimer)
            clearTimeout(group.revealTimer);
    }
    groups.clear();
    if (pendingBroadcast)
        clearTimeout(pendingBroadcast);
    pendingBroadcast = null;
    broadcaster = null;
    lastPushVisible = false;
}
