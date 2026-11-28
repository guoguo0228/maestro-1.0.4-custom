"use strict";
/**
 * Heartbeat writer for the Cue Engine.
 *
 * Writes a heartbeat timestamp to the Cue database every 30 seconds. The
 * sleep-gap detection and missed-event reconciliation that used to live here
 * moved to {@link createCueRecoveryService} so that bootstrap, recovery, and
 * heartbeat-writing each have a single owner.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.EVENT_PRUNE_AGE_MS = exports.SLEEP_THRESHOLD_MS = exports.HEARTBEAT_FAILURE_REPORT_THRESHOLD = exports.HEARTBEAT_INTERVAL_MS = void 0;
exports.createCueHeartbeat = createCueHeartbeat;
const cue_db_1 = require("./cue-db");
const sentry_1 = require("../utils/sentry");
exports.HEARTBEAT_INTERVAL_MS = 30000; // 30 seconds
/**
 * Report to Sentry after this many consecutive heartbeat write failures. Tuned
 * so transient DB locks (WAL-busy, macOS sleep-wake races) don't spam - but a
 * persistent failure surfaces within ~90 seconds.
 */
exports.HEARTBEAT_FAILURE_REPORT_THRESHOLD = 3;
/** @deprecated Re-exported for backwards compat with cue-recovery-service. */
var cue_recovery_service_1 = require("./cue-recovery-service");
Object.defineProperty(exports, "SLEEP_THRESHOLD_MS", { enumerable: true, get: function () { return cue_recovery_service_1.SLEEP_THRESHOLD_MS; } });
Object.defineProperty(exports, "EVENT_PRUNE_AGE_MS", { enumerable: true, get: function () { return cue_recovery_service_1.EVENT_PRUNE_AGE_MS; } });
/**
 * Recognize the transient SQLite busy/lock signatures that the
 * HEARTBEAT_FAILURE_REPORT_THRESHOLD exists to absorb (WAL-busy, macOS
 * sleep-wake races). Anything unrecognized is treated as unexpected and
 * surfaces to Sentry immediately rather than hiding behind the threshold.
 */
function isRecoverableHeartbeatError(err) {
    if (!err || typeof err !== 'object')
        return false;
    const code = err.code;
    if (code === 'SQLITE_BUSY' ||
        code === 'SQLITE_BUSY_RECOVERY' ||
        code === 'SQLITE_BUSY_SNAPSHOT' ||
        code === 'SQLITE_BUSY_TIMEOUT' ||
        code === 'SQLITE_LOCKED' ||
        code === 'SQLITE_LOCKED_SHAREDCACHE') {
        return true;
    }
    const message = err.message;
    if (typeof message !== 'string')
        return false;
    return /\bdatabase is locked\b|\bSQLITE_BUSY\b|\bSQLITE_LOCKED\b/i.test(message);
}
function createCueHeartbeat(hooksOrOnTick) {
    // Back-compat: early wiring passed a bare onTick callback. Accept either.
    const hooks = typeof hooksOrOnTick === 'function' ? { onTick: hooksOrOnTick } : (hooksOrOnTick ?? {});
    let heartbeatInterval = null;
    let consecutiveFailures = 0;
    // Per-streak dedup for unknown errors: track every signature reported so far
    // in the streak (Set), so alternating novel errors each get one Sentry event
    // rather than re-firing on each switch. onFailureEmitted ensures hooks.onFailure
    // fires at most once per streak regardless of how many distinct signatures appear.
    let reportedUnknownSignatures = new Set();
    let onFailureEmitted = false;
    function attempt() {
        try {
            (0, cue_db_1.updateHeartbeat)();
            consecutiveFailures = 0;
            // Reset dedup state so the next distinct error streak gets reported fresh.
            reportedUnknownSignatures = new Set();
            onFailureEmitted = false;
        }
        catch (err) {
            consecutiveFailures++;
            if (isRecoverableHeartbeatError(err)) {
                // Transient DB lock / sleep-wake race: report exactly once per
                // run of failures (strict equality). Runs that recover before
                // the threshold never reach Sentry; ongoing failures are
                // represented by a single event, not a storm.
                if (consecutiveFailures === exports.HEARTBEAT_FAILURE_REPORT_THRESHOLD) {
                    void (0, sentry_1.captureException)(err, {
                        operation: 'cue:heartbeat',
                        consecutiveFailures,
                    });
                    hooks.onFailure?.({ type: 'heartbeatFailure', consecutiveFailures });
                }
            }
            else {
                // Unexpected shape - surface immediately, but deduplicate by error
                // signature within a single failure streak to avoid a Sentry storm.
                // Each distinct signature gets one Sentry event (Set tracks reported ones).
                // hooks.onFailure fires at most once per streak (onFailureEmitted gate).
                const signature = (err instanceof Error ? err.message || err.name || err.stack : String(err)) ?? '';
                if (!reportedUnknownSignatures.has(signature)) {
                    reportedUnknownSignatures.add(signature);
                    void (0, sentry_1.captureException)(err, {
                        operation: 'cue:heartbeat',
                        consecutiveFailures,
                    });
                }
                if (!onFailureEmitted) {
                    onFailureEmitted = true;
                    hooks.onFailure?.({ type: 'heartbeatFailure', consecutiveFailures });
                }
            }
        }
    }
    function startHeartbeat() {
        stopHeartbeat();
        attempt();
        heartbeatInterval = setInterval(() => {
            attempt();
            hooks.onTick?.();
        }, exports.HEARTBEAT_INTERVAL_MS);
    }
    function stopHeartbeat() {
        if (heartbeatInterval) {
            clearInterval(heartbeatInterval);
            heartbeatInterval = null;
        }
        // Counter resets on stop so a subsequent start() gets a fresh window -
        // matches the engine re-enable semantics elsewhere in the codebase.
        consecutiveFailures = 0;
        reportedUnknownSignatures = new Set();
        onFailureEmitted = false;
    }
    return {
        start: startHeartbeat,
        stop: stopHeartbeat,
    };
}
