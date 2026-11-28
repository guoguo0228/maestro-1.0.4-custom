"use strict";
/**
 * Centralized filter check for Cue subscriptions.
 *
 * Replaces the 6+ duplicated `if (sub.filter && !matchesFilter(...))` blocks
 * that previously lived in cue-subscription-setup.ts (one per trigger setup
 * function) and cue-session-runtime-service.ts (the app.startup loop). Each
 * trigger source now calls `passesFilter` exactly once before its `emit`,
 * which means a future change to filter semantics is one edit instead of six.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.passesFilter = passesFilter;
const cue_filter_1 = require("../cue-filter");
/**
 * Returns `true` if `event` matches the subscription's filter (or there is no
 * filter at all). Returns `false` and logs a `[CUE]` line on a filter miss so
 * the user can see why a trigger didn't fire.
 */
function passesFilter(sub, event, onLog) {
    if (!sub.filter)
        return true;
    if ((0, cue_filter_1.matchesFilter)(event.payload, sub.filter))
        return true;
    onLog('cue', `[CUE] "${sub.name}" filter not matched (${(0, cue_filter_1.describeFilter)(sub.filter)})`);
    return false;
}
