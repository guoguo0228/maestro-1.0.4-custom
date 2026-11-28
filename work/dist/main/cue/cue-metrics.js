"use strict";
/**
 * Cue Metrics - in-process counter aggregation for engine observability.
 *
 * Zero I/O per increment. Snapshot is plain-JSON so it can ride the IPC wire
 * unchanged. Each subsystem receives only the keys it needs via the typed
 * `increment(key, by?)` method - no shared mutable state leaks.
 *
 * Reset on engine stop so re-enable starts fresh.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueMetrics = createCueMetrics;
function zero() {
    return {
        runsStarted: 0,
        runsCompleted: 0,
        runsFailed: 0,
        runsTimedOut: 0,
        runsStopped: 0,
        eventsDropped: 0,
        queueRestored: 0,
        fanInTimeouts: 0,
        fanInCompletions: 0,
        githubPollErrors: 0,
        rateLimitBackoffs: 0,
        configReloads: 0,
        pathTraversalsBlocked: 0,
        heartbeatFailures: 0,
        startedAt: Date.now(),
    };
}
function createCueMetrics() {
    let state = zero();
    return {
        snapshot() {
            return { ...state };
        },
        increment(key, by = 1) {
            state[key] += by;
        },
        reset() {
            state = zero();
        },
    };
}
