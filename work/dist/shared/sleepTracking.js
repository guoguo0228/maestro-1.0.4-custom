"use strict";
/**
 * Sleep Tracking - the math behind "duration, minus the time the machine slept".
 *
 * A span measured as `Date.now() - start` counts machine sleep as work: the
 * wall clock keeps running while the process is frozen. Neither process can
 * notice that on its own - the renderer's Page Visibility state never changes
 * across a suspend, and a timer that should have fired during sleep simply
 * fires late. Only `powerMonitor` in the main process sees the suspend/resume
 * pair, so it measures the gap and every tracker subtracts it.
 *
 * Each process owns ONE tracker instance:
 * - main: `src/main/utils/sleep-tracker.ts` (fed by `powerMonitor`)
 * - renderer: `src/renderer/services/systemSleep.ts` (fed by `app:systemResume`)
 *
 * This module is the shared implementation so those two can't drift.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSleepTracker = createSleepTracker;
/** How many recent wakes `sleepMsSince()` can look back over. */
const WAKE_LOG_LIMIT = 500;
function createSleepTracker(options = {}) {
    let totalSleepMs = 0;
    const handlers = new Set();
    /** Recent wakes, oldest first: when the machine woke and how long it slept. */
    const wakeLog = [];
    const getTotalSleepMs = () => totalSleepMs;
    return {
        recordSleep(sleptMs) {
            if (!Number.isFinite(sleptMs) || sleptMs <= 0) {
                return;
            }
            totalSleepMs += sleptMs;
            wakeLog.push({ wokeAt: Date.now(), sleptMs });
            if (wakeLog.length > WAKE_LOG_LIMIT) {
                wakeLog.shift();
            }
            options.onRecord?.(sleptMs);
            for (const handler of handlers) {
                handler(sleptMs);
            }
        },
        getTotalSleepMs,
        sleepMsSince(sinceTimestamp) {
            let total = 0;
            // Walk backwards: the entries of interest are the newest ones.
            for (let i = wakeLog.length - 1; i >= 0; i--) {
                if (wakeLog[i].wokeAt < sinceTimestamp)
                    break;
                total += wakeLog[i].sleptMs;
            }
            return total;
        },
        onSleep(handler) {
            handlers.add(handler);
            return () => {
                handlers.delete(handler);
            };
        },
        beginSpan() {
            return { startedAt: Date.now(), sleptMsAtStart: totalSleepMs };
        },
        elapsedMs(span) {
            const wallClockMs = Date.now() - span.startedAt;
            const sleptDuringSpan = totalSleepMs - span.sleptMsAtStart;
            return Math.max(0, wallClockMs - sleptDuringSpan);
        },
        reset() {
            totalSleepMs = 0;
            handlers.clear();
            wakeLog.length = 0;
        },
    };
}
