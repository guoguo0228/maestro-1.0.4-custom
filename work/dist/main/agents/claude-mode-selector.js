"use strict";
/**
 * Claude Mode Selector
 *
 * Pure, deterministic function for deciding whether a Claude Code spawn runs
 * via the API headless path (`claude --print`) or the interactive TUI driver
 * (`maestro-p`, which drives the real claude TUI to spend Max-plan quota).
 *
 * Only called when the per-agent Batch Mode toggle is on. With the toggle
 * gating the entire mechanism, the previous global pin / per-tab manual pin
 * inputs are gone - selection is purely automatic, falling back to API when
 * the latest usage snapshot shows either the 5-hour or 7-day window at or
 * above `LIMIT_THRESHOLD_PERCENT`, and sticky-holding the fallback until both
 * windows have rolled over.
 *
 * No side effects. No I/O. Inputs are not mutated.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LIMIT_THRESHOLD_PERCENT = void 0;
exports.selectMode = selectMode;
exports.LIMIT_THRESHOLD_PERCENT = 99;
function selectMode(input) {
    const snap = input.usageSnapshot;
    if (!snap) {
        return { mode: 'interactive', reason: 'auto' };
    }
    const sessionWindow = snap.session ? windowState(snap.session.resetsAt, input.now) : 'unknown';
    const weekWindow = windowState(snap.weekAllModels.resetsAt, input.now);
    // An unknown reset time does NOT veto the fallback: the reset time is here
    // to age out a cached percentage, and the snapshot's own TTL already bounds
    // that, so refusing to act on a freshly-sampled 100% because the panel
    // printed no reset row would be the wrong way to be cautious.
    const sessionWindowOpen = sessionWindow !== 'closed';
    const weekWindowOpen = weekWindow !== 'closed';
    const sessionOverThreshold = snap.session !== undefined && snap.session.percent >= exports.LIMIT_THRESHOLD_PERCENT;
    const weekOverThreshold = snap.weekAllModels.percent >= exports.LIMIT_THRESHOLD_PERCENT;
    const limitTriggered = (sessionOverThreshold && sessionWindowOpen) || (weekOverThreshold && weekWindowOpen);
    if (limitTriggered) {
        return { mode: 'api', reason: 'limit' };
    }
    // Sticky-limit: a previous turn already fell back. Hold the API choice as
    // long as either reset window remains open. We don't persist which limit
    // fired, so the disjunction is the safest interpretation. Unlike the
    // trigger above this demands a KNOWN open window - an unknown reset time
    // carries no expiry, so treating it as open would latch API mode until the
    // snapshot's 24h TTL ran out.
    if (input.perTabReason === 'limit' && (sessionWindow === 'open' || weekWindow === 'open')) {
        return { mode: 'api', reason: 'limit' };
    }
    return { mode: 'interactive', reason: 'auto' };
}
/**
 * Classify a quota window from its scraped reset time. `unknown` covers both a
 * missing reset (claude paints no "Resets ..." row for an idle window) and an
 * unparseable one; callers decide which way to lean, since the two checks in
 * `selectMode` want opposite answers.
 */
function windowState(resetsAt, now) {
    if (!resetsAt)
        return 'unknown';
    const at = new Date(resetsAt);
    if (Number.isNaN(at.getTime()))
        return 'unknown';
    return now < at ? 'open' : 'closed';
}
