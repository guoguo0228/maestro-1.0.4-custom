"use strict";
/**
 * @file idle-watchdog.ts
 * @description A silence budget for a supervised agent process.
 *
 * Every place Maestro spawns an agent on the user's behalf and waits for it to
 * finish needs the same answer to "is it still working, or is it wedged?", and
 * a plain `setTimeout` armed at spawn cannot tell those apart: it measures TOTAL
 * wall clock, so an agent emitting output every second and one that died a
 * minute in look identical to it. That is not a hypothetical - Group Chat's
 * participant timeout was exactly that shape, and it declared a participant dead
 * at ten minutes while the transcript showed 19-41 events per minute right
 * through the cutoff.
 *
 * So the budget here is SILENCE, not duration: the caller `touch()`es on every
 * proof of life and the clock restarts. A separate, optional hard ceiling bounds
 * the run regardless, because an agent stuck in a tool loop can chatter forever
 * and never let the idle budget expire - the two failure modes are different and
 * one timer cannot cover both.
 *
 * Deliberately free of any EventEmitter or process-manager coupling. What counts
 * as proof of life differs per caller (cross-agent consults listen to four
 * process-manager events; Group Chat is pinged from the shared data listener
 * that already resolves a session id to a room and a participant), and pushing
 * that decision into the watchdog would force one of them to fake the other's
 * event shape.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createIdleWatchdog = createIdleWatchdog;
/**
 * Start watching a supervised run. The idle budget is armed immediately, so the
 * caller does not need an initial `touch()`.
 */
function createIdleWatchdog(options) {
    const { idleMs, maxMs, onIdle, onMax } = options;
    let idleTimer;
    let maxTimer;
    // One flag guards both callbacks. A run that goes silent exactly as it hits
    // its ceiling must report one outcome, not two, and both handlers below tend
    // to kill the same process.
    let settled = false;
    const clearTimers = () => {
        if (idleTimer)
            clearTimeout(idleTimer);
        if (maxTimer)
            clearTimeout(maxTimer);
        idleTimer = undefined;
        maxTimer = undefined;
    };
    const settle = (fire) => {
        if (settled)
            return;
        settled = true;
        clearTimers();
        fire();
    };
    const armIdle = () => {
        if (settled)
            return;
        if (idleTimer)
            clearTimeout(idleTimer);
        idleTimer = setTimeout(() => settle(onIdle), idleMs);
    };
    if (maxMs !== undefined) {
        maxTimer = setTimeout(() => settle(onMax ?? onIdle), maxMs);
    }
    armIdle();
    return {
        touch: armIdle,
        disarm: () => {
            settled = true;
            clearTimers();
        },
    };
}
