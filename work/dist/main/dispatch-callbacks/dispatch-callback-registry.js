"use strict";
/**
 * In-memory registry of armed dispatch callbacks.
 *
 * Pure and dependency-injected (clock, id generator, timers, Auto Run probe) in
 * the style of cue-completion-service.ts, so the whole lifecycle is testable
 * without Electron, a process manager, or a renderer.
 *
 * Correlation model: an entry is keyed by the composite process session id the
 * exit listener sees for the dispatched tab (`{agentId}-ai-{tabId}`) and only
 * fires for exits that happen AFTER the dispatched process actually started.
 * That start gate is what makes `--queue` safe: a queued prompt can sit behind
 * another turn for minutes, and that predecessor's exit must not fire us.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DispatchCallbackRegistry = exports.SPAWN_LOOKBACK_MS = exports.AUTORUN_GRACE_MS = exports.MAX_CALLBACK_TIMEOUT_MS = exports.DEFAULT_CALLBACK_TIMEOUT_MS = exports.MAX_ARMED_CALLBACKS = void 0;
exports.buildProcessSessionId = buildProcessSessionId;
/** Cap on simultaneously armed callbacks - a cheap runaway guard. */
exports.MAX_ARMED_CALLBACKS = 200;
/** Default give-up window (1 hour), matching the CLI default. */
exports.DEFAULT_CALLBACK_TIMEOUT_MS = 60 * 60 * 1000;
/** Hard cap on --callback-timeout (24 hours). */
exports.MAX_CALLBACK_TIMEOUT_MS = 24 * 60 * 60 * 1000;
/**
 * How long to wait after a dispatched process exits before firing, when no Auto
 * Run is active yet. Covers the race where the dispatched turn's last act is to
 * start an Auto Run: the batch's `isRunning: true` broadcast lands a beat after
 * the turn's process exits, and firing immediately would wake the caller while
 * the real work is only starting.
 */
exports.AUTORUN_GRACE_MS = 3000;
/**
 * How far back a `--new-tab` registration may look for an already-observed
 * spawn. The renderer can spawn the agent before the new-tab ack round-trips
 * back to the web server, so without this the entry would sit `pending` forever
 * and only ever fire on timeout.
 */
exports.SPAWN_LOOKBACK_MS = 60000;
/** Build the composite process session id for an AI tab. */
function buildProcessSessionId(agentId, tabId) {
    return `${agentId}-ai-${tabId}`;
}
let idCounter = 0;
function defaultGenerateId() {
    idCounter += 1;
    return `cb_${Date.now().toString(36)}${idCounter.toString(36).padStart(3, '0')}`;
}
class DispatchCallbackRegistry {
    constructor(deps) {
        this.entries = new Map();
        this.graceTimers = new Map();
        /** processSessionId -> last observed spawn time (see SPAWN_LOOKBACK_MS). */
        this.recentSpawns = new Map();
        /** processSessionId -> last observed exit (see SPAWN_LOOKBACK_MS). */
        this.recentExits = new Map();
        this.deps = deps;
        this.now = deps.now ?? (() => Date.now());
        this.generateId = deps.generateId ?? defaultGenerateId;
        this.graceMs = deps.graceMs ?? exports.AUTORUN_GRACE_MS;
        this.setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
        this.clearTimeoutFn = deps.clearTimeoutFn ?? ((h) => clearTimeout(h));
    }
    /**
     * Arm a callback for a dispatch that has just been delivered.
     * Throws when the armed-entry cap is hit, so the caller reports a real error
     * rather than silently dropping the promise to wake up.
     */
    register(registration) {
        if (this.countActive() >= exports.MAX_ARMED_CALLBACKS) {
            throw new Error(`Too many armed dispatch callbacks (${exports.MAX_ARMED_CALLBACKS}). Cancel some before arming more.`);
        }
        const now = this.now();
        // A non-finite timeout would propagate NaN into `expiresAt`, and `NaN >
        // now` is always false - the entry would never expire, defeating the
        // runaway guard MAX_CALLBACK_TIMEOUT_MS exists for.
        const requestedTimeoutMs = Number.isFinite(registration.timeoutMs)
            ? registration.timeoutMs
            : exports.DEFAULT_CALLBACK_TIMEOUT_MS;
        const timeoutMs = Math.min(Math.max(requestedTimeoutMs, 1000), exports.MAX_CALLBACK_TIMEOUT_MS);
        const entry = {
            ...registration,
            timeoutMs,
            callbackId: this.generateId(),
            processSessionId: buildProcessSessionId(registration.targetAgentId, registration.targetTabId),
            createdAt: now,
            expiresAt: now + timeoutMs,
            state: 'pending',
        };
        // --new-tab only: the renderer may already have spawned the agent before
        // this registration landed. The tab id is brand new, so a recent spawn
        // against it can only be our dispatch.
        let replayExit;
        if (registration.armFromRecentSpawn) {
            const spawnedAt = this.recentSpawns.get(entry.processSessionId);
            if (spawnedAt !== undefined && now - spawnedAt <= exports.SPAWN_LOOKBACK_MS) {
                entry.state = 'armed';
                entry.startedAt = spawnedAt;
                // A short turn can spawn AND exit before the new-tab ack round-trips
                // back here. Adopting only the spawn would leave the entry armed
                // forever, reporting a bogus `timeout` instead of the real result.
                const exit = this.recentExits.get(entry.processSessionId);
                if (exit && exit.at >= spawnedAt)
                    replayExit = exit;
            }
        }
        this.entries.set(entry.callbackId, entry);
        this.deps.logger?.info(`[DispatchCallback] armed ${entry.callbackId} target=${entry.processSessionId} caller=${entry.callerAgentId}`);
        if (replayExit) {
            this.deps.logger?.info(`[DispatchCallback] ${entry.callbackId} replaying exit observed before registration`);
            this.noteExit(entry.processSessionId, replayExit.exitCode);
        }
        return entry;
    }
    /**
     * A process started. Flips the matching pending entry to `armed` so the next
     * exit of that tab is recognised as ours.
     */
    noteSpawn(processSessionId) {
        const now = this.now();
        this.recentSpawns.set(processSessionId, now);
        this.prunePendingSpawns(now);
        for (const entry of this.entries.values()) {
            if (entry.processSessionId !== processSessionId)
                continue;
            if (entry.state !== 'pending')
                continue;
            entry.state = 'armed';
            entry.startedAt = now;
        }
    }
    /** Keep the spawn/exit lookback maps from growing without bound. */
    prunePendingSpawns(now) {
        for (const [key, at] of this.recentSpawns) {
            if (now - at > exports.SPAWN_LOOKBACK_MS)
                this.recentSpawns.delete(key);
        }
        for (const [key, exit] of this.recentExits) {
            if (now - exit.at > exports.SPAWN_LOOKBACK_MS)
                this.recentExits.delete(key);
        }
    }
    /**
     * Whether an Auto Run batch that this dispatch itself could have started is
     * running on the target agent. Auto Run state is agent-scoped (no tab
     * dimension), so a batch already running before our turn started belongs to
     * some other tab and must not park us.
     */
    shouldAwaitAutoRun(entry) {
        const runningSince = this.deps.autoRunRunningSince?.(entry.targetAgentId);
        if (runningSince === undefined)
            return false;
        return runningSince >= (entry.startedAt ?? entry.createdAt);
    }
    /**
     * A process exited. Fires (after the Auto Run grace window) or parks the
     * entry until the Auto Run batch finishes.
     */
    noteExit(processSessionId, exitCode) {
        const observedAt = this.now();
        this.recentExits.set(processSessionId, { at: observedAt, exitCode });
        this.prunePendingSpawns(observedAt);
        for (const entry of [...this.entries.values()]) {
            if (entry.processSessionId !== processSessionId)
                continue;
            if (entry.state !== 'armed')
                continue;
            entry.exitCode = exitCode;
            entry.durationMs = this.now() - (entry.startedAt ?? entry.createdAt);
            if (this.shouldAwaitAutoRun(entry)) {
                entry.state = 'awaiting-autorun';
                this.deps.logger?.info(`[DispatchCallback] ${entry.callbackId} parked - Auto Run still running on ${entry.targetAgentId}`);
                continue;
            }
            entry.state = 'grace';
            const handle = this.setTimeoutFn(() => {
                this.graceTimers.delete(entry.callbackId);
                const current = this.entries.get(entry.callbackId);
                if (!current || current.state !== 'grace')
                    return;
                // An Auto Run started during the grace window: park instead of firing.
                if (this.shouldAwaitAutoRun(current)) {
                    current.state = 'awaiting-autorun';
                    return;
                }
                this.fire(current, current.exitCode === 0 ? 'completed' : 'failed');
            }, this.graceMs);
            this.graceTimers.set(entry.callbackId, handle);
        }
    }
    /**
     * The agent's Auto Run batch reached its running -> not-running edge. Fires
     * every entry parked on that agent, exactly once each.
     */
    noteAutoRunFinal(agentId, progress) {
        for (const entry of [...this.entries.values()]) {
            if (entry.targetAgentId !== agentId)
                continue;
            if (entry.state !== 'awaiting-autorun')
                continue;
            this.fire(entry, entry.exitCode === 0 ? 'completed' : 'failed', progress);
        }
    }
    /** Fire `timeout` callbacks for everything past its deadline. */
    sweepExpired() {
        const now = this.now();
        for (const entry of [...this.entries.values()]) {
            if (this.isTerminal(entry))
                continue;
            if (entry.expiresAt > now)
                continue;
            this.deps.logger?.warn(`[DispatchCallback] ${entry.callbackId} timed out after ${entry.timeoutMs}ms`);
            this.fire(entry, 'timeout');
        }
    }
    /** Cancel a single callback by id. Returns false when unknown/terminal. */
    cancel(callbackId) {
        const entry = this.entries.get(callbackId);
        if (!entry || this.isTerminal(entry))
            return false;
        this.clearGraceTimer(callbackId);
        entry.state = 'cancelled';
        this.entries.delete(callbackId);
        return true;
    }
    /**
     * Cancel everything targeting a tab that just went away, waking each caller
     * with a `cancelled` status. Without this a closed target tab leaves an entry
     * armed until its timeout, so the caller hears about it up to an hour later as
     * a bogus `timeout`.
     *
     * Deliberately louder than plain `cancel()`, which stays silent: that path is
     * used for dispatches the caller already knows failed (it got `success: false`
     * back from the CLI), while a target tab closed mid-flight is invisible to the
     * caller.
     */
    cancelForTab(agentId, tabId) {
        const key = buildProcessSessionId(agentId, tabId);
        let cancelled = 0;
        for (const entry of [...this.entries.values()]) {
            if (entry.processSessionId !== key)
                continue;
            if (this.isTerminal(entry))
                continue;
            this.deps.logger?.info(`[DispatchCallback] ${entry.callbackId} cancelled - target tab ${tabId} closed`);
            this.fire(entry, 'cancelled');
            cancelled += 1;
        }
        return cancelled;
    }
    /** True when a non-terminal callback already targets this exact tab. */
    hasArmedFor(agentId, tabId) {
        const key = buildProcessSessionId(agentId, tabId);
        for (const entry of this.entries.values()) {
            if (entry.processSessionId === key && !this.isTerminal(entry))
                return true;
        }
        return false;
    }
    /** Snapshot of live entries (for `dispatch callbacks list`). */
    list() {
        return [...this.entries.values()].filter((e) => !this.isTerminal(e));
    }
    get(callbackId) {
        return this.entries.get(callbackId);
    }
    /** Drop every timer and entry (app shutdown / tests). */
    dispose() {
        for (const handle of this.graceTimers.values())
            this.clearTimeoutFn(handle);
        this.graceTimers.clear();
        this.entries.clear();
        this.recentSpawns.clear();
        this.recentExits.clear();
    }
    countActive() {
        let count = 0;
        for (const entry of this.entries.values())
            if (!this.isTerminal(entry))
                count += 1;
        return count;
    }
    isTerminal(entry) {
        return entry.state === 'fired' || entry.state === 'cancelled';
    }
    /**
     * Single-transition guard. Everything funnels through here, so a second
     * completion (or a timeout racing a real exit) is a no-op.
     */
    fire(entry, status, progress) {
        if (this.isTerminal(entry))
            return;
        this.clearGraceTimer(entry.callbackId);
        entry.state = 'fired';
        this.entries.delete(entry.callbackId);
        const fire = {
            entry,
            status,
            exitCode: entry.exitCode ?? null,
            durationMs: entry.durationMs ?? this.now() - entry.createdAt,
            ...(progress?.tasksCompleted !== undefined
                ? { tasksCompleted: progress.tasksCompleted }
                : {}),
            ...(progress?.tasksTotal !== undefined ? { tasksTotal: progress.tasksTotal } : {}),
        };
        this.deps.onFire(fire);
    }
    clearGraceTimer(callbackId) {
        const handle = this.graceTimers.get(callbackId);
        if (handle === undefined)
            return;
        this.clearTimeoutFn(handle);
        this.graceTimers.delete(callbackId);
    }
}
exports.DispatchCallbackRegistry = DispatchCallbackRegistry;
