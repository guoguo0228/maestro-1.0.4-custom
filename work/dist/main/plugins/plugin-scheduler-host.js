"use strict";
/**
 * Supervised plugin scheduler (main process).
 *
 * Fires the declarative cue triggers that active plugins contribute, on a fixed
 * poll cadence, reusing the same "managed, encore-gated, survives app restart"
 * lifecycle pattern as the Pianola supervisor. It does NOT touch the per-project
 * Cue engine - plugin triggers are global and plugin-scoped - so it cannot
 * destabilize that subsystem.
 *
 * Tier 0 executes only the safe `notify` action (a toast). The `dispatch` action
 * is honored ONLY when a dispatch implementation is injected (it requires the
 * agents:dispatch capability path, which is reviewed/wired separately); until
 * then dispatch triggers are skipped with a log line, not silently dropped.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PluginSchedulerHost = void 0;
const logger_1 = require("../utils/logger");
const plugin_scheduler_1 = require("../../shared/plugins/plugin-scheduler");
const DEFAULT_POLL_MS = 30000;
class PluginSchedulerHost {
    constructor(deps) {
        this.deps = deps;
        this.state = {};
        this.timer = null;
    }
    /** Start the poll loop. Idempotent. Self-gates per tick on the Encore flag. */
    start() {
        if (this.timer)
            return;
        const pollMs = this.deps.pollMs ?? DEFAULT_POLL_MS;
        this.timer = setInterval(() => this.tick(), pollMs);
        // Unref so the timer never keeps the process alive on its own.
        this.timer.unref?.();
    }
    /** Stop the poll loop and clear fire state. */
    stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.state = {};
    }
    /** One scheduling pass. Public for tests; safe to call directly. */
    tick() {
        if (!this.deps.isEnabled()) {
            // Feature off: drop state so re-enabling re-seeds intervals cleanly.
            this.state = {};
            return;
        }
        const triggers = this.deps.getTriggers();
        const { due, nextState } = (0, plugin_scheduler_1.computeDueTriggers)(triggers, this.state, (0, plugin_scheduler_1.schedulerNowFromDate)(new Date()));
        this.state = nextState;
        for (const trigger of due) {
            try {
                if (trigger.action === 'notify') {
                    this.deps.notify(trigger);
                }
                else if (trigger.action === 'dispatch') {
                    const verdict = this.deps.evaluateDispatch?.(trigger);
                    if (verdict?.eligible && this.deps.dispatch) {
                        this.deps.dispatch(trigger);
                        logger_1.logger.info(`[Plugins] dispatched cue trigger "${trigger.id}" (risk ${verdict.risk})`, '[Plugins]');
                    }
                    else {
                        // Blocked by risk, or auto-execution not wired (agents:dispatch
                        // stays inert pending the Phase-3 sandbox): surface the intent to
                        // the user instead of silently dropping it.
                        this.deps.notify(trigger);
                        logger_1.logger.info(`[Plugins] cue trigger "${trigger.id}" not auto-dispatched (${verdict?.reason ?? 'dispatch gate not wired'})`, '[Plugins]');
                    }
                }
            }
            catch (err) {
                logger_1.logger.warn(`[Plugins] cue trigger "${trigger.id}" failed: ${String(err)}`, '[Plugins]');
            }
        }
    }
}
exports.PluginSchedulerHost = PluginSchedulerHost;
