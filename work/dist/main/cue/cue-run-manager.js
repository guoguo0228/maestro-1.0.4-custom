"use strict";
/**
 * Cue Run Manager - concurrency control, queue management, and run execution.
 *
 * Manages the lifecycle of Cue run executions:
 * - Concurrency gating (max_concurrent per session)
 * - Event queuing when at concurrency limit
 * - Queue draining when slots free
 * - Active run tracking and stop controls
 * - Output prompt execution (two-phase runs)
 * - Completion event emission for chain propagation
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueRunManager = createCueRunManager;
const crypto = __importStar(require("crypto"));
const cue_db_1 = require("./cue-db");
const cue_fan_in_tracker_1 = require("./cue-fan-in-tracker");
const cue_text_utils_1 = require("./cue-text-utils");
const sentry_1 = require("../utils/sentry");
const templateVariables_1 = require("../../shared/templateVariables");
const cue_template_context_builder_1 = require("./cue-template-context-builder");
const cue_cli_executor_1 = require("./cue-cli-executor");
/** Cap on persisted error_message length - enough to carry an agent error
 *  envelope / stderr tail without bloating the journal DB. */
const MAX_CUE_ERROR_MESSAGE_CHARS = 2000;
/**
 * Map a run result to everything stamped on its `cue_events` row at completion.
 *
 * `errorMessage` is the trimmed/capped stderr, set only for non-completed runs
 * (a success has nothing to explain); `exitCode` is always carried so the
 * activity log can distinguish failure modes - e.g. a maestro-p idle timeout
 * (3) from a first_byte_timeout (5) from a plain non-zero agent exit.
 *
 * `outputExcerpt` / `fullOutput` come from the same derivation the JSONL
 * history writer uses, so the row and the history entry never disagree about
 * what a run said. Both are null for a run that printed nothing - that is the
 * signal the Activity Log and History filter on.
 */
function completionInfoFromResult(result) {
    const trimmed = result.stderr?.trim() ?? '';
    const errorMessage = result.status !== 'completed' && trimmed
        ? (0, cue_text_utils_1.sliceHeadByChars)(trimmed, MAX_CUE_ERROR_MESSAGE_CHARS)
        : null;
    const { excerpt, fullOutput } = (0, cue_text_utils_1.buildCuePersistedOutput)(result);
    return { errorMessage, exitCode: result.exitCode ?? null, outputExcerpt: excerpt, fullOutput };
}
function createCueRunManager(deps) {
    const activeRuns = new Map();
    const activeRunCount = new Map();
    const eventQueue = new Map();
    // Self-overlap guard. Holds the rootKey of every root trigger (chainDepth 0)
    // that is currently running. A root subscription must never run concurrently
    // with itself: before max_concurrent could exceed 1 the per-session slot
    // counter happened to serialize runs, which masked this. Once concurrency >
    // 1 the same trigger firing twice would overlap and double its side effects
    // (e.g. a posting pipeline replying twice). This set makes the
    // no-self-overlap rule explicit and independent of the slot count, while
    // still letting DIFFERENT subscriptions run in parallel up to max_concurrent.
    const activeRootKeys = new Set();
    /** Stable identity for a root trigger; null for chained (depth > 0) runs,
     *  which are part of an already-serialized chain and never self-guarded. */
    function rootKeyFor(sessionId, subscriptionName, chainDepth) {
        if ((chainDepth ?? 0) !== 0)
            return null;
        return `${sessionId}\u0000${subscriptionName}`;
    }
    function getSessionName(sessionId) {
        return deps.getSessions().find((s) => s.id === sessionId)?.name ?? sessionId;
    }
    /**
     * Attempt a phase transition on an active run.
     * Returns the previous phase on success, or null if invalid
     * (run not found, already finished, or already in target phase).
     */
    function transitionRun(runId, toPhase) {
        const run = activeRuns.get(runId);
        if (!run || run.phase === 'finished' || run.phase === toPhase)
            return null;
        const from = run.phase;
        run.phase = toPhase;
        return from;
    }
    function drainQueue(sessionId) {
        const queue = eventQueue.get(sessionId);
        if (!queue || queue.length === 0)
            return;
        const settings = deps.getSessionSettings(sessionId);
        const maxConcurrent = settings?.max_concurrent ?? 1;
        const timeoutMs = (settings?.timeout_minutes ?? 30) * 60 * 1000;
        const sessionName = getSessionName(sessionId);
        // Index scan (not a head-only shift): the same-root guard below may skip
        // over a blocked entry to dispatch a later one, so we walk the queue and
        // splice out whatever we consume rather than always taking queue[0].
        let i = 0;
        while (i < queue.length) {
            const currentCount = activeRunCount.get(sessionId) ?? 0;
            if (currentCount >= maxConcurrent)
                break;
            const entry = queue[i];
            const ageMs = Date.now() - entry.queuedAt;
            // Check for stale events
            if (ageMs > timeoutMs) {
                queue.splice(i, 1);
                const ageMinutes = Math.round(ageMs / 60000);
                // Remove the persisted copy - this runtime drain path is the
                // second half of the stale-drop handling (restore has its own).
                if (entry.persistId)
                    deps.queuePersistence?.remove(entry.persistId);
                // Record the dropped event to the activity log so users can see
                // *why* their queued run never fired - previously these events
                // disappeared with only a log line, making it look like a bug.
                const droppedRunId = crypto.randomUUID();
                // We record the event directly in its final `timeout` state, so
                // there's no separate running→timeout flip needed - the row is
                // born finalized (unlike normal runs, which start as `running`).
                const droppedLineage = buildLineageColumns({
                    runId: droppedRunId,
                    chainRootId: entry.chainRootId,
                    parentEventId: entry.parentEventId,
                    pipelineName: entry.pipelineName,
                });
                (0, cue_db_1.safeRecordCueEvent)({
                    id: droppedRunId,
                    type: entry.event.type,
                    triggerName: entry.event.triggerName,
                    sessionId,
                    subscriptionName: entry.subscriptionName,
                    status: 'timeout',
                    payload: JSON.stringify({
                        ...entry.event.payload,
                        droppedFromQueue: true,
                        queuedForMs: ageMs,
                    }),
                    ...droppedLineage,
                });
                // Emit as `queueDropped` (stale reason) rather than `runFinished`
                // with status: 'timeout'. Previously this path incremented
                // `runsTimedOut` via the metric interceptor, confounding real
                // runtime timeouts with queue-drain staleness. The DB row
                // still records status: 'timeout' so the user-facing activity
                // log shows the same symbol as before - only the internal
                // metric accounting differs.
                deps.onLog('cue', `[CUE] Dropping stale queued event for "${sessionName}" (queued ${ageMinutes}m ago) - recorded as timeout in activity log`, {
                    type: 'queueDropped',
                    sessionId,
                    count: 1,
                    reason: 'stale',
                });
                continue;
            }
            // Same-root overlap guard: if another run of this exact root
            // subscription is still active, leave the entry queued and try the
            // next one. A different subscription can still claim the free slot;
            // this entry drains when its in-flight sibling finishes.
            const entryRootKey = rootKeyFor(sessionId, entry.subscriptionName, entry.chainDepth);
            if (entryRootKey && activeRootKeys.has(entryRootKey)) {
                i++;
                continue;
            }
            // Dispatch the queued event. Remove from the queue and its persisted
            // row first - the dispatch promise may outlive another drain/reset
            // cycle and we must not leave a ghost row referencing an in-flight run.
            queue.splice(i, 1);
            if (entry.persistId)
                deps.queuePersistence?.remove(entry.persistId);
            activeRunCount.set(sessionId, currentCount + 1);
            doExecuteCueRun(sessionId, entry.prompt, entry.event, entry.subscriptionName, entry.pipelineName, entry.outputPrompt, entry.chainDepth, entry.cliOutput, entry.action, entry.command, entry.chainRootId, entry.parentEventId, entry.notify, entry.turnSettings);
        }
        // Clean up empty queue
        if (queue.length === 0) {
            eventQueue.delete(sessionId);
        }
    }
    /**
     * Phase 01 - assemble the three additive `cue_events` columns. Returns
     * `{ pipelineId, chainRootId, parentEventId }` set to live values when
     * `getUsageStatsEnabled()` is true, or all-null when disabled (so the
     * row's stats lineage stays NULL even when we have the data in memory).
     * Centralized so every safeRecordCueEvent call site honors the same gate
     * without duplicating the conditional.
     */
    function buildLineageColumns(args) {
        if (!deps.getUsageStatsEnabled?.()) {
            return { pipelineId: null, chainRootId: null, parentEventId: null };
        }
        // Root events use their own runId as the chain root; descendants
        // inherit via the explicit chainRootId arg.
        const effectiveChainRootId = args.chainRootId ?? args.runId;
        return {
            pipelineId: args.pipelineName ?? null,
            chainRootId: effectiveChainRootId,
            parentEventId: args.parentEventId ?? null,
        };
    }
    async function doExecuteCueRun(sessionId, prompt, event, subscriptionName, pipelineName, outputPrompt, chainDepth, cliOutput, action, command, incomingChainRootId, parentEventId, notify, turnSettings) {
        const sessionName = getSessionName(sessionId);
        const settings = deps.getSessionSettings(sessionId);
        const runId = crypto.randomUUID();
        const abortController = new AbortController();
        // Snapshot the chain root identity at run-start: descendants inherit it
        // from the dispatching parent; roots become their own root id. Held on
        // ActiveRun so the completion notification can propagate it to the
        // next run in the chain.
        const effectiveChainRootId = incomingChainRootId ?? runId;
        const result = {
            runId,
            sessionId,
            sessionName,
            subscriptionName,
            pipelineName,
            event,
            status: 'running',
            stdout: '',
            stderr: '',
            exitCode: null,
            durationMs: 0,
            startedAt: new Date().toISOString(),
            endedAt: '',
        };
        // Claim the self-overlap guard for root triggers, synchronously before
        // the first await, so any concurrent admit/drain sees this run as active
        // and serializes a same-root sibling instead of overlapping it. Released
        // on completion (finally) and on stopRun.
        const myRootKey = rootKeyFor(sessionId, subscriptionName, chainDepth);
        if (myRootKey)
            activeRootKeys.add(myRootKey);
        activeRuns.set(runId, {
            result,
            abortController,
            phase: 'running',
            chainRootId: effectiveChainRootId,
            rootKey: myRootKey ?? undefined,
        });
        deps.onPreventSleep?.(`cue:run:${runId}`);
        const timeoutMs = (settings?.timeout_minutes ?? 30) * 60 * 1000;
        const parentLineage = buildLineageColumns({
            runId,
            chainRootId: incomingChainRootId,
            parentEventId,
            pipelineName,
        });
        (0, cue_db_1.safeRecordCueEvent)({
            id: runId,
            type: event.type,
            triggerName: event.triggerName,
            sessionId,
            subscriptionName,
            status: 'running',
            payload: JSON.stringify(event.payload),
            ...parentLineage,
        });
        deps.onLog('cue', `[CUE] Run started: ${subscriptionName}`, {
            type: 'runStarted',
            runId,
            sessionId,
            subscriptionName,
        });
        deps.onRunStarted?.({ runId, sessionId, subscriptionName });
        try {
            const runResult = await deps.onCueRun({
                runId,
                sessionId,
                prompt,
                subscriptionName,
                event,
                timeoutMs,
                action,
                command,
                notify,
                turnSettings,
            });
            if (!activeRuns.has(runId)) {
                // Engine was stopped (or run was cleared) while onCueRun was in
                // flight. The finally block's cleanup is gated on activeRuns
                // having this run, so without an explicit DB write the row
                // would stay `running` forever in the activity log.
                (0, cue_db_1.safeUpdateCueEventStatus)(runId, runResult.status, runResult.providerSessionId, completionInfoFromResult(runResult));
                // Emit with the structured runFinished payload so live
                // listeners (activity log, queue indicators) observe the
                // transition identically to a normal completion - this is
                // what renderer subscribers key off of.
                deps.onLog('cue', `[CUE] Run "${subscriptionName}" completed after engine stop - status recorded (${runResult.status}), result discarded`, {
                    type: 'runFinished',
                    runId,
                    sessionId,
                    subscriptionName,
                    status: runResult.status,
                });
                return;
            }
            result.status = runResult.status;
            result.stdout = runResult.stdout;
            result.stderr = runResult.stderr;
            result.exitCode = runResult.exitCode;
            // Carry the main task's provider session id for token attribution.
            // The output-prompt phase (below) overwrites stdout but NOT this -
            // it records its own session id on its own event row (outputRunId).
            result.providerSessionId = runResult.providerSessionId;
            // Execute output prompt if the main task succeeded and an output prompt is configured.
            // Skipped for `action: command` runs - output_prompt is an AI follow-up, not a
            // shell/cli concept.
            if (outputPrompt && result.status === 'completed' && action !== 'command') {
                deps.onLog('cue', `[CUE] "${subscriptionName}" executing output prompt for downstream handoff`);
                // Compute the sliced output ONCE - used for both the recorded
                // payload's sourceOutput and the context prompt below. The prior
                // code called sliceHeadByChars twice with identical arguments.
                const slicedOutput = (0, cue_text_utils_1.sliceHeadByChars)(result.stdout, cue_fan_in_tracker_1.SOURCE_OUTPUT_MAX_CHARS);
                const outputRunId = crypto.randomUUID();
                const outputEvent = {
                    ...event,
                    id: crypto.randomUUID(),
                    payload: {
                        ...event.payload,
                        sourceOutput: slicedOutput,
                        outputPromptPhase: true,
                    },
                };
                // Output-prompt phase is logically a child of the parent run:
                // inherit the same chain root, point parent at the parent run.
                // This keeps stats queries that walk by chain_root_id from
                // orphaning the second leg of a two-phase run.
                const outputLineage = buildLineageColumns({
                    runId: outputRunId,
                    chainRootId: effectiveChainRootId,
                    parentEventId: runId,
                    pipelineName,
                });
                (0, cue_db_1.safeRecordCueEvent)({
                    id: outputRunId,
                    type: event.type,
                    triggerName: event.triggerName,
                    sessionId,
                    subscriptionName: `${subscriptionName}:output`,
                    status: 'running',
                    payload: JSON.stringify(outputEvent.payload),
                    ...outputLineage,
                });
                // Track the output prompt's process ID so stopRun can kill it
                const run = activeRuns.get(runId);
                if (run)
                    run.processRunId = outputRunId;
                const contextPrompt = `${outputPrompt}\n\n---\n\nContext from completed task:\n${slicedOutput}`;
                // Wrap the output-prompt phase in try/finally so the DB row is
                // ALWAYS finalized - even if both the run and the status-update
                // call fail. Without this, a double-failure leaves the row
                // stuck at `running` and the activity log shows a phantom run.
                let outputResult;
                let outputStatus = 'failed';
                try {
                    outputResult = await deps.onCueRun({
                        runId: outputRunId,
                        sessionId,
                        prompt: contextPrompt,
                        subscriptionName: `${subscriptionName}:output`,
                        event: outputEvent,
                        timeoutMs,
                        // Same agent, same subscription: the follow-up runs on the
                        // model the subscription chose for the main task.
                        turnSettings,
                    });
                    outputStatus = outputResult.status;
                }
                finally {
                    // Use the raw (throwing) updateCueEventStatus with our own
                    // try/catch so the Sentry `operation` tag is specific to
                    // this call site - distinguishing "output-phase finalize
                    // failed" from generic "status update failed" when
                    // triaging reports. The `safe*` wrappers tag everything
                    // as `safeUpdateCueEventStatus`, which is too coarse to
                    // tell this failure mode apart from a normal run update.
                    try {
                        (0, cue_db_1.updateCueEventStatus)(outputRunId, outputStatus, outputResult?.providerSessionId, outputResult ? completionInfoFromResult(outputResult) : undefined);
                    }
                    catch (finalizeErr) {
                        (0, sentry_1.captureException)(finalizeErr, {
                            operation: 'cue:finalizeOutputRunStatus',
                            outputRunId,
                            outputStatus,
                        });
                    }
                }
                if (!activeRuns.has(runId)) {
                    // Engine reset between the main task finishing and the output
                    // prompt completing. The output-phase DB row was finalized in
                    // the inner finally above, but the PARENT runId is still
                    // `running` because the outer finally at the bottom of this
                    // function is gated on `activeRuns.has(runId)` - which is now
                    // false. Finalize it here so the activity log doesn't show a
                    // phantom never-ending run. Mirrors the earlier handling at
                    // line ~245 for the pre-output-prompt case.
                    (0, cue_db_1.safeUpdateCueEventStatus)(runId, result.status, result.providerSessionId, completionInfoFromResult(result));
                    deps.onLog('cue', `[CUE] Run "${subscriptionName}" output phase completed after engine stop - parent status recorded (${result.status}), result discarded`, {
                        type: 'runFinished',
                        runId,
                        sessionId,
                        subscriptionName,
                        status: result.status,
                    });
                    return;
                }
                if (outputResult && outputResult.status === 'completed') {
                    result.stdout = outputResult.stdout;
                }
                else {
                    deps.onLog('cue', `[CUE] "${subscriptionName}" output prompt failed (${outputStatus}), using main task output`);
                }
            }
            // Phase 3: legacy cli_output delivery - shell out to maestro-cli send --live.
            // New code should use a downstream `action: command` subscription with
            // `command.mode: 'cli'` instead; this path remains for YAML files that
            // haven't been re-saved through the editor yet. Skipped for command actions
            // (the action itself is the work, not a side effect).
            if (cliOutput && result.status === 'completed' && action !== 'command') {
                deps.onLog('cue', `[CUE] "${subscriptionName}" Phase 3: delivering CLI output to target="${cliOutput.target}" (stdout length=${result.stdout.length})`);
                try {
                    const cueContext = (0, cue_template_context_builder_1.buildCueTemplateContext)(event, { name: subscriptionName, event: event.type, enabled: true, prompt: '' }, runId);
                    const templateContext = {
                        session: {
                            id: sessionId,
                            name: sessionName,
                            toolType: '',
                            cwd: '',
                        },
                        cue: cueContext,
                    };
                    const resolvedTarget = (0, templateVariables_1.substituteTemplateVariables)(cliOutput.target, templateContext).trim();
                    if (!resolvedTarget) {
                        deps.onLog('warn', `[CUE] "${subscriptionName}" CLI output target resolved to empty string (raw="${cliOutput.target}") - skipping delivery`);
                    }
                    else {
                        const sendResult = await (0, cue_cli_executor_1.runMaestroCliSend)(resolvedTarget, result.stdout);
                        if (!sendResult.ok) {
                            throw new Error(`CLI exited with code ${sendResult.exitCode}: ${sendResult.stderr}`);
                        }
                        deps.onLog('cue', `[CUE] "${subscriptionName}" CLI output delivered to ${resolvedTarget}`);
                    }
                }
                catch (cliError) {
                    (0, sentry_1.captureException)(cliError, {
                        operation: 'cue:cliOutputDelivery',
                        subscriptionName,
                        target: cliOutput.target,
                    });
                    deps.onLog('warn', `[CUE] "${subscriptionName}" CLI output delivery failed: ${cliError instanceof Error ? cliError.message : String(cliError)}`);
                }
            }
            else if (cliOutput && result.status !== 'completed') {
                deps.onLog('cue', `[CUE] "${subscriptionName}" Phase 3 skipped: run status="${result.status}" (not completed)`);
            }
        }
        catch (error) {
            if (!activeRuns.has(runId)) {
                return;
            }
            result.status = 'failed';
            result.stderr = error instanceof Error ? error.message : String(error);
        }
        finally {
            // Only clean up if the run is still tracked. If it was already removed
            // (by stopRun or reset), that caller handled its own cleanup.
            if (activeRuns.has(runId)) {
                // Natural completion - set final timing and perform all cleanup
                result.endedAt = new Date().toISOString();
                result.durationMs = Date.now() - new Date(result.startedAt).getTime();
                transitionRun(runId, 'finished');
                activeRuns.delete(runId);
                deps.onAllowSleep?.(`cue:run:${runId}`);
                const count = activeRunCount.get(sessionId) ?? 0;
                activeRunCount.set(sessionId, Math.max(0, count - 1));
                // Release the self-overlap guard BEFORE draining so a same-root
                // sibling that was held back can now be admitted by drainQueue.
                if (myRootKey)
                    activeRootKeys.delete(myRootKey);
                drainQueue(sessionId);
                try {
                    (0, cue_db_1.updateCueEventStatus)(runId, result.status, result.providerSessionId, completionInfoFromResult(result));
                }
                catch (err) {
                    deps.onLog('warn', `[CUE] Failed to update DB status for run ${runId}`);
                    (0, sentry_1.captureException)(err, {
                        operation: 'cue:updateEventStatus',
                        runId,
                        status: result.status,
                    });
                }
                deps.onLog('cue', `[CUE] Run finished: ${subscriptionName} (${result.status})`, {
                    type: 'runFinished',
                    runId,
                    sessionId,
                    subscriptionName,
                    status: result.status,
                });
                // Notify engine of completion (for activity log + chain propagation).
                // Forward this run's chainRootId so the engine can stamp it onto
                // the AgentCompletionData passed to the completion service -
                // the next run dispatched off this completion inherits the
                // same root identity (or this run's runId, if it was itself
                // a root).
                deps.onRunCompleted(sessionId, result, subscriptionName, chainDepth, effectiveChainRootId);
            }
        }
    }
    return {
        execute(sessionId, prompt, event, subscriptionName, outputPrompt, chainDepth, cliOutput, action, command, queuedAtOverride, pipelineName, chainRootId, parentEventId, notify, turnSettings) {
            const settings = deps.getSessionSettings(sessionId);
            const maxConcurrent = settings?.max_concurrent ?? 1;
            const queueSize = settings?.queue_size ?? 0;
            const currentCount = activeRunCount.get(sessionId) ?? 0;
            // Self-overlap guard: a root trigger whose own subscription is already
            // running must queue and wait even when a concurrency slot is free.
            // This is the fix for "pipelines double-fire at max_concurrent > 1" -
            // the same trigger no longer overlaps itself and duplicates its
            // side effects. Different subscriptions are unaffected and still
            // parallelize up to max_concurrent.
            const incomingRootKey = rootKeyFor(sessionId, subscriptionName, chainDepth);
            const sameRootActive = incomingRootKey ? activeRootKeys.has(incomingRootKey) : false;
            if (currentCount >= maxConcurrent || sameRootActive) {
                // At concurrency limit (or blocked by an in-flight same-root run) -
                // queue the event.
                const sessionName = getSessionName(sessionId);
                // Note in the log when the queueing is purely due to the
                // self-overlap guard (a slot was free) so the wait isn't
                // mistaken for a concurrency-limit backlog.
                if (sameRootActive && currentCount < maxConcurrent) {
                    deps.onLog('cue', `[CUE] "${subscriptionName}" already running - serializing re-trigger (slot free, same-subscription overlap blocked)`);
                }
                // Guard: queue_size <= 0 means "no buffering allowed". Without
                // this, the overflow branch below dereferences queue[0] on an
                // empty queue and crashes. Treat the incoming event itself as
                // dropped (not the non-existent oldest) and return early.
                if (queueSize <= 0) {
                    deps.onQueueOverflow?.({
                        sessionId,
                        sessionName,
                        subscriptionName,
                        queuedAt: queuedAtOverride ?? Date.now(),
                    });
                    deps.onLog('cue', `[CUE] Queue disabled for "${sessionName}" (queue_size=${queueSize}), dropping incoming event`);
                    return;
                }
                if (!eventQueue.has(sessionId)) {
                    eventQueue.set(sessionId, []);
                }
                const queue = eventQueue.get(sessionId);
                if (queue.length >= queueSize) {
                    // Drop the oldest entry. Surface this to the user via the
                    // onQueueOverflow callback (12B) - without it the drop is
                    // invisible except to someone scraping logs.
                    const dropped = queue[0];
                    deps.onQueueOverflow?.({
                        sessionId,
                        sessionName,
                        subscriptionName: dropped.subscriptionName,
                        queuedAt: dropped.queuedAt,
                    });
                    // Remove the persisted row before shifting from memory so
                    // persistence and in-memory stay in lockstep.
                    if (dropped.persistId)
                        deps.queuePersistence?.remove(dropped.persistId);
                    queue.shift();
                    deps.onLog('cue', `[CUE] Queue full for "${sessionName}", dropping oldest event`);
                }
                const persistId = deps.queuePersistence ? crypto.randomUUID() : undefined;
                // Preserve the original queuedAt when the engine restores a
                // persisted row so the staleness check in drainQueue still
                // behaves correctly relative to the user's actual wait time.
                const queuedAt = queuedAtOverride ?? Date.now();
                const queuedEntry = {
                    event,
                    subscription: { name: subscriptionName, event: event.type, enabled: true, prompt },
                    prompt,
                    outputPrompt,
                    subscriptionName,
                    pipelineName,
                    queuedAt,
                    chainDepth,
                    cliOutput,
                    action,
                    command,
                    notify,
                    turnSettings,
                    persistId,
                    chainRootId,
                    parentEventId,
                };
                queue.push(queuedEntry);
                // Persist AFTER the in-memory push so the row appears only for
                // entries that actually made it into the live queue. Safe
                // wrappers mean a persist failure cannot break the live queue.
                if (deps.queuePersistence && persistId) {
                    deps.queuePersistence.persist(sessionId, persistId, {
                        event,
                        subscriptionName,
                        prompt,
                        outputPrompt,
                        cliOutput,
                        action,
                        command,
                        chainDepth,
                        queuedAt,
                        chainRootId,
                        parentEventId,
                        turnSettings,
                    });
                }
                deps.onLog('cue', `[CUE] Event queued for "${sessionName}" (${queue.length}/${queueSize} in queue, ${currentCount}/${maxConcurrent} concurrent)`);
                return;
            }
            // Slot available - dispatch immediately
            activeRunCount.set(sessionId, currentCount + 1);
            doExecuteCueRun(sessionId, prompt, event, subscriptionName, pipelineName, outputPrompt, chainDepth, cliOutput, action, command, chainRootId, parentEventId, notify, turnSettings);
        },
        stopRun(runId) {
            // Phase-validated transition: only running → stopping is valid
            const prevPhase = transitionRun(runId, 'stopping');
            if (prevPhase === null)
                return false;
            const run = activeRuns.get(runId);
            // Signal the process to stop - kill the currently executing child process.
            // During output prompt phase, processRunId differs from the parent runId.
            deps.onStopCueRun?.(runId);
            if (run.processRunId && run.processRunId !== runId) {
                deps.onStopCueRun?.(run.processRunId);
            }
            run.abortController?.abort();
            // Finalize the result for immediate UI feedback
            run.result.status = 'stopped';
            run.result.endedAt = new Date().toISOString();
            run.result.durationMs = Date.now() - new Date(run.result.startedAt).getTime();
            // Remove from activeRuns - the finally block in doExecuteCueRun
            // sees this and skips its own cleanup (single ownership).
            activeRuns.delete(runId);
            deps.onAllowSleep?.(`cue:run:${runId}`);
            // Free the concurrency slot immediately so queued events can proceed
            const count = activeRunCount.get(run.result.sessionId) ?? 0;
            activeRunCount.set(run.result.sessionId, Math.max(0, count - 1));
            // Release the self-overlap guard so a held-back same-root sibling can
            // drain into the slot this stopped run just vacated.
            if (run.rootKey)
                activeRootKeys.delete(run.rootKey);
            drainQueue(run.result.sessionId);
            // Record final status in DB and notify
            try {
                (0, cue_db_1.updateCueEventStatus)(runId, 'stopped');
            }
            catch (err) {
                deps.onLog('warn', `[CUE] Failed to update DB status for stopped run ${runId}`);
                (0, sentry_1.captureException)(err, { operation: 'cue:updateEventStatus', runId, status: 'stopped' });
            }
            deps.onRunStopped(run.result);
            deps.onLog('cue', `[CUE] Run stopped: ${runId}`, {
                type: 'runStopped',
                runId,
                sessionId: run.result.sessionId,
                subscriptionName: run.result.subscriptionName,
            });
            return true;
        },
        stopAll() {
            // Clear the queue FIRST, then stop active runs. stopRun calls
            // drainQueue internally when it releases a concurrency slot; if
            // the queue still has entries at that point, the drain dispatches
            // a fresh run that escapes this stopAll invocation. Clearing the
            // queue up-front makes every nested drain a no-op, so after this
            // function returns there are zero active runs AND zero queued
            // events - the contract callers (engine shutdown / Cue toggle
            // off) actually need.
            eventQueue.clear();
            deps.queuePersistence?.clearAll();
            for (const runId of [...activeRuns.keys()]) {
                this.stopRun(runId);
            }
            // Each stopRun above releases its own key; clear defensively so a
            // torn-down engine never leaves a stale guard that would wrongly
            // block the first run after restart.
            activeRootKeys.clear();
        },
        getActiveRuns() {
            return [...activeRuns.values()].map((r) => r.result);
        },
        getActiveRunCount(sessionId) {
            return [...activeRuns.values()].filter((r) => r.result.sessionId === sessionId).length;
        },
        getActiveRunMap() {
            return activeRuns;
        },
        getQueueStatus() {
            const result = new Map();
            for (const [sessionId, queue] of eventQueue) {
                if (queue.length > 0) {
                    result.set(sessionId, queue.length);
                }
            }
            return result;
        },
        clearQueue(sessionId, preserveStartup = false) {
            if (!preserveStartup) {
                // Mirror the in-memory clear on disk so persisted rows don't
                // outlive the live queue they represent.
                const queue = eventQueue.get(sessionId);
                if (queue) {
                    for (const entry of queue) {
                        if (entry.persistId)
                            deps.queuePersistence?.remove(entry.persistId);
                    }
                }
                eventQueue.delete(sessionId);
                return;
            }
            const queue = eventQueue.get(sessionId);
            if (!queue)
                return;
            const kept = queue.filter((e) => e.event.type === 'app.startup');
            // Remove persisted rows for entries we are dropping (non-startup).
            for (const entry of queue) {
                if (entry.event.type !== 'app.startup' && entry.persistId) {
                    deps.queuePersistence?.remove(entry.persistId);
                }
            }
            if (kept.length === 0) {
                eventQueue.delete(sessionId);
            }
            else {
                eventQueue.set(sessionId, kept);
            }
        },
        reset() {
            for (const runId of activeRuns.keys()) {
                deps.onAllowSleep?.(`cue:run:${runId}`);
            }
            activeRuns.clear();
            activeRunCount.clear();
            activeRootKeys.clear();
            eventQueue.clear();
            // Reset tears down everything - persisted copies too. Any re-enqueue
            // after reset() will generate fresh persist IDs.
            deps.queuePersistence?.clearAll();
        },
    };
}
