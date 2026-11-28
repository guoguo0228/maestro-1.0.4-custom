"use strict";
/**
 * Trigger source for `time.heartbeat` subscriptions.
 *
 * Wraps `setInterval` and fires the subscription's prompt on a fixed cadence
 * (`interval_minutes`). Mirrors the historical "fire immediately on start,
 * then on every interval" behaviour but routes both fire paths through a
 * single helper so the dispatch logic stops being duplicated.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueHeartbeatTriggerSource = createCueHeartbeatTriggerSource;
const cue_types_1 = require("../cue-types");
const cue_trigger_filter_1 = require("./cue-trigger-filter");
function createCueHeartbeatTriggerSource(ctx) {
    const intervalMinutes = ctx.subscription.interval_minutes;
    if (typeof intervalMinutes !== 'number' || intervalMinutes <= 0) {
        return null;
    }
    const intervalMs = intervalMinutes * 60 * 1000;
    let timer = null;
    let nextFireMs = null;
    function fire(label) {
        const missedCount = nextFireMs === null ? 0 : Math.floor((Date.now() - nextFireMs) / intervalMs);
        // Log only, never a `triggerHealthWarning`: that payload raises a sticky
        // toast, and a late tick is almost always the machine waking from sleep.
        // Every heartbeat on every agent misses at once then, the trigger already
        // recovers by firing once, and the user has nothing to act on.
        if (missedCount > 0) {
            ctx.onLog('warn', `[CUE] "${ctx.subscription.name}" missed ${missedCount} heartbeat interval(s); evaluating once`);
        }
        const event = (0, cue_types_1.createCueEvent)('time.heartbeat', ctx.subscription.name, {
            interval_minutes: intervalMinutes,
            ...(missedCount > 0 ? { missedCount } : {}),
        });
        // Always advance nextFireMs so nextTriggerAt() stays current even when the
        // filter rejects the event and ctx.emit is skipped.
        nextFireMs = Date.now() + intervalMs;
        if (!(0, cue_trigger_filter_1.passesFilter)(ctx.subscription, event, ctx.onLog))
            return;
        ctx.onLog('cue', `[CUE] "${ctx.subscription.name}" triggered (${label})`);
        ctx.emit(event);
    }
    return {
        start() {
            if (timer)
                return; // idempotent
            // Fire once immediately on start, mirroring the legacy behaviour where
            // users expect a heartbeat to run as soon as Cue picks up the config.
            fire('time.heartbeat, initial');
            // Then on the configured interval. Each tick checks ctx.enabled() so
            // that disabling the engine takes effect immediately even if a timer
            // callback was already queued by the event loop.
            timer = setInterval(() => {
                if (!ctx.enabled())
                    return;
                fire('time.heartbeat');
            }, intervalMs);
        },
        stop() {
            if (timer) {
                clearInterval(timer);
                timer = null;
            }
            nextFireMs = null;
        },
        nextTriggerAt() {
            return nextFireMs;
        },
    };
}
