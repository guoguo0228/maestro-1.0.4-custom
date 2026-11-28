"use strict";
/**
 * Pianola scheduled re-learn host (main process).
 *
 * Fires the supervised, Encore-gated re-learn job on a fixed cadence (default
 * 6h), reusing the same "managed, self-gating, unref'd timer" lifecycle as the
 * plugin scheduler (PluginSchedulerHost) and the Pianola supervisor. The job
 * itself only PROPOSES (stages suggestions) and relaunches stale supervised
 * targets; it never overwrites the user's live profile or rules.
 *
 * Last-run marker: we deliberately do NOT persist a separate timestamp. The
 * staged suggestions file's `generatedAt` IS the durable last-run marker - a
 * successful run rewrites it - so "when did we last learn" is always re-derivable
 * from what was actually produced and can never drift from a side-channel
 * counter. The in-process interval simply re-fires on cadence; a tick missed
 * across an app restart is harmless because the job is idempotent (it re-stages,
 * never mutating live state).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PianolaRelearnScheduler = void 0;
const logger_1 = require("../utils/logger");
/** Default re-learn cadence: 6 hours. */
const DEFAULT_INTERVAL_MS = 21600000;
const LOG_CONTEXT = '[PianolaRelearn]';
class PianolaRelearnScheduler {
    constructor(deps) {
        this.deps = deps;
        this.timer = null;
        /**
         * Serializes ticks: set while a re-learn pass is in flight, cleared in a
         * finally so a slow mine can never overlap the next cadence fire.
         */
        this.inFlight = false;
    }
    /** Start the cadence. Idempotent. Self-gates per tick on the Encore flag. */
    start() {
        if (this.timer)
            return;
        const intervalMs = this.deps.intervalMs ?? DEFAULT_INTERVAL_MS;
        this.timer = setInterval(() => this.tick(), intervalMs);
        // Unref so the cadence never keeps the process alive on its own.
        this.timer.unref?.();
    }
    /** Stop the cadence. Idempotent. */
    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
    /**
     * One re-learn pass. Public for tests; safe to call directly. No-op when the
     * feature is off. Serialized: while a previous pass is still in flight a new
     * tick is skipped, so a mine slower than the cadence can never overlap runs.
     * Any rejection is swallowed so a failed run never tears down the interval,
     * and the in-flight flag is always cleared in a finally so a crash or
     * rejection can never wedge the scheduler.
     */
    tick() {
        if (!this.deps.isEnabled())
            return;
        if (this.inFlight)
            return;
        this.inFlight = true;
        void this.deps
            .runJob()
            .catch((err) => {
            logger_1.logger.warn(`${LOG_CONTEXT} re-learn job rejected: ${String(err)}`, LOG_CONTEXT);
        })
            .finally(() => {
            this.inFlight = false;
        });
    }
}
exports.PianolaRelearnScheduler = PianolaRelearnScheduler;
