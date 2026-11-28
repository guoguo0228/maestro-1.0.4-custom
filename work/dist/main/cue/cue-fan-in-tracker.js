"use strict";
/**
 * Fan-in completion tracker for the Cue Engine.
 *
 * Tracks multi-source agent.completed subscriptions: when a subscription
 * lists multiple source_sessions, this module accumulates completions
 * and fires the downstream subscription when all sources have reported
 * (or on timeout, depending on the timeout_on_fail setting).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SOURCE_OUTPUT_MAX_CHARS = void 0;
exports.createCueFanInTracker = createCueFanInTracker;
const cue_types_1 = require("./cue-types");
const cue_output_filter_1 = require("./cue-output-filter");
Object.defineProperty(exports, "SOURCE_OUTPUT_MAX_CHARS", { enumerable: true, get: function () { return cue_output_filter_1.SOURCE_OUTPUT_MAX_CHARS; } });
const cue_text_utils_1 = require("./cue-text-utils");
function createCueFanInTracker(deps) {
    const fanInTrackers = new Map();
    const fanInTimers = new Map();
    /** Tracks when the first completion arrived for each tracker key (for cleanup staleness checks). */
    const fanInCreatedAt = new Map();
    /**
     * Resolve a user-authored `sources` list (names or IDs, possibly mixed) to a
     * deduped set of canonical session IDs. This is the source of truth for
     * fan-in completion counting - the raw `sources.length` is NOT reliable
     * because (a) the same session may be referenced by both name and ID, and
     * (b) names may fail to resolve, in which case we fall back to treating the
     * raw string as an identity (same as the pre-refactor behavior) so a user's
     * config never silently hangs fan-in.
     */
    function resolveSourcesToIds(sources) {
        const allSessions = deps.getSessions();
        const resolved = new Set();
        for (const src of sources) {
            const session = allSessions.find((s) => s.name === src || s.id === src);
            resolved.add(session?.id ?? src);
        }
        return resolved;
    }
    function handleFanInTimeout(key, ownerSessionId, settings, sub, sources) {
        fanInTimers.delete(key);
        const tracker = fanInTrackers.get(key);
        if (!tracker)
            return;
        const completedNames = [...tracker.values()].map((c) => c.sessionName);
        const completedIds = new Set([...tracker.keys()]);
        // Determine which sources haven't completed yet - using the canonical
        // resolved-ID set so duplicate references (name + id for same session)
        // don't get reported twice as timed out.
        const resolvedSourceIds = resolveSourcesToIds(sources);
        const timedOutSources = [];
        for (const resolvedId of resolvedSourceIds) {
            if (!completedIds.has(resolvedId)) {
                timedOutSources.push(resolvedId);
            }
        }
        // Total counted against the deduped resolved-ID set, not the raw
        // `sources` array. The user's yaml may list the same session by both
        // name and id ('Agent A' + 'agent-a'); the dedupe pass collapses those
        // to a single entry, and the log totals must reflect the deduped count
        // or they'll show misleading "1/2 completed" messages when the fan-in
        // is actually waiting for 0 more sources.
        const totalSources = resolvedSourceIds.size;
        if ((sub.fan_in_timeout_on_fail ?? settings.timeout_on_fail) === 'continue') {
            // Fire with partial data
            const completions = [...tracker.values()];
            fanInTrackers.delete(key);
            fanInCreatedAt.delete(key);
            const { outputCompletions, perSourceOutputs, forwardedOutputs } = (0, cue_output_filter_1.buildFilteredOutputs)(completions, sub);
            const event = (0, cue_types_1.createCueEvent)('agent.completed', sub.name, {
                completedSessions: completions.map((c) => c.sessionId),
                timedOutSessions: timedOutSources,
                sourceSession: completions.map((c) => c.sessionName).join(', '),
                sourceOutput: outputCompletions.map((c) => c.output).join('\n---\n'),
                outputTruncated: outputCompletions.some((c) => c.truncated),
                perSourceOutputs,
                ...(Object.keys(forwardedOutputs).length > 0 ? { forwardedOutputs } : {}),
                partial: true,
            });
            const maxChainDepth = completions.length > 0 ? Math.max(...completions.map((c) => c.chainDepth)) : 0;
            deps.onLog('cue', `[CUE] Fan-in "${sub.name}" timed out (continue mode) - firing with ${completedNames.length}/${totalSources} sources`);
            deps.dispatchSubscription(ownerSessionId, sub, event, completedNames.join(', '), maxChainDepth);
        }
        else {
            // 'break' mode - log failure and clear
            fanInTrackers.delete(key);
            fanInCreatedAt.delete(key);
            deps.onLog('cue', `[CUE] Fan-in "${sub.name}" timed out (break mode) - ${completedNames.length}/${totalSources} completed, waiting for: ${timedOutSources.join(', ')}`);
        }
    }
    return {
        handleCompletion(ownerSessionId, settings, sub, sources, completedSessionId, completedSessionName, completionData) {
            const key = `${ownerSessionId}:${sub.name}`;
            if (!fanInTrackers.has(key)) {
                fanInTrackers.set(key, new Map());
            }
            const tracker = fanInTrackers.get(key);
            const rawOutput = completionData?.stdout ?? '';
            tracker.set(completedSessionId, {
                sessionId: completedSessionId,
                sessionName: completedSessionName,
                output: (0, cue_text_utils_1.sliceTailByChars)(rawOutput, cue_output_filter_1.SOURCE_OUTPUT_MAX_CHARS),
                truncated: rawOutput.length > cue_output_filter_1.SOURCE_OUTPUT_MAX_CHARS,
                chainDepth: completionData?.chainDepth ?? 0,
            });
            // Start timeout timer on first source completion
            if (tracker.size === 1 && !fanInTimers.has(key)) {
                fanInCreatedAt.set(key, Date.now());
                const timeoutMs = (sub.fan_in_timeout_minutes ?? settings.timeout_minutes ?? 30) * 60 * 1000;
                const timer = setTimeout(() => {
                    handleFanInTimeout(key, ownerSessionId, settings, sub, sources);
                }, timeoutMs);
                fanInTimers.set(key, timer);
            }
            // Use the deduped resolved-ID set as the completion target so fan-in
            // does not hang when the same session is referenced by both name and
            // ID in the user's yaml.
            const resolvedSourceIds = resolveSourcesToIds(sources);
            const remainingIds = [];
            for (const resolvedId of resolvedSourceIds) {
                if (!tracker.has(resolvedId))
                    remainingIds.push(resolvedId);
            }
            if (remainingIds.length > 0) {
                deps.onLog('cue', `[CUE] Fan-in "${sub.name}": waiting for ${remainingIds.length} more session(s)`);
                return;
            }
            // All sources completed - clear timer and fire
            const timer = fanInTimers.get(key);
            if (timer) {
                clearTimeout(timer);
                fanInTimers.delete(key);
            }
            fanInTrackers.delete(key);
            // Drop the timestamp alongside the tracker - leaving it behind would
            // leak a key into fanInCreatedAt forever (the success path used to
            // only delete fanInTrackers, while every other path - timeout/break
            // modes, clearForSession, expireTracker, reset - already cleaned up
            // fanInCreatedAt correctly).
            fanInCreatedAt.delete(key);
            const completions = [...tracker.values()];
            const { outputCompletions, perSourceOutputs, forwardedOutputs } = (0, cue_output_filter_1.buildFilteredOutputs)(completions, sub);
            const event = (0, cue_types_1.createCueEvent)('agent.completed', sub.name, {
                completedSessions: completions.map((c) => c.sessionId),
                sourceSession: completions.map((c) => c.sessionName).join(', '),
                sourceOutput: outputCompletions.map((c) => c.output).join('\n---\n'),
                outputTruncated: outputCompletions.some((c) => c.truncated),
                perSourceOutputs,
                ...(Object.keys(forwardedOutputs).length > 0 ? { forwardedOutputs } : {}),
            });
            const maxChainDepth = completions.length > 0 ? Math.max(...completions.map((c) => c.chainDepth)) : 0;
            deps.onLog('cue', `[CUE] "${sub.name}" triggered (agent.completed, fan-in complete)`);
            deps.dispatchSubscription(ownerSessionId, sub, event, completions.map((c) => c.sessionName).join(', '), maxChainDepth);
        },
        clearForSession(sessionId) {
            for (const key of [...fanInTrackers.keys()]) {
                if (key.startsWith(`${sessionId}:`)) {
                    fanInTrackers.delete(key);
                    fanInCreatedAt.delete(key);
                    const timer = fanInTimers.get(key);
                    if (timer) {
                        clearTimeout(timer);
                        fanInTimers.delete(key);
                    }
                }
            }
        },
        reset() {
            for (const timer of fanInTimers.values()) {
                clearTimeout(timer);
            }
            fanInTrackers.clear();
            fanInTimers.clear();
            fanInCreatedAt.clear();
        },
        getActiveTrackerKeys() {
            return [...fanInTrackers.keys()];
        },
        getTrackerCreatedAt(key) {
            return fanInCreatedAt.get(key);
        },
        expireTracker(key) {
            fanInTrackers.delete(key);
            fanInCreatedAt.delete(key);
            const timer = fanInTimers.get(key);
            if (timer) {
                clearTimeout(timer);
                fanInTimers.delete(key);
            }
        },
        // Phase 12D - return entries for trackers stalled > 50% of their timeout.
        // The tracker doesn't know its subscription config, so we accept a
        // `lookupSubscription` callback that the engine wires up against its
        // registry. Entries whose subscription can't be resolved (renamed /
        // deleted mid-wait) are excluded - the cleanup service will evict them.
        checkHealth({ sessions, lookupSubscription, now = Date.now(), }) {
            const out = [];
            for (const [key, tracker] of fanInTrackers) {
                const createdAt = fanInCreatedAt.get(key);
                if (createdAt === undefined)
                    continue;
                const lookup = lookupSubscription(key);
                if (!lookup)
                    continue;
                const { sub, settings, sources } = lookup;
                const timeoutMs = (sub.fan_in_timeout_minutes ?? settings.timeout_minutes ?? 30) * 60 * 1000;
                // Clamp clock-backward cases to 0 so we never report phantom negative stalls.
                const elapsedMs = Math.max(0, now - createdAt);
                const percentElapsed = timeoutMs > 0 ? (elapsedMs / timeoutMs) * 100 : 0;
                if (percentElapsed <= 50)
                    continue;
                // Resolve expected count via dedup - same logic used for completion counting.
                // We inline it here because calling the private helper from outside the
                // closure would require exposing it, which leaks implementation detail.
                const resolvedExpected = new Set();
                for (const s of sources) {
                    const match = sessions.find((sess) => sess.name === s || sess.id === s);
                    resolvedExpected.add(match?.id ?? s);
                }
                const completedIds = new Set(tracker.keys());
                const pendingSourceIds = [];
                for (const id of resolvedExpected) {
                    if (!completedIds.has(id))
                        pendingSourceIds.push(id);
                }
                const [ownerSessionId, ...subNameParts] = key.split(':');
                out.push({
                    key,
                    ownerSessionId,
                    subscriptionName: subNameParts.join(':'),
                    completedCount: tracker.size,
                    expectedCount: resolvedExpected.size,
                    elapsedMs,
                    timeoutMs,
                    percentElapsed,
                    pendingSourceIds,
                    firstCompletionAt: createdAt,
                });
            }
            return out;
        },
    };
}
