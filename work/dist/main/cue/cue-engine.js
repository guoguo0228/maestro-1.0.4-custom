"use strict";
/**
 * Cue Engine Core - thin façade for Maestro Cue event-driven automation.
 *
 * Coordinates a small set of single-responsibility services. The engine itself
 * owns no Cue runtime state - every mutable thing (sessions, dedup keys, run
 * lifecycle, fan-in, etc.) lives behind a service interface.
 *
 * Service map:
 * - CueSessionRegistry      - sole owner of per-session state and dedup keys
 * - CueSessionRuntimeService - session lifecycle (init/refresh/teardown)
 * - CueRunManager           - concurrency, queues, run execution
 * - CueDispatchService      - fan-out routing
 * - CueCompletionService    - agent.completed routing (single + fan-in)
 * - CueFanInTracker         - multi-source agent.completed state machine
 * - CueQueryService         - read-only projections (status, graph, settings)
 * - CueRecoveryService      - DB init, sleep detection, missed-event recovery
 * - CueHeartbeat            - periodic heartbeat write
 * - CueActivityLog          - recent run history
 *
 * Supports agent completion chains:
 * - Fan-out: a subscription fires its prompt against multiple target sessions
 * - Fan-in: a subscription waits for multiple source sessions to complete before firing
 * - Session bridging: completion events from user sessions (non-Cue) trigger Cue subscriptions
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
exports.CueEngine = void 0;
const cue_types_1 = require("./cue-types");
const cue_executor_1 = require("./cue-executor");
const cue_task_scanner_1 = require("./cue-task-scanner");
const cue_activity_log_1 = require("./cue-activity-log");
const cue_heartbeat_1 = require("./cue-heartbeat");
const cue_fan_in_tracker_1 = require("./cue-fan-in-tracker");
const cue_run_manager_1 = require("./cue-run-manager");
const cue_dispatch_service_1 = require("./cue-dispatch-service");
const cue_completion_service_1 = require("./cue-completion-service");
const cue_query_service_1 = require("./cue-query-service");
const cue_session_runtime_service_1 = require("./cue-session-runtime-service");
const cue_session_registry_1 = require("./cue-session-registry");
const cue_recovery_service_1 = require("./cue-recovery-service");
const cue_cleanup_service_1 = require("./cue-cleanup-service");
const cue_metrics_1 = require("./cue-metrics");
const cue_queue_persistence_1 = require("./cue-queue-persistence");
const cue_db_1 = require("./cue-db");
const cue_yaml_loader_1 = require("./cue-yaml-loader");
const cue_config_repository_1 = require("./config/cue-config-repository");
const cue_self_destruct_1 = require("./cue-self-destruct");
const yaml = __importStar(require("js-yaml"));
const cueDebug_1 = require("../../shared/cueDebug");
const sentry_1 = require("../utils/sentry");
const cue_telemetry_1 = require("./cue-telemetry");
const subscription_id_1 = require("../../shared/cue/subscription-id");
const trigger_group_key_1 = require("../../shared/cue/trigger-group-key");
const MAX_CHAIN_DEPTH = 10;
/**
 * Granularity the Conductor level accrues in. Matches Auto Run's 60s progress
 * ticker so both unattended sources credit on the same scale.
 */
const CONDUCTOR_CREDIT_GRANULARITY_MS = 60000;
/**
 * Classify a finished run for telemetry and Conductor credit.
 *
 * `agent.completed` events came from chain propagation (handoff between
 * agents). Subscriptions with `action: command` represent a command node
 * firing. Everything else is a trigger-driven run.
 */
function deriveCueTaskKind(result) {
    if (result.event.type === 'agent.completed')
        return 'agent_handoff';
    if (result.event.payload?.actionKind === 'command')
        return 'command_node';
    return 'trigger_action';
}
class CueEngine {
    /**
     * Credit unattended AI time toward the Conductor level. Only autonomous AI
     * time advances the podium (badge progression + leaderboard, which read the
     * same cumulativeTimeMs, so there is no drift). Command nodes are
     * deterministic shell steps, not agent reasoning, so they never credit.
     *
     * Every terminal status credits, not just `completed`: a run that failed,
     * timed out, or was stopped still consumed unattended machine time, which is
     * exactly what the metric measures.
     *
     * Credit is emitted in whole minutes to match Auto Run's 60s ticker, but the
     * sub-minute remainder carries forward rather than being dropped - flooring
     * each run independently meant 60 consecutive 59-second runs credited zero.
     */
    creditConductorTime(result) {
        if (deriveCueTaskKind(result) === 'command_node')
            return;
        if (!(result.durationMs > 0))
            return;
        const pending = this.conductorCreditRemainderMs + result.durationMs;
        const creditMs = Math.floor(pending / CONDUCTOR_CREDIT_GRANULARITY_MS) * CONDUCTOR_CREDIT_GRANULARITY_MS;
        this.conductorCreditRemainderMs = pending - creditMs;
        if (creditMs > 0) {
            this.meteredOnLog('debug', '[CUE] Conductor time credit', {
                type: 'conductorTimeCredit',
                creditMs,
            });
        }
    }
    constructor(deps) {
        this.enabled = false;
        /** Set to 'system-boot' while the engine is running after a system-boot or
         * user-toggle-on start. Drives refreshSession() to fire app.startup for
         * sessions that arrive after start() (the common case at boot). */
        this.startReason = null;
        this.activityLog = (0, cue_activity_log_1.createCueActivityLog)();
        this.metrics = (0, cue_metrics_1.createCueMetrics)();
        /**
         * Per-`projectRoot` chain of pending YAML mutations. `setSubscriptionEnabled`
         * does a read → mutate → write cycle that is not atomic on the filesystem;
         * two concurrent toggles (e.g. rapid web-UI clicks, or a toggle racing the
         * pipeline editor's save) would otherwise silently overwrite each other.
         * Each call appends to the project's pending chain, so the writes serialise
         * per file even under concurrent invocation. The map entry is dropped when
         * the chain settles to keep this from growing unbounded across the lifetime
         * of the engine.
         */
        this.yamlWriteChains = new Map();
        /**
         * Intercept all onLog calls to route structured payloads into metrics.
         * Subsystems stay decoupled from the metrics module - they emit the same
         * typed CueLogPayload they already do, and the engine translates.
         *
         * Arrow-function field so `this` is bound when we pass it into subsystem deps.
         */
        /**
         * Sub-minute Conductor credit carried between runs. Credit is emitted in
         * whole minutes, and this holds the leftover so a long tail of short runs
         * still accrues instead of being floored away every time.
         */
        this.conductorCreditRemainderMs = 0;
        this.meteredOnLog = (level, message, data) => {
            this.recordMetricFromPayload(data);
            // Preserve original arity: omit `data` when it's undefined so vi.fn() mocks
            // that assert `toHaveBeenCalledWith(level, msg)` (2 args) still match -
            // this path is hot for every warn/info line the engine emits.
            if (data === undefined) {
                this.deps.onLog(level, message);
            }
            else {
                this.deps.onLog(level, message, data);
            }
        };
        this.deps = deps;
        this.registry = (0, cue_session_registry_1.createCueSessionRegistry)();
        const meteredOnLog = this.meteredOnLog;
        // Phase 12A - queue persistence façade. Wired up-front so the run
        // manager receives it by construction. Uses the in-process registry +
        // settings for staleness / session-membership checks.
        this.queuePersistence = (0, cue_queue_persistence_1.createCueQueuePersistence)({
            onLog: meteredOnLog,
            getSessionTimeoutMs: (sessionId) => {
                const state = this.registry.get(sessionId);
                return (state?.config.settings?.timeout_minutes ?? 30) * 60 * 1000;
            },
            knownSessionIds: () => new Set(deps.getSessions().map((s) => s.id)),
        });
        this.runManager = (0, cue_run_manager_1.createCueRunManager)({
            getSessions: deps.getSessions,
            getSessionSettings: (sessionId) => this.registry.get(sessionId)?.config.settings,
            onCueRun: deps.onCueRun,
            onStopCueRun: deps.onStopCueRun,
            onLog: meteredOnLog,
            onRunStarted: (info) => this.safeEmitPluginEvent({
                topic: 'cue.runStarted',
                at: new Date().toISOString(),
                payload: info,
            }),
            onRunCompleted: (sessionId, result, subscriptionName, chainDepth, chainRootId) => {
                this.pushActivityLog(result);
                this.safeEmitPluginEvent({
                    topic: 'cue.runFinished',
                    at: new Date().toISOString(),
                    payload: {
                        runId: result.runId,
                        sessionId: result.sessionId,
                        subscriptionName: result.subscriptionName,
                        status: result.status,
                        pipelineName: result.pipelineName,
                        durationMs: result.durationMs,
                    },
                });
                // `time.once` subscriptions are one-shot: rewrite cue.yaml to drop
                // the sub on terminal status. `stopped` (manual abort) routes
                // through `onRunStopped` instead and never self-destructs - the
                // user explicitly cancelled and may want to reschedule. The YAML
                // watcher reloads the config naturally after the rewrite.
                this.maybeSelfDestructOnce(sessionId, result, subscriptionName);
                // Telemetry: emit `run_completed` once per natural completion.
                // task_kind is derived here rather than inside the run manager
                // so the engine remains the sole authority on telemetry shape.
                const taskKind = deriveCueTaskKind(result);
                (0, cue_telemetry_1.recordRunCompleted)({
                    subscriptionName,
                    pipelineName: result.pipelineName,
                    taskKind,
                    chainRootId: chainRootId ?? null,
                    parentRunId: result.event.payload?.parentRunId ?? null,
                    durationMs: result.durationMs,
                    status: result.status,
                });
                // Conductor level credit for unattended AI time. Every terminal
                // status credits - see creditConductorTime().
                this.creditConductorTime(result);
                // Carry forwarded outputs from the triggering event through to the
                // completion notification so downstream agents can access them via
                // per-source template variables ({{CUE_FORWARDED_<NAME>}}).
                const forwarded = result.event.payload.forwardedOutputs;
                this.notifyAgentCompleted(sessionId, {
                    sessionName: result.sessionName,
                    status: result.status,
                    exitCode: result.exitCode,
                    durationMs: result.durationMs,
                    stdout: result.stdout,
                    triggeredBy: subscriptionName,
                    chainDepth: (chainDepth ?? 0) + 1,
                    forwardedOutputs: forwarded,
                    // Phase 01 - propagate chain lineage so the completion
                    // service can stamp it onto the next dispatched run's
                    // `cue_events` row.
                    parentRunId: result.runId,
                    chainRootId,
                });
            },
            onRunStopped: (result) => {
                this.pushActivityLog(result);
                this.safeEmitPluginEvent({
                    topic: 'cue.runFinished',
                    at: new Date().toISOString(),
                    payload: {
                        runId: result.runId,
                        sessionId: result.sessionId,
                        subscriptionName: result.subscriptionName,
                        status: result.status,
                        pipelineName: result.pipelineName,
                        durationMs: result.durationMs,
                    },
                });
                // A manually stopped run still burned unattended time up to the
                // abort, so it credits the same as any other terminal status.
                this.creditConductorTime(result);
            },
            onPreventSleep: deps.onPreventSleep,
            onAllowSleep: deps.onAllowSleep,
            // Phase 12B: surface queue overflow through the same typed-log channel
            // so the renderer's activity-update listener can toast the user.
            onQueueOverflow: (payload) => {
                meteredOnLog('warn', `[CUE] Queue overflow in "${payload.sessionName}"`, {
                    type: 'queueOverflow',
                    ...payload,
                });
            },
            // Phase 12A: queue rows survive app crash / quit.
            queuePersistence: this.queuePersistence,
            // Phase 01: gate cue_events stats lineage writes on the Encore flag.
            getUsageStatsEnabled: deps.getUsageStatsEnabled,
        });
        this.fanInTracker = (0, cue_fan_in_tracker_1.createCueFanInTracker)({
            onLog: meteredOnLog,
            getSessions: deps.getSessions,
            dispatchSubscription: (ownerSessionId, sub, event, sourceSessionName, chainDepth, promptOverride, chainRootId, parentEventId) => {
                return this.dispatchService.dispatchSubscription(ownerSessionId, sub, event, sourceSessionName, chainDepth, promptOverride, chainRootId, parentEventId);
            },
        });
        this.dispatchService = (0, cue_dispatch_service_1.createCueDispatchService)({
            getSessions: deps.getSessions,
            executeRun: (sessionId, prompt, event, subscriptionName, pipelineName, outputPrompt, chainDepth, cliOutput, action, command, chainRootId, parentEventId, notify, turnSettings) => {
                this.runManager.execute(sessionId, prompt, event, subscriptionName, outputPrompt, chainDepth, cliOutput, action, command, undefined, // queuedAtOverride - fresh dispatch, not a restore
                pipelineName, chainRootId, parentEventId, notify, turnSettings);
            },
            onLog: meteredOnLog,
            onTriggerFired: deps.onTriggerFired,
        });
        this.sessionRuntimeService = (0, cue_session_runtime_service_1.createCueSessionRuntimeService)({
            enabled: () => this.enabled,
            getSessions: deps.getSessions,
            onRefreshRequested: (sessionId, projectRoot) => {
                this.refreshSession(sessionId, projectRoot);
            },
            onLog: meteredOnLog,
            onPreventSleep: deps.onPreventSleep,
            onAllowSleep: deps.onAllowSleep,
            registry: this.registry,
            dispatchSubscription: (ownerSessionId, sub, event, sourceSessionName, chainDepth) => {
                return this.dispatchService.dispatchSubscription(ownerSessionId, sub, event, sourceSessionName, chainDepth);
            },
            clearQueue: (sessionId, preserveStartup) => {
                this.runManager.clearQueue(sessionId, preserveStartup);
            },
            clearFanInState: (sessionId) => {
                this.fanInTracker.clearForSession(sessionId);
            },
            // Route trigger-source self-destructs (missed-grace / filtered) through
            // the engine's per-root write chain so they serialise against toggles
            // and run-completion self-destructs on the same cue.yaml.
            selfDestruct: (projectRoot, subscriptionName) => this.selfDestructSubscription(projectRoot, subscriptionName),
        });
        this.completionService = (0, cue_completion_service_1.createCueCompletionService)({
            enabled: () => this.enabled,
            getSessions: () => deps.getSessions().map((session) => ({ id: session.id, name: session.name })),
            getSessionConfigs: () => {
                const views = new Map();
                for (const [sessionId, state] of this.registry.snapshot()) {
                    views.set(sessionId, {
                        config: state.config,
                        ownershipWarning: state.ownershipWarning,
                    });
                }
                return views;
            },
            fanInTracker: this.fanInTracker,
            onDispatch: (ownerSessionId, sub, event, sourceSessionName, chainDepth, chainRootId, parentEventId) => {
                this.dispatchService.dispatchSubscription(ownerSessionId, sub, event, sourceSessionName, chainDepth, undefined, // no prompt override on chained completions
                chainRootId, parentEventId);
            },
            onLog: meteredOnLog,
            maxChainDepth: MAX_CHAIN_DEPTH,
        });
        this.queryService = (0, cue_query_service_1.createCueQueryService)({
            getAllSessions: () => deps.getSessions().map((session) => ({
                id: session.id,
                name: session.name,
                toolType: session.toolType,
                projectRoot: session.projectRoot,
            })),
            getSessionStates: () => this.registry.snapshot(),
            getActiveRunCount: (sessionId) => this.runManager.getActiveRunCount(sessionId),
            // Use the partitioned/detailed loader so an inactive session's
            // dashboard view matches what the runtime will see when the engine
            // initializes that session. The legacy `loadCueConfig` skips
            // validation entirely, so the editor would render subscriptions
            // that the runtime later silently drops via `loadCueConfigDetailed`
            // - the user sees the sub in the editor, then activates Cue, and
            // it vanishes. Same loader on both paths keeps the views in sync.
            loadConfigForProjectRoot: (projectRoot) => {
                const result = (0, cue_yaml_loader_1.loadCueConfigDetailed)(projectRoot);
                return result.ok ? result.config : null;
            },
        });
        this.cleanupService = (0, cue_cleanup_service_1.createCueCleanupService)({
            fanInTracker: this.fanInTracker,
            registry: this.registry,
            getSessions: () => deps.getSessions().map((s) => ({ id: s.id })),
            getSessionTimeoutMs: (sessionId) => {
                const state = this.registry.get(sessionId);
                return (state?.config.settings?.timeout_minutes ?? 30) * 60 * 1000;
            },
            getCurrentMinute: () => {
                const now = new Date();
                return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
            },
            onLog: meteredOnLog,
        });
        this.heartbeat = (0, cue_heartbeat_1.createCueHeartbeat)({
            onTick: () => this.cleanupService.onTick(),
            // Route heartbeat-failure notifications through the metered log
            // channel so the engine's recordMetricFromPayload bumps the
            // heartbeatFailures counter exactly once per failure run.
            onFailure: (payload) => {
                this.meteredOnLog('warn', '[CUE] Heartbeat write failing', payload);
            },
        });
        this.recoveryService = (0, cue_recovery_service_1.createCueRecoveryService)({
            onLog: meteredOnLog,
            getSessions: () => {
                const result = new Map();
                const allSessions = deps.getSessions();
                for (const [sessionId, state] of this.registry.snapshot()) {
                    const session = allSessions.find((s) => s.id === sessionId);
                    result.set(sessionId, {
                        config: state.config,
                        sessionName: session?.name ?? sessionId,
                    });
                }
                return result;
            },
            onDispatch: (sessionId, sub, event) => {
                this.dispatchService.dispatchSubscription(sessionId, sub, event, sessionId);
            },
            getCueHistoryRetentionDays: deps.getCueHistoryRetentionDays,
        });
    }
    /**
     * Enable the engine and scan all sessions for Cue configs.
     *
     * @param reason Why the engine is starting. Determines whether `app.startup`
     *   subscriptions fire:
     *   - `'system-boot'`: used at Electron launch (index.ts) AND when the user
     *     enables Cue via the IPC handler (`cue:enable` calls
     *     `requireEngine().start('system-boot')`). app.startup subscriptions fire
     *     and are deduped per engine cycle (keys are cleared by stop()).
     *   - `'user-toggle'` (default): direct engine.start() call without an explicit
     *     reason (e.g. in tests or internal paths). app.startup does NOT fire -
     *     only IPC-driven enables and Electron launch use 'system-boot'.
     */
    start(reason = 'user-toggle') {
        if (this.enabled)
            return;
        const initResult = this.recoveryService.init();
        if (!initResult.ok) {
            return;
        }
        // Rehydrate the activity log from sqlite so the Cue Modal shows recent
        // runs after an app restart instead of starting blank. Must run after
        // recoveryService.init() (which opens the DB and prunes 7-day-old rows)
        // and before live runs start pushing to the in-memory log.
        this.hydrateActivityLogFromDb();
        this.startReason = reason === 'system-boot' ? 'system-boot' : null;
        this.enabled = true;
        // Reset metrics so startedAt reflects THIS start, not the collector's
        // construction. Without this, startedAt is fixed at engine-instance
        // creation time, making "uptime" rate calcs wrong across stop/start
        // cycles within the same Electron process.
        this.metrics.reset();
        // Data payload triggers a renderer refresh via cue:activityUpdate,
        // clearing any stale queue counters left over from a prior stop.
        this.meteredOnLog('cue', '[CUE] Engine started', {
            type: 'engineStarted',
        });
        // Snapshot what a PREVIOUS run left in the queue before any session
        // initializes: initSession can enqueue this boot's own app.startup or
        // initial heartbeat behind a busy slot, and that enqueue persists a row
        // the restore below would otherwise run a second time.
        const persistedBeforeBoot = this.queuePersistence.persistedIds();
        const sessions = this.deps.getSessions();
        for (const session of sessions) {
            this.sessionRuntimeService.initSession(session, { reason });
        }
        // Phase 12A - restore persisted queue entries AFTER sessions are
        // initialized (so registry.get(...) has their configs / timeout). Each
        // entry is re-executed through the normal path so the run manager
        // re-applies concurrency gating + re-persists with a new persist id.
        // The prior persistId is discarded via remove() inside the restore
        // helper's session-missing drop path (if applicable), or is discarded
        // implicitly on re-enqueue since we never reuse the old id.
        const restored = this.queuePersistence.restoreAll(persistedBeforeBoot);
        for (const [sessionId, entries] of restored) {
            for (const entry of entries) {
                // Remove the persisted row immediately - runManager.execute will
                // re-persist with a fresh id when it re-queues (or dispatches
                // immediately if a slot is available).
                this.queuePersistence.remove(entry.persistId);
                // Pass the original queuedAt so drainQueue's staleness check
                // still reflects real user wait time, not the restart time.
                this.runManager.execute(sessionId, entry.prompt, entry.event, entry.subscriptionName, entry.outputPrompt, entry.chainDepth, entry.cliOutput, entry.action, entry.command, entry.queuedAt, 
                // Persisted queue rows don't carry pipelineName (no schema
                // column for it). The summary builder will fall back to
                // stripping the `-chain-N` suffix off subscriptionName, so
                // restored runs degrade gracefully to the legacy label.
                undefined, 
                // Phase 01 - chain lineage round-tripped through the
                // queue table so resumed runs stay attached to their
                // chain root in stats. Roots and rows persisted before
                // usageStats was enabled come back as undefined.
                entry.chainRootId, entry.parentEventId, undefined, // notify - not persisted
                entry.turnSettings);
            }
        }
        // Detect the gap since the previous run's last heartbeat. Heartbeat
        // subscriptions are skipped: each one already fired as its session
        // initialized above, and a catch-up would run it twice in a row.
        this.recoveryService.detectSleepAndReconcile({ atEngineStart: true });
        // Start heartbeat writer (30s interval)
        this.heartbeat.start();
    }
    /** Disable the engine, clearing all timers and watchers */
    stop() {
        if (!this.enabled)
            return;
        this.enabled = false;
        this.startReason = null;
        this.sessionRuntimeService.clearAll();
        // Clear startup dedup keys so that re-enabling Cue fires app.startup
        // subscriptions again for the new engine cycle.
        this.sessionRuntimeService.clearAllStartupKeys();
        this.runManager.reset();
        this.fanInTracker.reset();
        // Stop heartbeat and close database via the recovery service.
        this.heartbeat.stop();
        this.recoveryService.shutdown();
        this.metrics.reset();
        // Data payload triggers a renderer refresh via cue:activityUpdate so
        // the queue counters, active runs list, and indicators reflect the
        // cleared engine state instead of waiting for the next 10s poll.
        this.meteredOnLog('cue', '[CUE] Engine stopped', {
            type: 'engineStopped',
        });
    }
    /** Re-read the YAML for a specific session, tearing down old subscriptions */
    refreshSession(sessionId, projectRoot) {
        // When the engine started with 'system-boot', sessions that arrive via
        // refreshSession (the typical path at boot, since getSessions() is empty
        // when start() fires) should still get their app.startup triggers.
        const reason = this.startReason ?? 'refresh';
        (0, cueDebug_1.cueDebugLog)('engine:refreshSession:start', { sessionId, projectRoot, reason });
        const result = this.sessionRuntimeService.refreshSession(sessionId, projectRoot, reason);
        (0, cueDebug_1.cueDebugLog)('engine:refreshSession:result', {
            sessionId,
            projectRoot,
            sessionName: result.sessionName,
            reloaded: result.reloaded,
            configRemoved: result.configRemoved,
            activeCount: result.activeCount,
            kind: 'kind' in result ? result.kind : undefined,
        });
        if (result.reloaded && result.sessionName) {
            this.meteredOnLog('cue', `[CUE] Config reloaded for "${result.sessionName}" (${result.activeCount ?? 0} subscriptions)`, { type: 'configReloaded', sessionId });
        }
        else if (result.configRemoved && result.sessionName) {
            this.meteredOnLog('cue', `[CUE] Config removed for "${result.sessionName}"`, {
                type: 'configRemoved',
                sessionId,
            });
        }
    }
    /** Teardown all subscriptions for a session */
    removeSession(sessionId) {
        this.sessionRuntimeService.removeSession(sessionId);
    }
    /** Returns status of all sessions with Cue configs */
    getStatus() {
        return this.queryService.getStatus();
    }
    /** Returns currently running Cue executions */
    getActiveRuns() {
        return this.runManager.getActiveRuns();
    }
    /**
     * Snapshot the live stdout/stderr buffers for an in-flight Cue run. Returns
     * null when the runId isn't currently active. Used by the dashboard's
     * "expand to see live logs" UX so the user can introspect a long-running
     * agent without leaving the modal.
     */
    getRunLiveOutput(runId) {
        return (0, cue_executor_1.getCueRunLiveOutput)(runId);
    }
    /** Returns recent completed/failed runs */
    getActivityLog(limit) {
        return this.activityLog.getAll(limit);
    }
    /**
     * Flip the `enabled` flag on a single subscription in its owning session's
     * cue.yaml, then refresh that session so the trigger sources reattach.
     *
     * `subscriptionId` follows the `${sessionId}::${pipeline}::${name}` shape
     * the web server's `setGetCueSubscriptionsCallback` emits via
     * `composeCueSubscriptionId` - same identity we surface to remote callers
     * (CLI / web UI). The pipeline discriminator is what guarantees we don't
     * silently mutate the wrong row when two pipelines in the same session
     * each define a sub with the same name. Anything that can't be parsed
     * back to a live session + matching subscription returns `false` so the
     * caller can surface a "no such subscription" failure to the user instead
     * of silently doing nothing.
     *
     * Concurrency: the read-modify-write cycle is serialised per `projectRoot`
     * via `yamlWriteChains`. Two concurrent toggles for subs in the same
     * project (rapid web-UI clicks, a toggle racing a pipeline-editor save)
     * would otherwise let whichever write lands second silently discard the
     * first one's `enabled` flip. The chain also re-reads the YAML immediately
     * before mutating so a writer that intervened *outside* the chain (any
     * non-engine writer of cue.yaml) is observed and rolled into the next
     * write rather than overwritten with stale state.
     *
     * Comments and field ordering in the raw YAML are NOT preserved - the
     * implementation parses → mutates → serialises. That matches the existing
     * pipeline-editor write path (which also re-emits the YAML from a
     * structured graph), and is acceptable for a single-field flip from a
     * remote toggle.
     */
    async setSubscriptionEnabled(subscriptionId, enabled) {
        const parsedId = (0, subscription_id_1.parseCueSubscriptionId)(subscriptionId);
        if (!parsedId)
            return false;
        const { sessionId, pipeline: targetPipeline, name: subName } = parsedId;
        const session = this.deps.getSessions().find((s) => s.id === sessionId);
        if (!session)
            return false;
        const projectRoot = session.projectRoot;
        if (!projectRoot)
            return false;
        // Serialise per projectRoot so concurrent toggles and `time.once`
        // self-destructs can't trample each other's read-modify-write cycle.
        return await this.enqueueYamlWrite(projectRoot, () => this.runSubscriptionEnabledWrite(sessionId, projectRoot, targetPipeline, subName, enabled));
    }
    /**
     * Serialise a cue.yaml mutation for `projectRoot` against the per-root write
     * chain. Both `setSubscriptionEnabled` (remote toggle) and `time.once`
     * self-destruct route through here, so a self-destruct can't race a toggle
     * (or another self-destruct) on the same file and silently clobber the other
     * write. A rejected earlier job does not poison later ones - each runs
     * regardless of how the previous settled and reports its own pass/fail.
     */
    async enqueueYamlWrite(projectRoot, work) {
        const prev = this.yamlWriteChains.get(projectRoot) ?? Promise.resolve();
        const next = prev.then(work, work);
        this.yamlWriteChains.set(projectRoot, next);
        try {
            return await next;
        }
        finally {
            // Drop the entry once the chain has settled to ours - guard against
            // dropping a later writer's promise that already replaced ours.
            if (this.yamlWriteChains.get(projectRoot) === next) {
                this.yamlWriteChains.delete(projectRoot);
            }
        }
    }
    /**
     * Remove a subscription from cue.yaml, serialised against the per-root write
     * chain (see {@link enqueueYamlWrite}). The single serialised entry point for
     * both the run-completion self-destruct path and the trigger-source
     * `requestSelfDestruct` callback wired into the runtime service.
     */
    selfDestructSubscription(projectRoot, subscriptionName) {
        return this.enqueueYamlWrite(projectRoot, () => (0, cue_self_destruct_1.removeSubscriptionFromYaml)(projectRoot, subscriptionName));
    }
    runSubscriptionEnabledWrite(sessionId, projectRoot, targetPipeline, subName, enabled) {
        const file = (0, cue_config_repository_1.readCueConfigFile)(projectRoot);
        if (!file)
            return false;
        let parsed;
        try {
            parsed = yaml.load(file.raw);
        }
        catch (err) {
            (0, sentry_1.captureException)(err, { operation: 'setSubscriptionEnabled:yamlLoad', sessionId });
            return false;
        }
        if (!parsed || typeof parsed !== 'object')
            return false;
        const subs = parsed.subscriptions;
        if (!Array.isArray(subs))
            return false;
        // Match BOTH pipeline AND name. Without the pipeline discriminator,
        // two same-named subs in different pipelines under one session would
        // have indistinguishable ids and the first-match heuristic could
        // silently toggle the wrong row.
        let found = false;
        for (const sub of subs) {
            if (!sub || typeof sub !== 'object')
                continue;
            const subRecord = sub;
            if (subRecord.name !== subName)
                continue;
            const subPipeline = (0, subscription_id_1.pipelineKeyForSubscription)({
                name: subRecord.name,
                pipeline_name: typeof subRecord.pipeline_name === 'string' ? subRecord.pipeline_name : undefined,
            });
            if (subPipeline !== targetPipeline)
                continue;
            subRecord.enabled = enabled;
            found = true;
            break;
        }
        if (!found)
            return false;
        try {
            const serialized = yaml.dump(parsed, { lineWidth: -1, noRefs: true });
            (0, cue_config_repository_1.writeCueConfigFile)(projectRoot, serialized);
        }
        catch (err) {
            (0, sentry_1.captureException)(err, { operation: 'setSubscriptionEnabled:yamlWrite', sessionId });
            return false;
        }
        this.refreshSession(sessionId, projectRoot);
        return true;
    }
    /** Returns the lifetime count of Cue events recorded in the journal. */
    getEventCount() {
        return (0, cue_db_1.countCueEvents)();
    }
    /** Stops a specific running execution */
    stopRun(runId) {
        const result = this.runManager.stopRun(runId);
        return result;
    }
    /** Stops all running executions and clears all queues */
    stopAll() {
        this.runManager.stopAll();
    }
    /** Returns master enabled state */
    isEnabled() {
        return this.enabled;
    }
    /**
     * Re-run sleep detection and trigger immediate GitHub polls. Called by the
     * Electron main process on `powerMonitor.on('resume')` so a laptop that's
     * been asleep - long enough for time-based or PR/issue triggers to be
     * missed - catches up within seconds of the lid opening.
     *
     * Sequence:
     *  1. Stop the heartbeat writer so its 30s tick can't clobber `last_seen`
     *     before the recovery service computes the gap.
     *  2. `recoveryService.detectSleepAndReconcile()` - fires one catch-up event
     *     per `time.heartbeat` and `time.scheduled` subscription whose missed
     *     interval / scheduled slot fell inside the gap.
     *  3. Iterate trigger sources and call `pollNow()` on any that expose it
     *     (currently `github.pull_request` / `github.issue`). The GitHub poller
     *     dedupes against its SQLite "seen" set, so this is safe even if the
     *     normal poll tick fires moments later.
     *  4. Re-start the heartbeat writer.
     *
     * Idempotent: a second call within seconds sees `last_seen ≈ now` (because
     * step 4 wrote a fresh heartbeat), so the recovery service's threshold
     * check short-circuits without firing duplicate catch-ups. Multiple resume
     * events from the same wake (lid + display + monitor) are absorbed.
     *
     * No-op when the engine is disabled.
     */
    reconcileAfterWake() {
        if (!this.enabled)
            return;
        this.heartbeat.stop();
        try {
            this.recoveryService.detectSleepAndReconcile();
            for (const state of this.registry.snapshot().values()) {
                for (const source of state.triggerSources) {
                    if (typeof source.pollNow !== 'function')
                        continue;
                    try {
                        source.pollNow();
                    }
                    catch (err) {
                        const message = err instanceof Error ? err.message : String(err);
                        this.meteredOnLog('warn', `[CUE] pollNow() threw on resume: ${message}`);
                        void (0, sentry_1.captureException)(err, { operation: 'cue.reconcileAfterWake.pollNow' });
                    }
                }
            }
        }
        finally {
            this.heartbeat.start();
        }
    }
    /**
     * The process just switched to a new system timezone (laptop crossed zones,
     * or the OS clock was reconfigured). Called by the main process's timezone
     * watcher AFTER `process.env.TZ` has been reassigned, so `new Date()` already
     * reports the new zone by the time this runs.
     *
     * `time.scheduled` matching needs no repair - it compares a freshly-read
     * wall clock against `schedule_times` on every 60s tick, so the first tick in
     * the new zone is already correct. What IS stale is each source's cached
     * next-fire projection (computed once at start), which drives the dashboard's
     * "next trigger" column. Recompute those.
     *
     * Deliberately does NOT synthesize catch-up events. Moving the wall clock
     * backward (flying west) lets a slot come around a second time, and moving it
     * forward (flying east) can skip one. That is what "run at 08:00 local" means,
     * and inventing a fire for a slot that never occurred in either zone would be
     * worse than skipping it. Sleep-gap catch-ups are unaffected: the resume
     * handler applies the zone change before `reconcileAfterWake()` runs, so the
     * reconciler measures the gap in the new zone.
     *
     * No-op when the engine is disabled.
     */
    handleTimeZoneChange(previousZone, zone) {
        if (!this.enabled)
            return;
        this.meteredOnLog('cue', `[CUE] System timezone changed (${previousZone} -> ${zone}) - local-time schedules now follow the new zone`);
        for (const state of this.registry.snapshot().values()) {
            for (const source of state.triggerSources) {
                if (typeof source.onTimeZoneChange !== 'function')
                    continue;
                try {
                    source.onTimeZoneChange();
                }
                catch (err) {
                    const message = err instanceof Error ? err.message : String(err);
                    this.meteredOnLog('warn', `[CUE] onTimeZoneChange() threw: ${message}`);
                    void (0, sentry_1.captureException)(err, { operation: 'cue.handleTimeZoneChange' });
                }
            }
        }
    }
    /** Returns queue depth per session (for the Cue Modal) */
    getQueueStatus() {
        return this.runManager.getQueueStatus();
    }
    /** Returns the merged Cue settings from the first available session config */
    getSettings() {
        return this.queryService.getSettings();
    }
    /**
     * Persist updated global Cue settings to every known cue.yaml on disk and
     * refresh the in-memory session configs so the engine immediately reflects
     * the new values. Used by the Settings → Encore Features → Maestro Cue
     * panel, which autosaves on change without involving the pipeline editor.
     *
     * Strategy: read each unique session config root's raw YAML, swap only the
     * `settings:` block via js-yaml parse/dump (subscriptions, no_ancestor_fallback,
     * etc. are preserved verbatim from the parsed object - comments and exact
     * formatting are lost, same as the pipeline editor's save path).
     *
     * No-op safely when no sessions are registered (engine not yet bootstrapped):
     * in-memory settings remain at DEFAULT_CUE_SETTINGS and the next session's
     * cue.yaml load wins. The renderer warns the user when the call lands in
     * this state by inspecting the returned `writtenRoots` array.
     */
    saveSettings(settings) {
        // Strip `owner_agent_id` - it is a PER-ROOT field (it pins ownership to an
        // agent that lives at one specific projectRoot) and must never propagate
        // across roots. Merging it into every cue.yaml here is exactly how every
        // single-agent project ended up with a bogus
        // "settings.owner_agent_id ... does not match any agent" warning: one
        // root's owner leaked through getSettings() and got broadcast to all.
        // Each file keeps its OWN existing owner_agent_id via the merge below.
        const { owner_agent_id: _perRootOwner, ...globalSettings } = settings;
        // Dedupe by config root so two sessions sharing the same cue.yaml don't
        // cause a double-write race. Prefer `configRoot` (config-from-ancestor
        // case) over the session's own projectRoot.
        const states = this.registry.snapshot();
        const sessions = this.deps.getSessions();
        const projectRootById = new Map(sessions.map((s) => [s.id, s.projectRoot]));
        const roots = new Set();
        for (const [sessionId, state] of states) {
            const root = state.configRoot ?? projectRootById.get(sessionId);
            if (root)
                roots.add(root);
        }
        const writtenRoots = [];
        for (const root of roots) {
            try {
                const file = (0, cue_config_repository_1.readCueConfigFile)(root);
                if (!file)
                    continue;
                const parsed = (yaml.load(file.raw) ?? {});
                const existingSettings = (parsed.settings ?? {});
                parsed.settings = { ...existingSettings, ...globalSettings };
                const dumped = yaml.dump(parsed, {
                    indent: 2,
                    lineWidth: 120,
                    noRefs: true,
                    quotingType: "'",
                    forceQuotes: false,
                });
                (0, cue_config_repository_1.writeCueConfigFile)(root, dumped);
                writtenRoots.push(root);
            }
            catch (err) {
                void (0, sentry_1.captureException)(err, {
                    operation: 'cue.saveSettings',
                    extra: { root },
                });
            }
        }
        // Mirror the new settings into in-memory state so getSettings() returns
        // the updated values immediately (without waiting for a YAML re-read).
        for (const state of states.values()) {
            state.config.settings = { ...state.config.settings, ...globalSettings };
        }
        return { writtenRoots };
    }
    /** Returns all sessions with their parsed subscriptions (for graph visualization) */
    getGraphData() {
        return this.queryService.getGraphData();
    }
    /**
     * Phase 12D - returns fan-in subscriptions that have completed some sources
     * but are stalled past 50% of their configured timeout. Empty array means
     * healthy (or no active fan-in at all).
     */
    getFanInHealth() {
        return this.fanInTracker.checkHealth({
            sessions: this.deps.getSessions(),
            lookupSubscription: (key) => {
                const colonIdx = key.indexOf(':');
                if (colonIdx === -1)
                    return null;
                const ownerSessionId = key.slice(0, colonIdx);
                const subName = key.slice(colonIdx + 1);
                const state = this.registry.get(ownerSessionId);
                if (!state)
                    return null;
                const sub = state.config.subscriptions?.find((s) => s.name === subName);
                if (!sub)
                    return null;
                // Fan-in requires multiple sources; accept either the array or
                // single-string form of `source_session`. Combine with any ID
                // overrides present via `source_session_ids`. Single-source subs
                // don't qualify as fan-in and return null.
                const nameSources = Array.isArray(sub.source_session)
                    ? sub.source_session
                    : sub.source_session
                        ? [sub.source_session]
                        : [];
                const idSources = Array.isArray(sub.source_session_ids)
                    ? sub.source_session_ids
                    : typeof sub.source_session_ids === 'string'
                        ? [sub.source_session_ids]
                        : [];
                const sources = [...nameSources, ...idSources];
                if (sources.length < 2)
                    return null;
                return {
                    sub,
                    settings: state.config.settings ?? {},
                    sources,
                };
            },
        });
    }
    /** Returns a snapshot of engine-level counters (runs, queue, fan-in, etc.). */
    getMetrics() {
        return this.metrics.snapshot();
    }
    /** Testing/observability helper - expose the collector so subsystems can be
     * handed a bound increment function without leaking the engine instance. */
    getMetricsCollector() {
        return this.metrics;
    }
    /**
     * Translate structured onLog payloads into metric counter increments.
     * Kept as a single chokepoint so subsystems stay fully decoupled from the
     * metrics module - they emit typed CueLogPayload as normal; the engine
     * observes and counts.
     */
    recordMetricFromPayload(data) {
        if (!data || typeof data !== 'object')
            return;
        const payload = data;
        if (typeof payload.type !== 'string')
            return;
        const typed = payload;
        switch (typed.type) {
            case 'runStarted':
                this.metrics.increment('runsStarted');
                break;
            case 'runFinished':
                if (typed.status === 'completed')
                    this.metrics.increment('runsCompleted');
                else if (typed.status === 'failed')
                    this.metrics.increment('runsFailed');
                else if (typed.status === 'timeout')
                    this.metrics.increment('runsTimedOut');
                else if (typed.status === 'stopped')
                    this.metrics.increment('runsStopped');
                break;
            case 'runStopped':
                this.metrics.increment('runsStopped');
                break;
            case 'queueOverflow':
                this.metrics.increment('eventsDropped');
                break;
            case 'queueRestored':
                this.metrics.increment('queueRestored', typed.count ?? 0);
                break;
            case 'queueDropped':
                this.metrics.increment('eventsDropped', typed.count ?? 0);
                break;
            case 'fanInTimeout':
                this.metrics.increment('fanInTimeouts');
                break;
            case 'fanInComplete':
                this.metrics.increment('fanInCompletions');
                break;
            case 'rateLimitBackoff':
                this.metrics.increment('rateLimitBackoffs');
                break;
            case 'githubPollError':
                this.metrics.increment('githubPollErrors');
                break;
            case 'heartbeatFailure':
                this.metrics.increment('heartbeatFailures');
                break;
            case 'configReloaded':
                this.metrics.increment('configReloads');
                break;
            case 'pathTraversalBlocked':
                this.metrics.increment('pathTraversalsBlocked');
                break;
        }
    }
    /**
     * Manually trigger subscription(s) by name, bypassing event conditions.
     *
     * Resolution:
     *   1. Exact `sub.name` match - the anchor.
     *   2. If no exact match, treat `subscriptionName` as a `pipeline_name`
     *      and use the first initial-trigger sub in that pipeline as the
     *      anchor. This handles the pipeline-editor Play button case where
     *      a freshly-rebuilt (not-yet-reloaded) trigger node carries only
     *      `pipelineName` as its fire target - the serializer's per-branch
     *      emission doesn't guarantee any sub is named exactly `pipelineName`
     *      (command targets inherit their node's auto-generated name).
     *
     * Dispatch set:
     *   - Initial-trigger anchor (event !== 'agent.completed') with a
     *     known `pipeline_name` → fire every sibling sub that shares
     *     `pipeline_name` + identical event config. A natural scheduled
     *     tick arms each parallel branch sub independently and fires them
     *     all simultaneously; manual trigger mirrors that so a fan-out to
     *     [Cmd1, Cmd2] fires both commands in one click instead of one.
     *   - Chain-sub anchor (agent.completed), OR legacy sub with no
     *     `pipeline_name`, OR a `promptOverride` is present → anchor-only.
     *     A prompt override is a targeted CLI feature; applying it to
     *     unrelated siblings would surprise the caller.
     *
     * Returns true iff at least one dispatch actually queued a run. Returns
     * false when no anchor was found OR every dispatch in the group was
     * skipped (empty prompts, missing target sessions, etc.) so the UI can
     * surface "didn't run" instead of letting a silent no-op look like
     * success.
     */
    triggerSubscription(subscriptionName, promptOverride, sourceAgentId) {
        // Collect every sub the current session scope owns. A sub is owned
        // by its `agent_id` session when set; unbound subs are owned by
        // whichever registry entry contains them (filter preserves
        // existing semantics).
        const ownedSubs = [];
        for (const [sessionId, state] of this.registry.snapshot()) {
            for (const sub of state.config.subscriptions) {
                if (sub.agent_id && sub.agent_id !== sessionId)
                    continue;
                ownedSubs.push({ ownerSessionId: sessionId, state, sub });
            }
        }
        // Anchor resolution: exact name, then `pipeline_name` fallback.
        let anchor = ownedSubs.find((x) => x.sub.name === subscriptionName);
        if (!anchor) {
            anchor = ownedSubs.find((x) => x.sub.pipeline_name === subscriptionName && x.sub.event !== 'agent.completed');
        }
        if (!anchor)
            return false;
        // Decide whether to fire the sibling group or just the anchor.
        // See method docstring for the rationale on each condition.
        const shouldFireGroup = anchor.sub.event !== 'agent.completed' && !!anchor.sub.pipeline_name && !promptOverride;
        let toDispatch;
        if (shouldFireGroup) {
            const anchorKey = (0, trigger_group_key_1.triggerGroupKey)(anchor.sub);
            toDispatch = ownedSubs.filter((x) => x.sub.pipeline_name === anchor.sub.pipeline_name &&
                x.sub.event !== 'agent.completed' &&
                (0, trigger_group_key_1.triggerGroupKey)(x.sub) === anchorKey);
        }
        else {
            toDispatch = [anchor];
        }
        let totalDispatched = 0;
        for (const { ownerSessionId, state, sub } of toDispatch) {
            // task.pending template variables ({{CUE_TASK_LIST}}, {{CUE_TASK_COUNT}},
            // ...) are populated purely from the event payload. The polling scanner
            // fills it in; a manual trigger does not, so without this enrichment the
            // agent receives an empty task list and reports "nothing to do" even when
            // the watched file has open tasks (issue #1151). Scan the watched file(s)
            // now so Run Now / `maestro-cli cue trigger` behaves like the auto scan.
            const taskPayload = sub.event === 'task.pending' && sub.watch
                ? this.buildManualTaskPendingPayload(ownerSessionId, sub.watch)
                : {};
            const event = (0, cue_types_1.createCueEvent)(sub.event, sub.name, {
                manual: true,
                ...taskPayload,
                ...(sourceAgentId ? { sourceAgentId } : {}),
                ...(promptOverride ? { cliPrompt: promptOverride } : {}),
            });
            this.deps.onLog('cue', `[CUE] "${sub.name}" manually triggered${promptOverride ? ' (with prompt override)' : ''}`);
            state.lastTriggered = event.timestamp;
            const dispatched = this.dispatchService.dispatchSubscription(ownerSessionId, sub, event, 'manual', undefined, promptOverride);
            if (dispatched > 0)
                totalDispatched++;
        }
        return totalDispatched > 0;
    }
    /**
     * Scan a task.pending subscription's watched files at manual-trigger time and
     * return the task payload for the first file that has pending tasks.
     *
     * Returns an empty object when nothing is watched, the project root is
     * unknown, or no file currently has open tasks (the agent then legitimately
     * reports "nothing to do"). Anchors on the first matching file, which covers
     * the dominant single-file `watch` case; the polling scanner fires one event
     * per file, whereas a manual trigger is a single dispatch.
     */
    buildManualTaskPendingPayload(sessionId, watchGlob) {
        const projectRoot = this.deps.getSessions().find((s) => s.id === sessionId)?.projectRoot;
        if (!projectRoot)
            return {};
        try {
            const scanned = (0, cue_task_scanner_1.scanTaskFilesNow)(projectRoot, watchGlob);
            if (scanned.length === 0)
                return {};
            const first = scanned[0];
            return (0, cue_task_scanner_1.buildTaskPendingPayload)(first.absPath, first.relPath, first.content, first.tasks);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.deps.onLog('error', `[CUE] Manual task scan failed for "${watchGlob}": ${message}`);
            return {};
        }
    }
    /** Clears queued events for a session */
    clearQueue(sessionId, preserveStartup = false) {
        this.runManager.clearQueue(sessionId, preserveStartup);
    }
    /**
     * Check if any Cue subscriptions are listening for a given session's completion.
     * Used to avoid emitting completion events for sessions nobody cares about.
     */
    hasCompletionSubscribers(sessionId) {
        return this.completionService.hasCompletionSubscribers(sessionId);
    }
    /** Notify the engine that an agent session has completed (for agent.completed triggers) */
    notifyAgentCompleted(sessionId, completionData) {
        this.completionService.notifyAgentCompleted(sessionId, completionData);
    }
    /** Clear all fan-in state for a session (when Cue is disabled or session removed) */
    clearFanInState(sessionId) {
        this.fanInTracker.clearForSession(sessionId);
    }
    pushActivityLog(result) {
        this.activityLog.push(result);
    }
    /**
     * Best-effort plugin event sink. The Cue run lifecycle (start/finish) must
     * never be broken by a throwing plugin bus: `onRunStarted` fires before the
     * run manager's try/finally, so an exception here would strand the run
     * outside cleanup. Emit failures are isolated and reported, never rethrown.
     */
    safeEmitPluginEvent(event) {
        try {
            this.deps.emitPluginEvent?.(event);
        }
        catch (err) {
            void (0, sentry_1.captureException)(err, { operation: 'cue:pluginEvent', topic: event.topic });
        }
    }
    /**
     * If `result` finalized a `time.once` subscription, rewrite cue.yaml to drop
     * it so the one-shot task does not fire again on a future engine cycle.
     *
     *  - `completed`  → always self-destruct.
     *  - `failed` / `timeout` → self-destruct unless the sub set
     *                  `self_destruct_on_failure: false` (default true).
     *  - `stopped`    → never; the manual-stop callback never reaches here.
     *
     * No-op for non-`time.once` runs and when the sub is already absent from
     * the in-memory config (e.g. removed by a hot-reload between fire and
     * finalize). The YAML watcher reloads the config naturally after a
     * successful rewrite - callers must not refresh the session manually.
     */
    maybeSelfDestructOnce(sessionId, result, subscriptionName) {
        if (result.event.type !== 'time.once')
            return;
        const state = this.registry.get(sessionId);
        const sub = state?.config.subscriptions.find((s) => s.name === subscriptionName);
        if (!sub)
            return;
        let reason;
        if (result.status === 'completed') {
            reason = 'completed';
        }
        else if ((result.status === 'failed' || result.status === 'timeout') &&
            sub.self_destruct_on_failure !== false) {
            reason = 'failed';
        }
        else {
            return;
        }
        const session = this.deps.getSessions().find((s) => s.id === sessionId);
        if (!session)
            return;
        void this.selfDestructSubscription(session.projectRoot, subscriptionName)
            .then((res) => {
            if (res.removed) {
                this.meteredOnLog('cue', `[CUE] self-destruct removed "${subscriptionName}" from cue.yaml (${reason})`);
            }
            else {
                this.meteredOnLog('warn', `[CUE] self-destruct could not remove "${subscriptionName}" (${reason}): ${res.reason ?? 'unknown'}`);
            }
        })
            .catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            this.meteredOnLog('warn', `[CUE] self-destruct threw for "${subscriptionName}" (${reason}): ${message}`);
            // removeSubscriptionFromYaml resolves expected file errors via its
            // structured { removed: false } result, so reaching this catch means
            // an unexpected throw - surface it to Sentry rather than only logging.
            void (0, sentry_1.captureException)(err, {
                operation: 'maybeSelfDestructOnce',
                sessionId,
                subscriptionName,
                reason,
            });
        });
    }
    /**
     * Load recent cue_events from sqlite and seed the in-memory activity log.
     * stdout/stderr/exitCode are not persisted, so the rehydrated entries show
     * the metadata + status + timing only - sufficient for the activity panel.
     * Orphaned `running` rows (from a prior app crash before the run could
     * finalize) are surfaced as `failed` so the UI doesn't render them as a
     * 0ms success.
     */
    hydrateActivityLogFromDb() {
        try {
            const records = (0, cue_db_1.getRecentCueEvents)(0, 1000);
            if (records.length === 0)
                return;
            const sessionNamesById = new Map(this.deps.getSessions().map((s) => [s.id, s.name]));
            // getRecentCueEvents returns newest-first; reverse so the ring buffer
            // ends up with oldest at the front and newest at the back, matching
            // the order live push() produces.
            const results = records
                .slice()
                .reverse()
                .map((record) => recordToRunResult(record, sessionNamesById));
            this.activityLog.seed(results);
            this.meteredOnLog('cue', `[CUE] Activity log rehydrated (${results.length} entries)`);
        }
        catch (err) {
            this.meteredOnLog('warn', `[CUE] Activity log rehydrate failed: ${err instanceof Error ? err.message : String(err)}`);
            (0, sentry_1.captureException)(err, { operation: 'cue:hydrateActivityLogFromDb' });
        }
    }
}
exports.CueEngine = CueEngine;
function recordToRunResult(record, sessionNamesById) {
    let payload = {};
    if (record.payload) {
        try {
            const parsed = JSON.parse(record.payload);
            if (parsed && typeof parsed === 'object') {
                payload = parsed;
            }
        }
        catch {
            // Non-JSON or corrupt payload - leave empty rather than crash hydration.
        }
    }
    const startedAt = new Date(record.createdAt).toISOString();
    const endedAt = record.completedAt ? new Date(record.completedAt).toISOString() : '';
    const durationMs = record.completedAt ? Math.max(0, record.completedAt - record.createdAt) : 0;
    // Orphaned `running` rows survived an app crash - surface as failed so the
    // activity log doesn't paint them as zero-duration successes.
    const status = record.status === 'running' ? 'failed' : record.status;
    return {
        runId: record.id,
        sessionId: record.sessionId,
        sessionName: sessionNamesById.get(record.sessionId) ?? record.sessionId,
        subscriptionName: record.subscriptionName,
        event: {
            id: record.id,
            type: record.type,
            timestamp: startedAt,
            triggerName: record.triggerName,
            payload,
        },
        status,
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs,
        startedAt,
        endedAt,
    };
}
