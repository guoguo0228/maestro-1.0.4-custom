"use strict";
/**
 * Main-process mirror of per-agent Auto Run state.
 *
 * Auto Run is renderer-owned state. Until now the only thing the main process
 * learned about it was `web:broadcastAutoRunState`, which forwards to the web
 * server and returns early when there is no web server - so with Live Mode off,
 * nothing in the main process could tell "the process exited and the agent is
 * done" from "the process exited and Auto Run is about to spawn task 4".
 *
 * This tracker is fed unconditionally from that same IPC handler, before the
 * web-server null check, and is the first-party signal main-process consumers
 * (dispatch callbacks today, Cue's agent.completed later) use for Auto Run
 * finality.
 *
 * Note on the running -> not-running edge: the renderer clears the state to
 * `null` when a batch ends (useBatchRunner's `broadcastAutoRunState(sessionId,
 * null)`), so `null` must be treated as "not running" and still produce the
 * edge. The web broadcaster's own transition detection only looks at the
 * non-null branch, which is why `autorun_complete` was unreliable there.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AutoRunStateTracker = void 0;
exports.getAutoRunStateTracker = getAutoRunStateTracker;
exports.resetAutoRunStateTracker = resetAutoRunStateTracker;
const sentry_1 = require("../utils/sentry");
class AutoRunStateTracker {
    constructor() {
        this.states = new Map();
        /** agentId -> when the current running batch began. */
        this.runningSince = new Map();
        /** Claims that have not yet been promoted by a renderer state broadcast. */
        this.provisionalStarts = new Set();
        this.listeners = new Set();
    }
    /**
     * Record the latest Auto Run state for an agent. `null` means "no Auto Run"
     * (batch finished or was cleared) and produces the finality edge when the
     * agent was previously running.
     */
    update(agentId, state) {
        const previous = this.states.get(agentId);
        const wasRunning = previous?.isRunning === true;
        const wasProvisional = this.provisionalStarts.delete(agentId);
        if (!state) {
            this.states.delete(agentId);
            this.runningSince.delete(agentId);
            if (wasRunning && !wasProvisional)
                this.emitFinal(agentId, previous);
            return;
        }
        this.states.set(agentId, state);
        if (state.isRunning) {
            if (!wasRunning)
                this.runningSince.set(agentId, Date.now());
        }
        else {
            this.runningSince.delete(agentId);
        }
        if (wasRunning && !state.isRunning && !wasProvisional)
            this.emitFinal(agentId, state);
    }
    /** True while a batch is running for this agent. */
    isRunning(agentId) {
        return this.states.get(agentId)?.isRunning === true;
    }
    /**
     * Atomically reserve an agent for a new Auto Run.
     *
     * Every renderer shares this main-process tracker, so unlike a renderer-local
     * store check this serializes near-simultaneous starts from desktop and browser
     * clients. The first real state broadcast replaces the provisional state.
     */
    tryClaimStart(agentId) {
        if (this.isRunning(agentId))
            return false;
        this.states.set(agentId, { isRunning: true });
        this.runningSince.set(agentId, Date.now());
        this.provisionalStarts.add(agentId);
        return true;
    }
    /**
     * Release a claim when preparation fails before the renderer publishes its
     * first real running state. Once promoted, a stale rollback cannot clear the
     * active batch.
     */
    releaseStartClaim(agentId) {
        if (!this.provisionalStarts.delete(agentId))
            return false;
        this.states.delete(agentId);
        this.runningSince.delete(agentId);
        return true;
    }
    /**
     * When the current batch started, or `undefined` when none is running.
     * Consumers that correlate against a specific turn (dispatch callbacks) need
     * this to tell "the batch my dispatch just started" from "a batch that was
     * already running in some other tab of the same agent".
     */
    getRunningSince(agentId) {
        return this.runningSince.get(agentId);
    }
    getState(agentId) {
        return this.states.get(agentId);
    }
    /** Subscribe to the running -> not-running edge. Returns an unsubscribe fn. */
    onFinal(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    /** Forget an agent entirely (agent deleted). Does not emit an edge. */
    clear(agentId) {
        this.states.delete(agentId);
        this.runningSince.delete(agentId);
        this.provisionalStarts.delete(agentId);
    }
    emitFinal(agentId, state) {
        const payload = {
            ...(state?.completedTasksAcrossAllDocs !== undefined
                ? { tasksCompleted: state.completedTasksAcrossAllDocs }
                : state?.completedTasks !== undefined
                    ? { tasksCompleted: state.completedTasks }
                    : {}),
            ...(state?.totalTasksAcrossAllDocs !== undefined
                ? { tasksTotal: state.totalTasksAcrossAllDocs }
                : state?.totalTasks !== undefined
                    ? { tasksTotal: state.totalTasks }
                    : {}),
        };
        for (const listener of this.listeners) {
            try {
                listener(agentId, payload);
            }
            catch (error) {
                // One bad listener must not break Auto Run state tracking for the
                // others, but the failure is a real bug - report it rather than
                // discarding it.
                void (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
                    extra: { area: 'autorun-state-tracker', hook: 'onFinal', agentId },
                });
            }
        }
    }
}
exports.AutoRunStateTracker = AutoRunStateTracker;
let sharedTracker = null;
/** Process-wide tracker. Created lazily so tests can use their own instance. */
function getAutoRunStateTracker() {
    if (!sharedTracker)
        sharedTracker = new AutoRunStateTracker();
    return sharedTracker;
}
/** Test-only reset. */
function resetAutoRunStateTracker() {
    sharedTracker = null;
}
