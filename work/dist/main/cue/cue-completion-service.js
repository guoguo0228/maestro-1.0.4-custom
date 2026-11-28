"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueCompletionService = createCueCompletionService;
const cue_filter_1 = require("./cue-filter");
const cue_output_filter_1 = require("./cue-output-filter");
const cue_text_utils_1 = require("./cue-text-utils");
const cue_types_1 = require("./cue-types");
function getMatchingSources(sub) {
    return Array.isArray(sub.source_session)
        ? sub.source_session
        : sub.source_session
            ? [sub.source_session]
            : [];
}
/**
 * Returns the set of upstream subscription names that may fire this chain.
 * When empty (no `source_sub` configured), the chain accepts completions from
 * any run in its source session(s) - legacy behavior.
 *
 * `source_sub` narrows matching so a sub fires only on completions produced
 * by an explicit upstream sub. See the field docs on `CueSubscription` for
 * the full rationale (prevents command-↔-agent self-loops and fan-in
 * cross-fire when an agent shares its session with an upstream command).
 */
function getAllowedSourceSubs(sub) {
    return Array.isArray(sub.source_sub) ? sub.source_sub : sub.source_sub ? [sub.source_sub] : [];
}
/**
 * Returns true iff this chain sub's `source_sub` filter allows a completion
 * produced by the given upstream sub. An unset filter permits everything.
 *
 * When `source_sub` IS set, `triggeredBy` must also be set and present in
 * the allowed list. An undefined `triggeredBy` here in practice means an
 * external (non-Cue) completion of the source session - e.g. the user
 * interacting with the agent directly, or a system process exit reported
 * via exit-listener. Bypassing the filter for those would partially
 * re-introduce the self-loop / cross-fire behaviour `source_sub` exists
 * to prevent. Manual triggers and bootstrap events do NOT reach this
 * function; they dispatch through `dispatchService` directly.
 */
function allowsSourceSub(sub, triggeredBy) {
    const allowed = getAllowedSourceSubs(sub);
    if (allowed.length === 0)
        return true;
    if (!triggeredBy)
        return false;
    return allowed.includes(triggeredBy);
}
function createCueCompletionService(deps) {
    return {
        hasCompletionSubscribers(sessionId) {
            if (!deps.enabled())
                return false;
            const allSessions = deps.getSessions();
            const completingSession = allSessions.find((session) => session.id === sessionId);
            const completingName = completingSession?.name ?? sessionId;
            for (const [ownerSessionId, view] of deps.getSessionConfigs()) {
                for (const sub of view.config.subscriptions) {
                    if (sub.event !== 'agent.completed' || sub.enabled === false)
                        continue;
                    if (sub.agent_id && sub.agent_id !== ownerSessionId)
                        continue;
                    // Skip unowned subs on non-owner sessions so the ownership
                    // gate covers the completion path the same way it covers
                    // trigger-source wiring in the runtime service.
                    if (view.ownershipWarning && !sub.agent_id)
                        continue;
                    const sources = getMatchingSources(sub);
                    if (sources.some((src) => src === sessionId || src === completingName)) {
                        return true;
                    }
                }
            }
            return false;
        },
        notifyAgentCompleted(sessionId, completionData) {
            if (!deps.enabled())
                return;
            const chainDepth = completionData?.chainDepth ?? 0;
            if (chainDepth >= deps.maxChainDepth) {
                deps.onLog('error', `[CUE] Max chain depth (${deps.maxChainDepth}) exceeded - aborting to prevent infinite loop`);
                return;
            }
            const allSessions = deps.getSessions();
            const completingSession = allSessions.find((session) => session.id === sessionId);
            const completingName = completionData?.sessionName ?? completingSession?.name ?? sessionId;
            for (const [ownerSessionId, view] of deps.getSessionConfigs()) {
                const config = view.config;
                for (const sub of config.subscriptions) {
                    if (sub.event !== 'agent.completed' || sub.enabled === false)
                        continue;
                    if (sub.agent_id && sub.agent_id !== ownerSessionId)
                        continue;
                    if (view.ownershipWarning && !sub.agent_id)
                        continue;
                    const sources = getMatchingSources(sub);
                    if (!sources.some((src) => src === sessionId || src === completingName))
                        continue;
                    // Narrow by `source_sub` (upstream subscription name) when configured.
                    // This is the self-loop / cross-fire guard: a chain sub that lists
                    // its upstream sub name only fires on completions produced by that
                    // exact sub, not on any completion in the source session. Without
                    // this, a `Cmd(owner=S) → Agent(S) → Main` chain re-triggers itself
                    // on Agent's own completion and leaks Cmd's completion into Main's
                    // fan-in before Agent has run.
                    if (!allowsSourceSub(sub, completionData?.triggeredBy)) {
                        deps.onLog('cue', `[CUE] "${sub.name}" skipped - triggeredBy "${completionData?.triggeredBy ?? '(none)'}" not in source_sub`);
                        continue;
                    }
                    if (sources.length === 1) {
                        const rawStdout = completionData?.stdout ?? '';
                        const slicedOutput = (0, cue_text_utils_1.sliceTailByChars)(rawStdout, cue_output_filter_1.SOURCE_OUTPUT_MAX_CHARS);
                        const completion = {
                            sessionId,
                            sessionName: completingName,
                            output: slicedOutput,
                            truncated: rawStdout.length > cue_output_filter_1.SOURCE_OUTPUT_MAX_CHARS,
                            chainDepth: completionData?.chainDepth ?? 0,
                        };
                        // Honor include_output_from / forward_output_from on single-
                        // source subscriptions via the shared filter. Previously this
                        // path bypassed both lists, so any UI toggle silently no-op'd
                        // for 1-source chains; the fan-in path already filtered.
                        const { outputCompletions, perSourceOutputs, forwardedOutputs } = (0, cue_output_filter_1.buildFilteredOutputs)([completion], sub);
                        // Preserve pass-through of upstream-forwarded data - but filter
                        // by forward_output_from when the list is set so user intent
                        // is respected through the full chain.
                        const mergedForwarded = (0, cue_output_filter_1.mergeUpstreamForwarded)(forwardedOutputs, completionData?.forwardedOutputs, sub);
                        const event = (0, cue_types_1.createCueEvent)('agent.completed', sub.name, {
                            sourceSession: completingName,
                            sourceSessionId: sessionId,
                            status: completionData?.status ?? 'completed',
                            exitCode: completionData?.exitCode ?? null,
                            durationMs: completionData?.durationMs ?? 0,
                            sourceOutput: outputCompletions.map((c) => c.output).join('\n---\n'),
                            outputTruncated: outputCompletions.some((c) => c.truncated),
                            triggeredBy: completionData?.triggeredBy,
                            perSourceOutputs,
                            ...(Object.keys(mergedForwarded).length > 0
                                ? { forwardedOutputs: mergedForwarded }
                                : {}),
                        });
                        if (sub.filter && !(0, cue_filter_1.matchesFilter)(event.payload, sub.filter)) {
                            deps.onLog('cue', `[CUE] "${sub.name}" filter not matched (${(0, cue_filter_1.describeFilter)(sub.filter)})`);
                            continue;
                        }
                        // Phase 01 - propagate chain lineage. The downstream run
                        // inherits the parent's chainRootId (or the parent's
                        // runId, when the parent was itself a root). parentEventId
                        // is always the parent's runId. Both undefined for non-Cue
                        // completions (e.g. exit-listener) - those start a new
                        // root in the next run's `cue_events` row.
                        const childChainRootId = completionData?.chainRootId ?? completionData?.parentRunId;
                        const childParentEventId = completionData?.parentRunId;
                        deps.onLog('cue', `[CUE] "${sub.name}" triggered (agent.completed)`);
                        deps.onDispatch(ownerSessionId, sub, event, completingName, chainDepth, childChainRootId, childParentEventId);
                        continue;
                    }
                    deps.fanInTracker.handleCompletion(ownerSessionId, config.settings, sub, sources, sessionId, completingName, completionData);
                }
            }
        },
    };
}
