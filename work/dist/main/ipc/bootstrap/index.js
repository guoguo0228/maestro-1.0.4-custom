"use strict";
/**
 * Single-entry orchestrator for all IPC handler registrations plus a handful
 * of inline wiring blocks (group-chat mention/session callbacks, the
 * coworking bridge startup, window-registry persistence).
 *
 * Extracted verbatim out of main/index.ts's setupIpcHandlers() (Phase 5
 * refactoring) - same call order preserved exactly, including the
 * currently-dead-but-present raw `mainWindow` field passed alongside
 * `getMainWindow` into registerAutorunHandlers/registerPlaybooksHandlers
 * (only the getter is ever read; do not "clean this up", it's tracked as a
 * separate follow-up).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupIpcHandlers = setupIpcHandlers;
const electron_1 = require("electron");
const handlers_1 = require("../handlers");
const { getSecurityRuntime } = require("../../security/runtime");
const stats_1 = require("../../stats");
const window_state_persistence_1 = require("../../window-state-persistence");
const coworking_server_paths_1 = require("../../coworking/coworking-server-paths");
const coworking_bridge_1 = require("../../coworking/coworking-bridge");
const pid_resolution_1 = require("../../coworking/pid-resolution");
const parsers_1 = require("../../parsers");
const storage_1 = require("../../storage");
const cue_executor_1 = require("../../cue/cue-executor");
const stores_1 = require("../../stores");
const ssh_remote_resolver_1 = require("../../utils/ssh-remote-resolver");
const tunnel_manager_1 = require("../../tunnel-manager");
const sentry_1 = require("../../utils/sentry");
const logger_1 = require("../../utils/logger");
const history_1 = require("../../../shared/history");
const group_chat_router_1 = require("../../group-chat/group-chat-router");
const session_mention_mapper_1 = require("./session-mention-mapper");
function setupIpcHandlers(deps) {
    const securityRuntime = getSecurityRuntime({
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        getSettingsStore: () => deps.settingsStore,
        getAgentConfigsStore: () => deps.agentConfigsStore,
        getSessionsStore: () => deps.sessionsStore,
    });
    securityRuntime.securityIpcHandlers.register(electron_1.ipcMain);
    // Settings, sessions, and groups persistence - extracted to src/main/ipc/handlers/persistence.ts
    // Web/Live handlers - extracted to src/main/ipc/handlers/web.ts
    (0, handlers_1.registerWebHandlers)({
        getWebServer: deps.getWebServer,
        setWebServer: deps.setWebServer,
        createWebServer: deps.createWebServer,
        settingsStore: deps.settingsStore,
    });
    // Web Login account management - desktop-only, the bridge refuses every
    // `webLogin:*` channel. See src/main/ipc/handlers/webLogin.ts.
    (0, handlers_1.registerWebLoginHandlers)();
    // Prompt Links (`maestro://run/<token>`) - desktop-only, the bridge refuses
    // every `promptLinks:*` channel. See src/main/ipc/handlers/promptLinks.ts.
    (0, handlers_1.registerPromptLinkHandlers)();
    // Git operations - extracted to src/main/ipc/handlers/git.ts
    (0, handlers_1.registerGitHandlers)({
        settingsStore: deps.settingsStore,
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentName: (agentId) => {
            const sessions = deps.sessionsStore.get('sessions', []);
            return sessions.find((s) => s.id === agentId)?.name;
        },
    });
    // Auto Run operations - extracted to src/main/ipc/handlers/autorun.ts
    (0, handlers_1.registerAutorunHandlers)({
        mainWindow: deps.getMainWindow(),
        getMainWindow: deps.getMainWindow,
        app: deps.app,
        settingsStore: deps.settingsStore,
    });
    // Playbook operations - extracted to src/main/ipc/handlers/playbooks.ts
    (0, handlers_1.registerPlaybooksHandlers)({
        mainWindow: deps.getMainWindow(),
        getMainWindow: deps.getMainWindow,
        app: deps.app,
    });
    // History operations - extracted to src/main/ipc/handlers/history.ts
    // Uses HistoryManager singleton for per-session storage
    (0, handlers_1.registerHistoryHandlers)({
        safeSend: deps.safeSend,
        emitPluginEvent: (event) => deps.getPluginEventBus()?.emit(event),
        getMaxEntries: () => (0, history_1.resolveHistoryEntryLimit)(deps.settingsStore.get('maxLogBuffer', history_1.MAX_ENTRIES_PER_SESSION)),
        getSshRemoteById: stores_1.getSshRemoteById,
        getSessionById: (id) => {
            const sessions = deps.sessionsStore.get('sessions', []).filter((s) => typeof s === 'object' && s !== null);
            return sessions.find((s) => s.id === id);
        },
    });
    // Director's Notes - unified history + synopsis generation
    (0, handlers_1.registerDirectorNotesHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        getMainWindow: deps.getMainWindow,
    });
    // Cross-agent @mention dispatch - streams a target agent's response back
    // into the source agent's transcript (Phase 03).
    (0, handlers_1.registerCrossAgentHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        sessionsStore: deps.sessionsStore,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
        sshStore: (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(deps.settingsStore),
        getCustomEnvVars: deps.getCustomEnvVarsForAgent,
        safeSend: deps.safeSend,
    });
    // Cue - event-driven automation engine
    (0, handlers_1.registerCueHandlers)({
        getCueEngine: deps.getCueEngine,
    });
    // Cue Backup - snapshot / restore .maestro/cue.yaml + prompts (Cue modal Backup tab)
    (0, handlers_1.registerCueBackupHandlers)({
        sessionsStore: deps.sessionsStore,
    });
    // Agent management operations - extracted to src/main/ipc/handlers/agents.ts
    (0, handlers_1.registerAgentsHandlers)({
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
        sessionsStore: deps.sessionsStore,
    });
    // Process management operations - extracted to src/main/ipc/handlers/process.ts
    (0, handlers_1.registerProcessHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
        getMainWindow: deps.getMainWindow,
        safeSend: deps.safeSend,
        sessionsStore: deps.sessionsStore,
        interactiveReplayController: deps.getInteractiveReplayController() ?? undefined,
        getCueProcesses: () => {
            // Always query the executor's active process map - processes may still be
            // running even if the engine has been disabled (in-flight runs complete
            // independently of engine state).
            const processList = (0, cue_executor_1.getCueProcessList)();
            if (processList.length === 0)
                return [];
            const activeRuns = deps.getCueEngine()?.getActiveRuns() ?? [];
            // Merge PID/command data from executor with metadata from run manager
            return processList.map((proc) => {
                const run = activeRuns.find((r) => r.runId === proc.runId);
                return {
                    ...proc,
                    sessionName: run?.sessionName ?? '',
                    subscriptionName: run?.subscriptionName ?? '',
                    eventType: run?.event.type ?? '',
                };
            });
        },
    });
    // Persistence operations - extracted to src/main/ipc/handlers/persistence.ts
    const persistenceHandlers = (0, handlers_1.registerPersistenceHandlers)({
        settingsStore: deps.settingsStore,
        sessionsStore: deps.sessionsStore,
        groupsStore: deps.groupsStore,
        getWebServer: deps.getWebServer,
        // Metadata-only session/agent lifecycle -> subscribed plugins. Null-safe:
        // the bus is created during plugin init and re-authorizes every delivery
        // against live grants, so this is a no-op when plugins are disabled.
        emitPluginEvent: (event) => deps.getPluginEventBus()?.emit(event),
        // Sessions are written behind a coalescing timer so a streaming turn can't
        // block the UI thread. Await it here so the handlers' boolean
        // acknowledgement keeps meaning "this revision reached disk".
        flushSessionWrites: stores_1.flushPendingSessionWrites,
    });
    // Wire the plugin focus verbs into the persistence layer's session.activated
    // dedupe so the two emit paths share one last-emitted id.
    deps.setNoteSessionActivated(persistenceHandlers.noteSessionActivated);
    // System operations - extracted to src/main/ipc/handlers/system.ts
    (0, handlers_1.registerSystemHandlers)({
        getMainWindow: deps.getMainWindow,
        app: deps.app,
        settingsStore: deps.settingsStore,
        tunnelManager: tunnel_manager_1.tunnelManager,
        getWebServer: deps.getWebServer,
        bootstrapStore: deps.bootstrapStore, // For iCloud/sync settings
    });
    // Claude Code sessions - extracted to src/main/ipc/handlers/claude.ts
    (0, handlers_1.registerClaudeHandlers)({
        claudeSessionOriginsStore: deps.claudeSessionOriginsStore,
        getMainWindow: deps.getMainWindow,
    });
    // Initialize output parsers for all agents (Codex, OpenCode, Claude Code)
    // This must be called before any agent output is processed
    (0, parsers_1.initializeOutputParsers)();
    // Initialize session storages and register generic agent sessions handlers
    // This provides the new window.maestro.agentSessions.* API
    // Pass the shared claudeSessionOriginsStore so session names/stars are consistent
    (0, storage_1.initializeSessionStorages)({ claudeSessionOriginsStore: deps.claudeSessionOriginsStore });
    (0, handlers_1.registerAgentSessionsHandlers)({
        getMainWindow: deps.getMainWindow,
        agentSessionOriginsStore: deps.agentSessionOriginsStore,
    });
    // Register Group Chat handlers
    (0, handlers_1.registerGroupChatHandlers)({
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        getCustomEnvVars: deps.getCustomEnvVarsForAgent,
        getAgentConfig: deps.getAgentConfigForAgent,
    });
    // Register Debug Package handlers
    (0, handlers_1.registerDebugHandlers)({
        getMainWindow: deps.getMainWindow,
        ...deps.debugPackageDeps,
    });
    // Register Spec Kit handlers (no dependencies needed)
    (0, handlers_1.registerSpeckitHandlers)();
    // Register OpenSpec handlers (no dependencies needed)
    (0, handlers_1.registerOpenSpecHandlers)();
    // Register BMAD handlers (no dependencies needed)
    (0, handlers_1.registerBmadHandlers)();
    // Register Core Prompts handlers (no dependencies needed)
    (0, handlers_1.registerPromptsHandlers)();
    // Register project Memory handlers (Claude Code per-project memory viewer)
    (0, handlers_1.registerMemoryHandlers)();
    // Register tab lifecycle handlers (renderer -> main tab-close notification)
    (0, handlers_1.registerTabsHandlers)();
    // Register Context Timeline capture handlers (per-agent turn history backfill).
    // The renderer calls these on every panel open and timeline clear, so leaving
    // them out makes `contextTimeline:*` reject with "No handler registered"
    // (MAESTRO-YV) and the panel silently starts empty after a reload.
    (0, handlers_1.registerContextTimelineHandlers)();
    // Register Pianola handlers (autonomous manager: rules, decisions, and the
    // supervised daemon). The supervisor is constructed during core-service init
    // above, so it is available here; guard anyway to keep types honest.
    const pianolaSupervisor = deps.getPianolaSupervisor();
    if (pianolaSupervisor) {
        (0, handlers_1.registerPianolaHandlers)({
            settingsStore: deps.settingsStore,
            supervisor: pianolaSupervisor,
        });
    }
    // Register Plugins handlers (community plugin subsystem, list-only in Phase 0).
    // The manager is constructed during core-service init above; guard for types.
    const pluginManager = deps.getPluginManager();
    const pluginAuthStore = deps.getPluginAuthStore();
    if (pluginManager && pluginAuthStore) {
        (0, handlers_1.registerPluginsHandlers)({
            settingsStore: deps.settingsStore,
            manager: pluginManager,
            sandboxHost: deps.getPluginSandboxHost() ?? undefined,
            authStore: pluginAuthStore,
            groupingRegistry: deps.getPluginGroupingRegistry() ?? undefined,
        });
    }
    // Register AgentRun control-plane handlers (neutral run/campaign ledger).
    (0, handlers_1.registerAgentRunHandlers)({
        getProcessManager: deps.getProcessManager,
        settingsStore: deps.settingsStore,
    });
    // Register Browser Session handlers (clear per-partition browsing data)
    (0, handlers_1.registerBrowserSessionHandlers)();
    // Register Coworking handlers + start the IPC bridge socket and refresh the bundled
    // MCP-server script. The bridge runs whenever Maestro is up; per-agent activation
    // is opt-in via Settings -> Encore Features -> Coworking Setup. Bridge startup is
    // non-fatal - feature degrades to "not available" until next launch.
    (0, handlers_1.registerCoworkingHandlers)({ getMainWindow: deps.getMainWindow });
    void (async () => {
        try {
            await (0, coworking_server_paths_1.ensureCoworkingServerScript)();
            await (0, coworking_bridge_1.startCoworkingBridge)({
                resolveSessionFromPid: (pid) => (0, pid_resolution_1.resolveSessionFromPidWalk)(pid, (candidate) => deps.getProcessManager()?.getSessionIdByPid(candidate) ?? null),
            });
        }
        catch (err) {
            // EADDRINUSE means another Maestro process already owns the bridge
            // socket/pipe for this userData slug. Bridge startup is deliberately
            // non-fatal (the feature degrades to "not available" until the next
            // launch), so a second instance losing the race is an expected
            // outcome rather than a defect worth reporting (MAESTRO-WH).
            const code = err?.code;
            if (code !== 'EADDRINUSE') {
                void (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
                    operation: 'startup:coworkingBridge',
                });
            }
            logger_1.logger.warn(`Failed to start coworking bridge: ${String(err)}`, 'Startup');
        }
    })();
    // Register multi-window handlers (windows:* channel surface). Registered here
    // because the running app wires handlers through setupIpcHandlers(), not
    // registerAllHandlers(). The registry and window manager are module-scope
    // instances; lazy getters resolve the live instance at call time.
    (0, handlers_1.registerWindowsHandlers)({
        getWindowRegistry: () => deps.windowRegistry,
        getWindowManager: () => deps.windowManager,
    });
    // Push registry ownership moves out to every window so each renderer's
    // WindowContext can refresh which agents it surfaces (and the Left Bar's
    // cross-window badges). The registry is a module-scope instance, so pass it
    // directly rather than through the handlers' lazy getter.
    (0, handlers_1.wireWindowRegistryBroadcast)(deps.windowRegistry);
    // Close a secondary window as soon as its last agent moves out - an empty
    // secondary shell can surface nothing (every agent is owned by some window),
    // so the agent-level move flow tidies it up automatically.
    (0, handlers_1.wireEmptySecondaryWindowAutoClose)(deps.windowRegistry);
    // Persist a window rename or a panel-collapse toggle as soon as it happens
    // (rather than only on quit), so both survive even an abrupt exit. A panel
    // toggle fires no window move/resize, so without this its saved value would go
    // stale. saveWindowState snapshots the whole live registry, so passing the
    // affected window's id is enough.
    deps.windowRegistry.onChange((change) => {
        if ((change.type === 'name-changed' || change.type === 'panel-changed') && change.windowId) {
            (0, window_state_persistence_1.saveWindowState)(deps.windowStateStore, deps.windowRegistry, change.windowId);
        }
    });
    // Record aggregate multi-window usage telemetry (secondary windows opened +
    // peak concurrent windows) as windows open. Gated on the user's
    // `statsCollectionEnabled` analytics setting; records nothing when off, and a
    // stats failure can never break window creation (see wireMultiWindowTelemetry).
    (0, stats_1.wireMultiWindowTelemetry)(deps.windowRegistry, { settingsStore: deps.settingsStore });
    // Register Context Merge handlers for session context transfer and grooming
    (0, handlers_1.registerContextHandlers)({
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        // Grooming reads the utility-agent selection at spawn time.
        settingsStore: deps.settingsStore,
    });
    // Register Marketplace handlers for fetching and importing playbooks
    (0, handlers_1.registerMarketplaceHandlers)({
        app: deps.app,
        settingsStore: deps.settingsStore,
        getMainWindow: deps.getMainWindow,
    });
    // Register Stats handlers for usage tracking
    (0, handlers_1.registerStatsHandlers)({
        settingsStore: deps.settingsStore,
    });
    // Register Cue Stats handlers for the Cue Dashboard aggregation query.
    // Pass `getCueEngine` so the handler can fall back to the live cue config
    // when persisted `pipeline_id` is null (legacy events / events recorded
    // before lineage tracking was enabled).
    (0, handlers_1.registerCueStatsHandlers)({
        settingsStore: deps.settingsStore,
        getCueEngine: deps.getCueEngine,
    });
    // Register Document Graph handlers for file watching
    (0, handlers_1.registerDocumentGraphHandlers)({
        getMainWindow: deps.getMainWindow,
        app: deps.app,
    });
    // Register SSH Remote handlers for managing SSH configurations
    (0, handlers_1.registerSshRemoteHandlers)({
        settingsStore: deps.settingsStore,
    });
    // Set up callback for group chat router to lookup sessions for auto-add @mentions
    (0, group_chat_router_1.setGetSessionsCallback)(() => (0, session_mention_mapper_1.mapSessionsForMentions)(deps.sessionsStore.get('sessions', []), stores_1.getSshRemoteById, deps.getProcessManager()));
    // Set up callback for group chat router to lookup custom env vars for agents
    (0, group_chat_router_1.setGetCustomEnvVarsCallback)(deps.getCustomEnvVarsForAgent);
    (0, group_chat_router_1.setGetAgentConfigCallback)(deps.getAgentConfigForAgent);
    // Set up callback for group chat router to get moderator conductor profile
    (0, group_chat_router_1.setGetModeratorSettingsCallback)(() => ({
        conductorProfile: deps.settingsStore.get('conductorProfile', '') || '',
    }));
    // Set up SSH store for group chat SSH remote execution support
    (0, group_chat_router_1.setSshStore)((0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(deps.settingsStore));
    // Set up callback for group chat to get custom shell path (for Windows PowerShell preference)
    // This is used by both group-chat-router.ts and group-chat-agent.ts via the shared config module
    const getCustomShellPathFn = () => deps.settingsStore.get('customShellPath', '');
    (0, group_chat_router_1.setGetCustomShellPathCallback)(getCustomShellPathFn);
    // Setup logger event forwarding to renderer
    (0, handlers_1.setupLoggerEventForwarding)(deps.getMainWindow);
    // Register filesystem handlers (wrapped with Maestro FS security guard)
    (0, handlers_1.registerFilesystemHandlers)({
        ipcMain: securityRuntime.fsGuard.wrapIpcMain(electron_1.ipcMain),
        securityRuntime,
    });
    // Parquet preview handlers. Registered HERE, not only in registerAllHandlers()
    // - that function is dead code, so a registration that lives solely there
    // never runs and every Parquet preview fails with no handler.
    (0, handlers_1.registerParquetHandlers)();
    // Codex `visualize` content references rendered inline in the transcript.
    (0, handlers_1.registerCodexVisualizationHandlers)();
    // System operations (dialog, fonts, shells, tunnel, devtools, updates, logger)
    // extracted to src/main/ipc/handlers/system.ts
    // Claude Code sessions - extracted to src/main/ipc/handlers/claude.ts
    // Agent Error Handling API - extracted to src/main/ipc/handlers/agent-error.ts
    (0, handlers_1.registerAgentErrorHandlers)();
    // Register notification handlers (extracted to handlers/notifications.ts)
    (0, handlers_1.registerNotificationHistoryHandlers)();
    (0, handlers_1.registerNotificationsHandlers)({
        getMainWindow: deps.getMainWindow,
        getWindowRegistry: () => deps.windowRegistry,
    });
    // Register attachments handlers (extracted to handlers/attachments.ts)
    (0, handlers_1.registerAttachmentsHandlers)({ app: deps.app });
    // Register leaderboard handlers (extracted to handlers/leaderboard.ts)
    (0, handlers_1.registerLeaderboardHandlers)({
        app: deps.app,
        settingsStore: deps.settingsStore,
    });
    // Register Symphony handlers for token donation / open source contributions
    (0, handlers_1.registerSymphonyHandlers)({
        app: deps.app,
        getMainWindow: deps.getMainWindow,
        sessionsStore: deps.sessionsStore,
        settingsStore: deps.settingsStore,
    });
    // Register tab naming handlers for automatic tab naming
    (0, handlers_1.registerTabNamingHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
    });
    // AI Command handlers (plain-English request -> one shell command line).
    // Same dependency shape as tab naming: both spawn a short-lived agent turn.
    (0, handlers_1.registerAiCommandHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
    });
    // Register WakaTime handlers (CLI check, API key validation)
    (0, handlers_1.registerWakatimeHandlers)(deps.wakatimeManager);
    // Register Maestro CLI handlers (status check + install/update)
    (0, handlers_1.registerMaestroCliHandlers)(deps.maestroCliManager);
    // Register feedback handlers (gh auth + feedback submission)
    (0, handlers_1.registerFeedbackHandlers)({
        getProcessManager: deps.getProcessManager,
        debugPackageDeps: deps.debugPackageDeps,
    });
}
