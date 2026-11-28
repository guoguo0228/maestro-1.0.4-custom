"use strict";
/**
 * Cue Recovery Service - owns engine bootstrap and sleep/wake recovery.
 *
 * Wraps three previously-scattered concerns into one place:
 * 1. Database init + event prune at engine start
 * 2. Sleep gap detection (heartbeat-based)
 * 3. Missed-event reconciliation after wake
 *
 * Database lifecycle (init / shutdown) used to live inline in `engine.start()`
 * and `engine.stop()`. Sleep detection lived inside `cue-heartbeat.ts`. Splitting
 * them out lets the engine become a thin façade that just calls
 * `recoveryService.init()` / `detectSleepAndReconcile()` / `shutdown()`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ORPHANED_RUN_MESSAGE = exports.EVENT_PRUNE_AGE_MS = exports.SLEEP_THRESHOLD_MS = void 0;
exports.createCueRecoveryService = createCueRecoveryService;
const retention_1 = require("../../shared/cue/retention");
const cue_db_1 = require("./cue-db");
const cue_reconciler_1 = require("./cue-reconciler");
const sentry_1 = require("../utils/sentry");
/** Sleep gap threshold for triggering reconciliation. Same as the old heartbeat module. */
exports.SLEEP_THRESHOLD_MS = 120000; // 2 minutes
/**
 * Fallback prune window: Cue events older than this are pruned at engine start
 * when the user's `cueHistoryRetentionDays` setting is missing or unusable.
 *
 * Aliases {@link DEFAULT_CUE_HISTORY_RETENTION_MS} so the fallback and the
 * setting's own default are the same number. They used to differ (this was a
 * hardcoded 7 days), which would have had the engine delete a week of rows the
 * Activity Log promised to keep for two.
 */
exports.EVENT_PRUNE_AGE_MS = retention_1.DEFAULT_CUE_HISTORY_RETENTION_MS;
/** Stamped on a run whose engine died before the run finished. */
exports.ORPHANED_RUN_MESSAGE = 'The Cue engine exited before this run finished (crash, forced kill, or power loss). Its outcome was not recorded.';
function createCueRecoveryService(deps) {
    function openCueDb() {
        (0, cue_db_1.initCueDb)((level, msg) => deps.onLog(level, msg));
        (0, cue_db_1.pruneCueEvents)((0, retention_1.resolveCueHistoryRetentionMs)(deps.getCueHistoryRetentionDays?.()));
        const orphaned = (0, cue_db_1.failOrphanedRunningEvents)(exports.ORPHANED_RUN_MESSAGE);
        if (orphaned > 0) {
            deps.onLog('warn', `[CUE] Marked ${orphaned} run(s) left running by an engine that exited unexpectedly as failed`);
        }
    }
    function init() {
        try {
            try {
                openCueDb();
            }
            catch (error) {
                // A damaged cue.db fails the same way on every boot, so without this
                // Cue never starts again until the user finds and deletes the file.
                // Corruption can surface in initCueDb() or only on the first write
                // (pruneCueEvents), which is why the whole open sequence is retried.
                if (!(0, cue_db_1.isCueDbCorruptionError)(error) || !(0, cue_db_1.quarantineCorruptCueDb)())
                    throw error;
                deps.onLog('warn', '[CUE] Cue database was corrupt - moved it aside and started a new one. Past Cue activity history is not shown.');
                // Reported, not thrown: the engine recovers, but we still want to
                // know how often this happens.
                (0, sentry_1.captureException)(error, { extra: { operation: 'cue.dbCorruptRecovered' } });
                openCueDb();
            }
            return { ok: true };
        }
        catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            deps.onLog('error', `[CUE] Failed to initialize Cue database - engine will not start: ${err.message}`);
            (0, sentry_1.captureException)(err, { extra: { operation: 'cue.dbInit' } });
            return { ok: false, error: err };
        }
    }
    function detectSleepAndReconcile(options = {}) {
        try {
            const lastHeartbeat = (0, cue_db_1.getLastHeartbeat)();
            if (lastHeartbeat === null)
                return; // First ever start - nothing to reconcile
            const now = Date.now();
            const gapMs = now - lastHeartbeat;
            // A negative gap means the system clock jumped backward since the
            // last heartbeat. Running reconciliation in that state would fire
            // "missed" events that haven't actually been missed.
            if (gapMs < 0) {
                deps.onLog('cue', `[CUE] Clock moved backward (gap: ${gapMs}ms) - skipping sleep reconciliation`);
                return;
            }
            if (gapMs < exports.SLEEP_THRESHOLD_MS)
                return;
            const gapMinutes = Math.round(gapMs / 60000);
            deps.onLog('cue', `[CUE] Sleep detected (gap: ${gapMinutes}m). Reconciling missed events.`);
            const reconcileSessions = new Map();
            const sessions = deps.getSessions();
            for (const [sessionId, state] of sessions) {
                reconcileSessions.set(sessionId, {
                    config: state.config,
                    sessionName: state.sessionName,
                });
            }
            (0, cue_reconciler_1.reconcileMissedTimeEvents)({
                sleepStartMs: lastHeartbeat,
                wakeTimeMs: now,
                sessions: reconcileSessions,
                // At engine start every heartbeat fires on its own; see ReconcileConfig.
                skipHeartbeats: options.atEngineStart === true,
                onDispatch: (sessionId, sub, event) => {
                    deps.onDispatch(sessionId, sub, event);
                },
                onLog: (level, message) => {
                    deps.onLog(level, message);
                },
            });
        }
        catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            deps.onLog('warn', `[CUE] Sleep detection failed: ${err.message}`);
            (0, sentry_1.captureException)(err, { extra: { operation: 'cue.sleepDetection' } });
        }
    }
    function shutdown() {
        try {
            (0, cue_db_1.closeCueDb)();
        }
        catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            deps.onLog('error', `[CUE] Shutdown/closeCueDb failed: ${err.message}`);
            (0, sentry_1.captureException)(err, { extra: { operation: 'cue.shutdown.closeCueDb' } });
        }
    }
    return { init, detectSleepAndReconcile, shutdown };
}
