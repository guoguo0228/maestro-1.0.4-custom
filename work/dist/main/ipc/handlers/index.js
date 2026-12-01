"use strict";
/**
 * IPC Handler Registration Module
 *
 * This module consolidates all IPC handler registrations, extracted from the main index.ts
 * to improve code organization and maintainability.
 *
 * Each handler module exports a register function that sets up the relevant ipcMain.handle calls.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerMaestroCliHandlers = exports.registerFeedbackHandlers = exports.registerBrowserSessionHandlers = exports.registerCoworkingHandlers = exports.registerWakatimeHandlers = exports.registerPluginsHandlers = exports.registerPianolaHandlers = exports.registerCueBackupHandlers = exports.registerCueHandlers = exports.registerDirectorNotesHandlers = exports.registerAiCommandHandlers = exports.registerTabNamingHandlers = exports.registerAgentErrorHandlers = exports.registerSymphonyHandlers = exports.registerNotificationHistoryHandlers = exports.registerNotificationsHandlers = exports.registerLeaderboardHandlers = exports.registerPromptLinkHandlers = exports.registerWebLoginHandlers = exports.stopCliDiscoveryWatchdog = exports.startCliDiscoveryWatchdog = exports.ensureCliServer = exports.registerWebHandlers = exports.registerAttachmentsHandlers = exports.registerCodexVisualizationHandlers = exports.registerParquetHandlers = exports.registerFilesystemHandlers = exports.registerSshRemoteHandlers = exports.registerDocumentGraphHandlers = exports.registerCueStatsHandlers = exports.registerStatsHandlers = exports.registerMarketplaceHandlers = exports.registerContextHandlers = exports.registerBmadHandlers = exports.registerOpenSpecHandlers = exports.registerSpeckitHandlers = exports.registerDebugHandlers = exports.registerCrossAgentHandlers = exports.registerGroupChatHandlers = exports.registerAgentSessionsHandlers = exports.registerClaudeHandlers = exports.setupLoggerEventForwarding = exports.registerSystemHandlers = exports.registerPersistenceHandlers = exports.registerProcessHandlers = exports.registerAgentsHandlers = exports.registerHistoryHandlers = exports.registerPlaybooksHandlers = exports.registerAutorunHandlers = exports.registerGitHandlers = void 0;
exports.wireEmptySecondaryWindowAutoClose = exports.wireWindowRegistryBroadcast = exports.registerWindowsHandlers = exports.registerAgentRunHandlers = exports.registerContextTimelineHandlers = exports.registerTabsHandlers = exports.registerMemoryHandlers = exports.registerPromptsHandlers = void 0;
exports.registerAllHandlers = registerAllHandlers;
const electron_1 = require("electron");
const { getSecurityRuntime } = require("../../security/runtime");
const git_1 = require("./git");
Object.defineProperty(exports, "registerGitHandlers", { enumerable: true, get: function () { return git_1.registerGitHandlers; } });
const autorun_1 = require("./autorun");
Object.defineProperty(exports, "registerAutorunHandlers", { enumerable: true, get: function () { return autorun_1.registerAutorunHandlers; } });
const playbooks_1 = require("./playbooks");
Object.defineProperty(exports, "registerPlaybooksHandlers", { enumerable: true, get: function () { return playbooks_1.registerPlaybooksHandlers; } });
const history_1 = require("./history");
Object.defineProperty(exports, "registerHistoryHandlers", { enumerable: true, get: function () { return history_1.registerHistoryHandlers; } });
const agents_1 = require("./agents");
Object.defineProperty(exports, "registerAgentsHandlers", { enumerable: true, get: function () { return agents_1.registerAgentsHandlers; } });
const process_1 = require("./process");
Object.defineProperty(exports, "registerProcessHandlers", { enumerable: true, get: function () { return process_1.registerProcessHandlers; } });
const persistence_1 = require("./persistence");
Object.defineProperty(exports, "registerPersistenceHandlers", { enumerable: true, get: function () { return persistence_1.registerPersistenceHandlers; } });
const system_1 = require("./system");
Object.defineProperty(exports, "registerSystemHandlers", { enumerable: true, get: function () { return system_1.registerSystemHandlers; } });
Object.defineProperty(exports, "setupLoggerEventForwarding", { enumerable: true, get: function () { return system_1.setupLoggerEventForwarding; } });
const claude_1 = require("./claude");
Object.defineProperty(exports, "registerClaudeHandlers", { enumerable: true, get: function () { return claude_1.registerClaudeHandlers; } });
const agentSessions_1 = require("./agentSessions");
Object.defineProperty(exports, "registerAgentSessionsHandlers", { enumerable: true, get: function () { return agentSessions_1.registerAgentSessionsHandlers; } });
const groupChat_1 = require("./groupChat");
Object.defineProperty(exports, "registerGroupChatHandlers", { enumerable: true, get: function () { return groupChat_1.registerGroupChatHandlers; } });
const debug_1 = require("./debug");
Object.defineProperty(exports, "registerDebugHandlers", { enumerable: true, get: function () { return debug_1.registerDebugHandlers; } });
const speckit_1 = require("./speckit");
Object.defineProperty(exports, "registerSpeckitHandlers", { enumerable: true, get: function () { return speckit_1.registerSpeckitHandlers; } });
const openspec_1 = require("./openspec");
Object.defineProperty(exports, "registerOpenSpecHandlers", { enumerable: true, get: function () { return openspec_1.registerOpenSpecHandlers; } });
const bmad_1 = require("./bmad");
Object.defineProperty(exports, "registerBmadHandlers", { enumerable: true, get: function () { return bmad_1.registerBmadHandlers; } });
const context_1 = require("./context");
Object.defineProperty(exports, "registerContextHandlers", { enumerable: true, get: function () { return context_1.registerContextHandlers; } });
const marketplace_1 = require("./marketplace");
Object.defineProperty(exports, "registerMarketplaceHandlers", { enumerable: true, get: function () { return marketplace_1.registerMarketplaceHandlers; } });
const stats_1 = require("./stats");
Object.defineProperty(exports, "registerStatsHandlers", { enumerable: true, get: function () { return stats_1.registerStatsHandlers; } });
const cue_stats_1 = require("./cue-stats");
Object.defineProperty(exports, "registerCueStatsHandlers", { enumerable: true, get: function () { return cue_stats_1.registerCueStatsHandlers; } });
const cue_stats_query_1 = require("../../cue/stats/cue-stats-query");
const documentGraph_1 = require("./documentGraph");
Object.defineProperty(exports, "registerDocumentGraphHandlers", { enumerable: true, get: function () { return documentGraph_1.registerDocumentGraphHandlers; } });
const ssh_remote_1 = require("./ssh-remote");
Object.defineProperty(exports, "registerSshRemoteHandlers", { enumerable: true, get: function () { return ssh_remote_1.registerSshRemoteHandlers; } });
const filesystem_1 = require("./filesystem");
Object.defineProperty(exports, "registerFilesystemHandlers", { enumerable: true, get: function () { return filesystem_1.registerFilesystemHandlers; } });
const parquet_1 = require("./parquet");
Object.defineProperty(exports, "registerParquetHandlers", { enumerable: true, get: function () { return parquet_1.registerParquetHandlers; } });
const codexVisualization_1 = require("./codexVisualization");
Object.defineProperty(exports, "registerCodexVisualizationHandlers", { enumerable: true, get: function () { return codexVisualization_1.registerCodexVisualizationHandlers; } });
const attachments_1 = require("./attachments");
Object.defineProperty(exports, "registerAttachmentsHandlers", { enumerable: true, get: function () { return attachments_1.registerAttachmentsHandlers; } });
const web_1 = require("./web");
Object.defineProperty(exports, "registerWebHandlers", { enumerable: true, get: function () { return web_1.registerWebHandlers; } });
Object.defineProperty(exports, "ensureCliServer", { enumerable: true, get: function () { return web_1.ensureCliServer; } });
Object.defineProperty(exports, "startCliDiscoveryWatchdog", { enumerable: true, get: function () { return web_1.startCliDiscoveryWatchdog; } });
Object.defineProperty(exports, "stopCliDiscoveryWatchdog", { enumerable: true, get: function () { return web_1.stopCliDiscoveryWatchdog; } });
const webLogin_1 = require("./webLogin");
Object.defineProperty(exports, "registerWebLoginHandlers", { enumerable: true, get: function () { return webLogin_1.registerWebLoginHandlers; } });
const promptLinks_1 = require("./promptLinks");
Object.defineProperty(exports, "registerPromptLinkHandlers", { enumerable: true, get: function () { return promptLinks_1.registerPromptLinkHandlers; } });
const leaderboard_1 = require("./leaderboard");
Object.defineProperty(exports, "registerLeaderboardHandlers", { enumerable: true, get: function () { return leaderboard_1.registerLeaderboardHandlers; } });
const notification_history_1 = require("./notification-history");
Object.defineProperty(exports, "registerNotificationHistoryHandlers", { enumerable: true, get: function () { return notification_history_1.registerNotificationHistoryHandlers; } });
const notifications_1 = require("./notifications");
Object.defineProperty(exports, "registerNotificationsHandlers", { enumerable: true, get: function () { return notifications_1.registerNotificationsHandlers; } });
const symphony_1 = require("./symphony");
Object.defineProperty(exports, "registerSymphonyHandlers", { enumerable: true, get: function () { return symphony_1.registerSymphonyHandlers; } });
const agent_error_1 = require("./agent-error");
Object.defineProperty(exports, "registerAgentErrorHandlers", { enumerable: true, get: function () { return agent_error_1.registerAgentErrorHandlers; } });
const tabNaming_1 = require("./tabNaming");
Object.defineProperty(exports, "registerTabNamingHandlers", { enumerable: true, get: function () { return tabNaming_1.registerTabNamingHandlers; } });
const aiCommand_1 = require("./aiCommand");
Object.defineProperty(exports, "registerAiCommandHandlers", { enumerable: true, get: function () { return aiCommand_1.registerAiCommandHandlers; } });
const director_notes_1 = require("./director-notes");
Object.defineProperty(exports, "registerDirectorNotesHandlers", { enumerable: true, get: function () { return director_notes_1.registerDirectorNotesHandlers; } });
const cross_agent_1 = require("./cross-agent");
Object.defineProperty(exports, "registerCrossAgentHandlers", { enumerable: true, get: function () { return cross_agent_1.registerCrossAgentHandlers; } });
const cue_1 = require("./cue");
Object.defineProperty(exports, "registerCueHandlers", { enumerable: true, get: function () { return cue_1.registerCueHandlers; } });
const cue_backup_1 = require("./cue-backup");
Object.defineProperty(exports, "registerCueBackupHandlers", { enumerable: true, get: function () { return cue_backup_1.registerCueBackupHandlers; } });
const pianola_1 = require("./pianola");
Object.defineProperty(exports, "registerPianolaHandlers", { enumerable: true, get: function () { return pianola_1.registerPianolaHandlers; } });
const plugins_1 = require("./plugins");
Object.defineProperty(exports, "registerPluginsHandlers", { enumerable: true, get: function () { return plugins_1.registerPluginsHandlers; } });
const wakatime_1 = require("./wakatime");
Object.defineProperty(exports, "registerWakatimeHandlers", { enumerable: true, get: function () { return wakatime_1.registerWakatimeHandlers; } });
const coworking_1 = require("./coworking");
Object.defineProperty(exports, "registerCoworkingHandlers", { enumerable: true, get: function () { return coworking_1.registerCoworkingHandlers; } });
const browser_session_1 = require("./browser-session");
Object.defineProperty(exports, "registerBrowserSessionHandlers", { enumerable: true, get: function () { return browser_session_1.registerBrowserSessionHandlers; } });
const feedback_1 = require("./feedback");
Object.defineProperty(exports, "registerFeedbackHandlers", { enumerable: true, get: function () { return feedback_1.registerFeedbackHandlers; } });
const maestro_cli_1 = require("./maestro-cli");
Object.defineProperty(exports, "registerMaestroCliHandlers", { enumerable: true, get: function () { return maestro_cli_1.registerMaestroCliHandlers; } });
const prompts_1 = require("./prompts");
Object.defineProperty(exports, "registerPromptsHandlers", { enumerable: true, get: function () { return prompts_1.registerPromptsHandlers; } });
const memory_1 = require("./memory");
Object.defineProperty(exports, "registerMemoryHandlers", { enumerable: true, get: function () { return memory_1.registerMemoryHandlers; } });
const tabs_1 = require("./tabs");
Object.defineProperty(exports, "registerTabsHandlers", { enumerable: true, get: function () { return tabs_1.registerTabsHandlers; } });
const context_timeline_1 = require("./context-timeline");
Object.defineProperty(exports, "registerContextTimelineHandlers", { enumerable: true, get: function () { return context_timeline_1.registerContextTimelineHandlers; } });
const agent_run_1 = require("./agent-run");
Object.defineProperty(exports, "registerAgentRunHandlers", { enumerable: true, get: function () { return agent_run_1.registerAgentRunHandlers; } });
const windows_1 = require("./windows");
Object.defineProperty(exports, "registerWindowsHandlers", { enumerable: true, get: function () { return windows_1.registerWindowsHandlers; } });
Object.defineProperty(exports, "wireWindowRegistryBroadcast", { enumerable: true, get: function () { return windows_1.wireWindowRegistryBroadcast; } });
Object.defineProperty(exports, "wireEmptySecondaryWindowAutoClose", { enumerable: true, get: function () { return windows_1.wireEmptySecondaryWindowAutoClose; } });
const safe_send_1 = require("../../utils/safe-send");
const getters_1 = require("../../stores/getters");
const history_2 = require("../../../shared/history");
/**
 * Register all IPC handlers.
 * Call this once during app initialization.
 *
 * Note: registerWebHandlers is NOT called here because it requires access to
 * module-level webServer state with getter/setter functions for proper lifecycle
 * management (create, start, stop). The web handlers are registered separately
 * in main/index.ts where the webServer variable is defined.
 */
function registerAllHandlers(deps) {
    const securityRuntime = getSecurityRuntime({
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        getSettingsStore: () => deps.settingsStore,
        getAgentConfigsStore: () => deps.agentConfigsStore,
        getSessionsStore: () => deps.sessionsStore,
    });
    securityRuntime.securityIpcHandlers.register(electron_1.ipcMain);
    (0, git_1.registerGitHandlers)({
        settingsStore: deps.settingsStore,
        getMainWindow: deps.getMainWindow,
    });
    (0, autorun_1.registerAutorunHandlers)(deps);
    (0, playbooks_1.registerPlaybooksHandlers)(deps);
    const readSessionRecords = () => deps.sessionsStore.get('sessions', []).filter((s) => typeof s === 'object' && s !== null);
    (0, history_1.registerHistoryHandlers)({
        safeSend: (0, safe_send_1.createSafeSend)(() => electron_1.BrowserWindow.getAllWindows()),
        getMaxEntries: () => deps.settingsStore.get('maxLogBuffer', history_2.MAX_ENTRIES_PER_SESSION),
        getSshRemoteById: getters_1.getSshRemoteById,
        getSessionById: (id) => readSessionRecords().find((s) => s.id === id),
        getAllSessions: readSessionRecords,
        getCueHistoryEntries: cue_stats_query_1.getCueHistoryEntries,
        getCueHistoryGroups: cue_stats_query_1.getCueHistoryGroups,
        getCueHistoryGroupRuns: cue_stats_query_1.getCueHistoryGroupRuns,
        getCueHistoryBuckets: cue_stats_query_1.getCueHistoryBuckets,
        getCueHistoryFingerprint: cue_stats_query_1.getCueHistoryFingerprint,
    });
    (0, agents_1.registerAgentsHandlers)({
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
    });
    (0, process_1.registerProcessHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
        getMainWindow: deps.getMainWindow,
        safeSend: (0, safe_send_1.createSafeSend)(() => electron_1.BrowserWindow.getAllWindows()),
        sessionsStore: deps.sessionsStore,
    });
    (0, persistence_1.registerPersistenceHandlers)({
        settingsStore: deps.settingsStore,
        sessionsStore: deps.sessionsStore,
        groupsStore: deps.groupsStore,
        getWebServer: deps.getWebServer,
        flushSessionWrites: deps.flushSessionWrites,
    });
    (0, system_1.registerSystemHandlers)({
        getMainWindow: deps.getMainWindow,
        app: deps.app,
        settingsStore: deps.settingsStore,
        tunnelManager: deps.tunnelManager,
        getWebServer: deps.getWebServer,
    });
    (0, claude_1.registerClaudeHandlers)({
        claudeSessionOriginsStore: deps.claudeSessionOriginsStore,
        getMainWindow: deps.getMainWindow,
    });
    (0, groupChat_1.registerGroupChatHandlers)({
        getMainWindow: deps.getMainWindow,
        // ProcessManager is structurally compatible with the group chat's IProcessManager interface
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
    });
    (0, debug_1.registerDebugHandlers)({
        getMainWindow: deps.getMainWindow,
        getAgentDetector: deps.getAgentDetector,
        getProcessManager: deps.getProcessManager,
        getWebServer: deps.getWebServer,
        settingsStore: deps.settingsStore,
        sessionsStore: deps.sessionsStore,
        groupsStore: deps.groupsStore,
        // bootstrapStore is optional - not available in HandlerDependencies
    });
    // Register spec-kit handlers (no dependencies needed)
    (0, speckit_1.registerSpeckitHandlers)();
    // Register OpenSpec handlers (no dependencies needed)
    (0, openspec_1.registerOpenSpecHandlers)();
    // Register BMAD handlers (no dependencies needed)
    (0, bmad_1.registerBmadHandlers)();
    (0, context_1.registerContextHandlers)({
        getMainWindow: deps.getMainWindow,
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
    });
    // Register marketplace handlers
    (0, marketplace_1.registerMarketplaceHandlers)({
        app: deps.app,
    });
    // Register stats handlers for usage tracking
    (0, stats_1.registerStatsHandlers)({
        settingsStore: deps.settingsStore,
    });
    // Register Cue Stats handlers for the Cue Dashboard aggregation query
    (0, cue_stats_1.registerCueStatsHandlers)({
        settingsStore: deps.settingsStore,
    });
    // Register document graph handlers for file watching
    (0, documentGraph_1.registerDocumentGraphHandlers)({
        getMainWindow: deps.getMainWindow,
        app: deps.app,
    });
    // Register SSH remote handlers
    (0, ssh_remote_1.registerSshRemoteHandlers)({
        settingsStore: deps.settingsStore,
    });
    // Register filesystem handlers (wrapped with Maestro FS security guard)
    (0, filesystem_1.registerFilesystemHandlers)({
        ipcMain: securityRuntime.fsGuard.wrapIpcMain(electron_1.ipcMain),
        securityRuntime,
    });
    (0, parquet_1.registerParquetHandlers)();
    // Register attachments handlers
    (0, attachments_1.registerAttachmentsHandlers)({
        app: deps.app,
    });
    // Register leaderboard handlers
    (0, leaderboard_1.registerLeaderboardHandlers)({
        app: deps.app,
        settingsStore: deps.settingsStore,
    });
    (0, notification_history_1.registerNotificationHistoryHandlers)();
    // Register notification handlers (OS notifications and TTS). The window
    // registry getter lets a notification click focus the window that owns the
    // completing agent rather than always the primary window (multi-window).
    (0, notifications_1.registerNotificationsHandlers)({
        getMainWindow: deps.getMainWindow,
        getWindowRegistry: deps.getWindowRegistry,
    });
    // Register Symphony handlers for token donation / open source contributions
    (0, symphony_1.registerSymphonyHandlers)({
        app: deps.app,
        getMainWindow: deps.getMainWindow,
        sessionsStore: deps.sessionsStore,
        settingsStore: deps.settingsStore,
    });
    // Register agent error handlers (error state management)
    (0, agent_error_1.registerAgentErrorHandlers)();
    // Register tab naming handlers for automatic tab naming
    (0, tabNaming_1.registerTabNamingHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        settingsStore: deps.settingsStore,
    });
    // Register Director's Notes handlers (unified history + synopsis)
    (0, director_notes_1.registerDirectorNotesHandlers)({
        getProcessManager: deps.getProcessManager,
        getAgentDetector: deps.getAgentDetector,
        agentConfigsStore: deps.agentConfigsStore,
        getMainWindow: deps.getMainWindow,
        getCueHistoryEntries: cue_stats_query_1.getCueHistoryEntries,
        getCueHistoryBuckets: cue_stats_query_1.getCueHistoryBuckets,
        getCueHistoryFingerprint: cue_stats_query_1.getCueHistoryFingerprint,
    });
    // Register Feedback handlers (gh auth + feedback submission)
    (0, feedback_1.registerFeedbackHandlers)({
        getProcessManager: deps.getProcessManager,
    });
    // Register Cue Backup handlers (Cue modal Backup tab)
    (0, cue_backup_1.registerCueBackupHandlers)({
        sessionsStore: deps.sessionsStore,
    });
    // Register Core Prompts handlers (no dependencies needed)
    (0, prompts_1.registerPromptsHandlers)();
    // Register project Memory handlers (Claude Code per-project memory viewer)
    (0, memory_1.registerMemoryHandlers)();
    // Register tab lifecycle handlers (renderer -> main tab-close notification)
    (0, tabs_1.registerTabsHandlers)();
    // Register Context Timeline capture handlers (per-agent turn history backfill)
    (0, context_timeline_1.registerContextTimelineHandlers)();
    // Register AgentRun control-plane handlers (neutral run/campaign ledger)
    (0, agent_run_1.registerAgentRunHandlers)({
        getProcessManager: deps.getProcessManager,
        settingsStore: deps.settingsStore,
    });
    // Register Coworking handlers (per-agent MCP installer + terminal registry sync)
    (0, coworking_1.registerCoworkingHandlers)({ getMainWindow: deps.getMainWindow });
    // Register Browser Session handlers (clear per-partition browsing data)
    (0, browser_session_1.registerBrowserSessionHandlers)();
    // Register multi-window handlers (windows:* channel surface). The registry
    // and window manager are injected in main/index.ts at app-ready; default to
    // null getters so the handlers compile and report "not initialized" until
    // that wiring lands.
    (0, windows_1.registerWindowsHandlers)({
        getWindowRegistry: deps.getWindowRegistry ?? (() => null),
        getWindowManager: deps.getWindowManager ?? (() => null),
    });
    // Setup logger event forwarding to renderer
    (0, system_1.setupLoggerEventForwarding)(deps.getMainWindow);
}
