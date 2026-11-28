"use strict";
/**
 * Electron Preload Script
 *
 * This script runs in the renderer process before any web content is loaded.
 * It exposes a safe subset of Electron and Node.js APIs to the renderer via contextBridge.
 *
 * All APIs are organized in modular files within this directory for maintainability.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTabNamingApi = exports.createSymphonyApi = exports.createAgentsApi = exports.createParquetApi = exports.createFsApi = exports.createGitApi = exports.createFeedbackApi = exports.createProcessApi = exports.createAttachmentsApi = exports.createLeaderboardApi = exports.createNotificationApi = exports.createCueStatsApi = exports.createStatsApi = exports.createCrossAgentApi = exports.createGroupChatApi = exports.createDocumentGraphApi = exports.createDebugApi = exports.createMarketplaceApi = exports.createPlaybooksApi = exports.createAutorunApi = exports.createBmadApi = exports.createOpenspecApi = exports.createSpeckitApi = exports.createCliApi = exports.createHistoryApi = exports.createTempfileApi = exports.createAgentSessionsApi = exports.createClaudeApi = exports.createLoggerApi = exports.createSshRemoteApi = exports.createAppApi = exports.createUpdatesApi = exports.createPowerApi = exports.createDevtoolsApi = exports.createSyncApi = exports.createTunnelApi = exports.createShellApi = exports.createShellsApi = exports.createFontsApi = exports.createDialogApi = exports.createPromptLinksApi = exports.createWebLoginApi = exports.createLiveApi = exports.createWebserverApi = exports.createWebApi = exports.createContextApi = exports.createAgentErrorApi = exports.createGroupsApi = exports.createSessionsApi = exports.createSettingsApi = void 0;
exports.createCodexVisualizationApi = exports.createImagesApi = exports.createWindowsApi = exports.createBrowserSessionApi = exports.createCoworkingApi = exports.createAgentRunApi = exports.createMemoryApi = exports.createPromptsApi = exports.createMaestroCliApi = exports.createWakatimeApi = exports.createPluginsApi = exports.createPianolaApi = exports.createCueBackupApi = exports.createCueApi = exports.createDirectorNotesApi = void 0;
const electron_1 = require("electron");
// Import all factory functions for contextBridge exposure
const settings_1 = require("./settings");
Object.defineProperty(exports, "createSettingsApi", { enumerable: true, get: function () { return settings_1.createSettingsApi; } });
Object.defineProperty(exports, "createSessionsApi", { enumerable: true, get: function () { return settings_1.createSessionsApi; } });
Object.defineProperty(exports, "createGroupsApi", { enumerable: true, get: function () { return settings_1.createGroupsApi; } });
Object.defineProperty(exports, "createAgentErrorApi", { enumerable: true, get: function () { return settings_1.createAgentErrorApi; } });
const context_1 = require("./context");
Object.defineProperty(exports, "createContextApi", { enumerable: true, get: function () { return context_1.createContextApi; } });
const web_1 = require("./web");
Object.defineProperty(exports, "createWebApi", { enumerable: true, get: function () { return web_1.createWebApi; } });
Object.defineProperty(exports, "createWebserverApi", { enumerable: true, get: function () { return web_1.createWebserverApi; } });
Object.defineProperty(exports, "createLiveApi", { enumerable: true, get: function () { return web_1.createLiveApi; } });
const webLogin_1 = require("./webLogin");
Object.defineProperty(exports, "createWebLoginApi", { enumerable: true, get: function () { return webLogin_1.createWebLoginApi; } });
const promptLinks_1 = require("./promptLinks");
Object.defineProperty(exports, "createPromptLinksApi", { enumerable: true, get: function () { return promptLinks_1.createPromptLinksApi; } });
const system_1 = require("./system");
Object.defineProperty(exports, "createDialogApi", { enumerable: true, get: function () { return system_1.createDialogApi; } });
Object.defineProperty(exports, "createFontsApi", { enumerable: true, get: function () { return system_1.createFontsApi; } });
Object.defineProperty(exports, "createShellsApi", { enumerable: true, get: function () { return system_1.createShellsApi; } });
Object.defineProperty(exports, "createShellApi", { enumerable: true, get: function () { return system_1.createShellApi; } });
Object.defineProperty(exports, "createTunnelApi", { enumerable: true, get: function () { return system_1.createTunnelApi; } });
Object.defineProperty(exports, "createSyncApi", { enumerable: true, get: function () { return system_1.createSyncApi; } });
Object.defineProperty(exports, "createDevtoolsApi", { enumerable: true, get: function () { return system_1.createDevtoolsApi; } });
Object.defineProperty(exports, "createPowerApi", { enumerable: true, get: function () { return system_1.createPowerApi; } });
Object.defineProperty(exports, "createUpdatesApi", { enumerable: true, get: function () { return system_1.createUpdatesApi; } });
Object.defineProperty(exports, "createAppApi", { enumerable: true, get: function () { return system_1.createAppApi; } });
const sshRemote_1 = require("./sshRemote");
Object.defineProperty(exports, "createSshRemoteApi", { enumerable: true, get: function () { return sshRemote_1.createSshRemoteApi; } });
const logger_1 = require("./logger");
Object.defineProperty(exports, "createLoggerApi", { enumerable: true, get: function () { return logger_1.createLoggerApi; } });
const sessions_1 = require("./sessions");
Object.defineProperty(exports, "createClaudeApi", { enumerable: true, get: function () { return sessions_1.createClaudeApi; } });
Object.defineProperty(exports, "createAgentSessionsApi", { enumerable: true, get: function () { return sessions_1.createAgentSessionsApi; } });
const files_1 = require("./files");
Object.defineProperty(exports, "createTempfileApi", { enumerable: true, get: function () { return files_1.createTempfileApi; } });
Object.defineProperty(exports, "createHistoryApi", { enumerable: true, get: function () { return files_1.createHistoryApi; } });
Object.defineProperty(exports, "createCliApi", { enumerable: true, get: function () { return files_1.createCliApi; } });
const commands_1 = require("./commands");
Object.defineProperty(exports, "createSpeckitApi", { enumerable: true, get: function () { return commands_1.createSpeckitApi; } });
Object.defineProperty(exports, "createOpenspecApi", { enumerable: true, get: function () { return commands_1.createOpenspecApi; } });
Object.defineProperty(exports, "createBmadApi", { enumerable: true, get: function () { return commands_1.createBmadApi; } });
const autorun_1 = require("./autorun");
Object.defineProperty(exports, "createAutorunApi", { enumerable: true, get: function () { return autorun_1.createAutorunApi; } });
Object.defineProperty(exports, "createPlaybooksApi", { enumerable: true, get: function () { return autorun_1.createPlaybooksApi; } });
Object.defineProperty(exports, "createMarketplaceApi", { enumerable: true, get: function () { return autorun_1.createMarketplaceApi; } });
const debug_1 = require("./debug");
Object.defineProperty(exports, "createDebugApi", { enumerable: true, get: function () { return debug_1.createDebugApi; } });
Object.defineProperty(exports, "createDocumentGraphApi", { enumerable: true, get: function () { return debug_1.createDocumentGraphApi; } });
const groupChat_1 = require("./groupChat");
Object.defineProperty(exports, "createGroupChatApi", { enumerable: true, get: function () { return groupChat_1.createGroupChatApi; } });
const crossAgent_1 = require("./crossAgent");
Object.defineProperty(exports, "createCrossAgentApi", { enumerable: true, get: function () { return crossAgent_1.createCrossAgentApi; } });
const stats_1 = require("./stats");
Object.defineProperty(exports, "createStatsApi", { enumerable: true, get: function () { return stats_1.createStatsApi; } });
const cueStats_1 = require("./cueStats");
Object.defineProperty(exports, "createCueStatsApi", { enumerable: true, get: function () { return cueStats_1.createCueStatsApi; } });
const notifications_1 = require("./notifications");
Object.defineProperty(exports, "createNotificationApi", { enumerable: true, get: function () { return notifications_1.createNotificationApi; } });
const leaderboard_1 = require("./leaderboard");
Object.defineProperty(exports, "createLeaderboardApi", { enumerable: true, get: function () { return leaderboard_1.createLeaderboardApi; } });
const attachments_1 = require("./attachments");
Object.defineProperty(exports, "createAttachmentsApi", { enumerable: true, get: function () { return attachments_1.createAttachmentsApi; } });
const process_1 = require("./process");
Object.defineProperty(exports, "createProcessApi", { enumerable: true, get: function () { return process_1.createProcessApi; } });
const git_1 = require("./git");
Object.defineProperty(exports, "createGitApi", { enumerable: true, get: function () { return git_1.createGitApi; } });
const feedback_1 = require("./feedback");
Object.defineProperty(exports, "createFeedbackApi", { enumerable: true, get: function () { return feedback_1.createFeedbackApi; } });
const fs_1 = require("./fs");
Object.defineProperty(exports, "createFsApi", { enumerable: true, get: function () { return fs_1.createFsApi; } });
const parquet_1 = require("./parquet");
Object.defineProperty(exports, "createParquetApi", { enumerable: true, get: function () { return parquet_1.createParquetApi; } });
const agents_1 = require("./agents");
Object.defineProperty(exports, "createAgentsApi", { enumerable: true, get: function () { return agents_1.createAgentsApi; } });
const symphony_1 = require("./symphony");
Object.defineProperty(exports, "createSymphonyApi", { enumerable: true, get: function () { return symphony_1.createSymphonyApi; } });
const tabNaming_1 = require("./tabNaming");
Object.defineProperty(exports, "createTabNamingApi", { enumerable: true, get: function () { return tabNaming_1.createTabNamingApi; } });
const tabs_1 = require("./tabs");
const aiCommand_1 = require("./aiCommand");
const directorNotes_1 = require("./directorNotes");
Object.defineProperty(exports, "createDirectorNotesApi", { enumerable: true, get: function () { return directorNotes_1.createDirectorNotesApi; } });
const cue_1 = require("./cue");
Object.defineProperty(exports, "createCueApi", { enumerable: true, get: function () { return cue_1.createCueApi; } });
const cueBackup_1 = require("./cueBackup");
Object.defineProperty(exports, "createCueBackupApi", { enumerable: true, get: function () { return cueBackup_1.createCueBackupApi; } });
const pianola_1 = require("./pianola");
Object.defineProperty(exports, "createPianolaApi", { enumerable: true, get: function () { return pianola_1.createPianolaApi; } });
const plugins_1 = require("./plugins");
Object.defineProperty(exports, "createPluginsApi", { enumerable: true, get: function () { return plugins_1.createPluginsApi; } });
const wakatime_1 = require("./wakatime");
Object.defineProperty(exports, "createWakatimeApi", { enumerable: true, get: function () { return wakatime_1.createWakatimeApi; } });
const maestroCli_1 = require("./maestroCli");
Object.defineProperty(exports, "createMaestroCliApi", { enumerable: true, get: function () { return maestroCli_1.createMaestroCliApi; } });
const prompts_1 = require("./prompts");
Object.defineProperty(exports, "createPromptsApi", { enumerable: true, get: function () { return prompts_1.createPromptsApi; } });
const memory_1 = require("./memory");
Object.defineProperty(exports, "createMemoryApi", { enumerable: true, get: function () { return memory_1.createMemoryApi; } });
const contextTimeline_1 = require("./contextTimeline");
const agentRun_1 = require("./agentRun");
Object.defineProperty(exports, "createAgentRunApi", { enumerable: true, get: function () { return agentRun_1.createAgentRunApi; } });
const coworking_1 = require("./coworking");
Object.defineProperty(exports, "createCoworkingApi", { enumerable: true, get: function () { return coworking_1.createCoworkingApi; } });
const browserSession_1 = require("./browserSession");
Object.defineProperty(exports, "createBrowserSessionApi", { enumerable: true, get: function () { return browserSession_1.createBrowserSessionApi; } });
const windows_1 = require("./windows");
Object.defineProperty(exports, "createWindowsApi", { enumerable: true, get: function () { return windows_1.createWindowsApi; } });
const images_1 = require("./images");
Object.defineProperty(exports, "createImagesApi", { enumerable: true, get: function () { return images_1.createImagesApi; } });
const codexVisualization_1 = require("./codexVisualization");
Object.defineProperty(exports, "createCodexVisualizationApi", { enumerable: true, get: function () { return codexVisualization_1.createCodexVisualizationApi; } });
const maestro_cli_1 = require("../../shared/maestro-cli");
/**
 * The real on-disk maestro-cli.js path, handed in by the main process via an
 * additionalArguments flag (a sandboxed preload can't resolve it from fs).
 * Exposed as `window.maestro.maestroCliPath` so the shared template resolver
 * can point `{{MAESTRO_CLI_PATH}}` at a file that actually exists (dev vs
 * packaged). Null when the main process couldn't find a bundled CLI.
 */
const resolvedMaestroCliPath = process.argv
    .find((a) => a.startsWith(maestro_cli_1.MAESTRO_CLI_PATH_ARG_PREFIX))
    ?.slice(maestro_cli_1.MAESTRO_CLI_PATH_ARG_PREFIX.length) ?? null;
// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
electron_1.contextBridge.exposeInMainWorld('maestro', {
    // Settings API
    settings: (0, settings_1.createSettingsApi)(),
    // Sessions persistence API
    sessions: (0, settings_1.createSessionsApi)(),
    // Groups persistence API
    groups: (0, settings_1.createGroupsApi)(),
    // Process/Session API
    process: (0, process_1.createProcessApi)(),
    feedback: (0, feedback_1.createFeedbackApi)(),
    // Agent Error Handling API
    agentError: (0, settings_1.createAgentErrorApi)(),
    // Context Merge API
    context: (0, context_1.createContextApi)(),
    // Web interface API
    web: (0, web_1.createWebApi)(),
    // Git API
    git: (0, git_1.createGitApi)(),
    // File System API
    fs: (0, fs_1.createFsApi)(),
    parquet: (0, parquet_1.createParquetApi)(),
    // Web Server API
    webserver: (0, web_1.createWebserverApi)(),
    // Live Session API
    live: (0, web_1.createLiveApi)(),
    // Web Login API (accounts for the web interface - desktop-only)
    webLogin: (0, webLogin_1.createWebLoginApi)(),
    // Prompt Links API (maestro://run/<token> - desktop-only)
    promptLinks: (0, promptLinks_1.createPromptLinksApi)(),
    // Agent API
    agents: (0, agents_1.createAgentsApi)(),
    // Dialog API
    dialog: (0, system_1.createDialogApi)(),
    // Font API
    fonts: (0, system_1.createFontsApi)(),
    // Shells API (terminal shells)
    shells: (0, system_1.createShellsApi)(),
    // Shell API
    shell: (0, system_1.createShellApi)(),
    // Tunnel API (Cloudflare)
    tunnel: (0, system_1.createTunnelApi)(),
    // SSH Remote API
    sshRemote: (0, sshRemote_1.createSshRemoteApi)(),
    // Sync API
    sync: (0, system_1.createSyncApi)(),
    // DevTools API
    devtools: (0, system_1.createDevtoolsApi)(),
    // Power Management API
    power: (0, system_1.createPowerApi)(),
    // Updates API
    updates: (0, system_1.createUpdatesApi)(),
    // Logger API
    logger: (0, logger_1.createLoggerApi)(),
    // Claude Code sessions API (DEPRECATED)
    claude: (0, sessions_1.createClaudeApi)(),
    // Agent Sessions API (preferred)
    agentSessions: (0, sessions_1.createAgentSessionsApi)(),
    // Temp file API
    tempfile: (0, files_1.createTempfileApi)(),
    // History API
    history: (0, files_1.createHistoryApi)(),
    // CLI activity API
    cli: (0, files_1.createCliApi)(),
    // Spec Kit API
    speckit: (0, commands_1.createSpeckitApi)(),
    // OpenSpec API
    openspec: (0, commands_1.createOpenspecApi)(),
    // BMAD API
    bmad: (0, commands_1.createBmadApi)(),
    // Notification API
    notification: (0, notifications_1.createNotificationApi)(),
    // Attachments API
    attachments: (0, attachments_1.createAttachmentsApi)(),
    // Auto Run API
    autorun: (0, autorun_1.createAutorunApi)(),
    // Playbooks API
    playbooks: (0, autorun_1.createPlaybooksApi)(),
    // Marketplace API
    marketplace: (0, autorun_1.createMarketplaceApi)(),
    // Debug Package API
    debug: (0, debug_1.createDebugApi)(),
    // Document Graph API
    documentGraph: (0, debug_1.createDocumentGraphApi)(),
    // Group Chat API
    groupChat: (0, groupChat_1.createGroupChatApi)(),
    // Cross-Agent Dispatch API (@mentions)
    crossAgent: (0, crossAgent_1.createCrossAgentApi)(),
    // App lifecycle API
    app: (0, system_1.createAppApi)(),
    // Synchronous platform string - process.platform never changes at runtime
    platform: process.platform,
    // Resolved on-disk maestro-cli.js path (dev vs packaged), or null. Used by
    // the shared template resolver for `{{MAESTRO_CLI_PATH}}`.
    maestroCliPath: resolvedMaestroCliPath,
    // Stats API
    stats: (0, stats_1.createStatsApi)(),
    // Cue Stats API (Cue Dashboard aggregation query)
    cueStats: (0, cueStats_1.createCueStatsApi)(),
    // Leaderboard API
    leaderboard: (0, leaderboard_1.createLeaderboardApi)(),
    // Symphony API (token donations / open source contributions)
    symphony: (0, symphony_1.createSymphonyApi)(),
    // Tab Naming API (automatic tab name generation)
    tabNaming: (0, tabNaming_1.createTabNamingApi)(),
    // Tab lifecycle API (renderer -> main tab-close notification)
    tabs: (0, tabs_1.createTabsApi)(),
    // AI Command API (plain-English request -> one shell command line)
    aiCommand: (0, aiCommand_1.createAiCommandApi)(),
    // Director's Notes API (unified history + synopsis)
    directorNotes: (0, directorNotes_1.createDirectorNotesApi)(),
    // Cue API (event-driven automation)
    cue: (0, cue_1.createCueApi)(),
    // Cue Backup API (Cue modal Backup tab - snapshot/restore cue.yaml + prompts)
    cueBackup: (0, cueBackup_1.createCueBackupApi)(),
    // Pianola API (autonomous manager: rules + decision log)
    pianola: (0, pianola_1.createPianolaApi)(),
    // Plugins API (community plugin subsystem: list/toggle/install/uninstall)
    plugins: (0, plugins_1.createPluginsApi)(),
    // WakaTime API (CLI check, API key validation)
    wakatime: (0, wakatime_1.createWakatimeApi)(),
    // Maestro CLI API (status + install/update)
    maestroCli: (0, maestroCli_1.createMaestroCliApi)(),
    // Core Prompts API (view, edit, reset system prompts)
    prompts: (0, prompts_1.createPromptsApi)(),
    // Agent memory API (Memory Viewer: Claude Code per project, Codex per account)
    memory: (0, memory_1.createMemoryApi)(),
    // Context Timeline capture log (backfills the per-agent turn history)
    contextTimeline: (0, contextTimeline_1.createContextTimelineApi)(),
    // AgentRun control-plane API (neutral run/campaign ledger)
    agentRun: (0, agentRun_1.createAgentRunApi)(),
    // Coworking API (per-agent MCP installer + terminal registry sync)
    coworking: (0, coworking_1.createCoworkingApi)(),
    // Browser Session API (clear per-partition browsing data)
    browserSession: (0, browserSession_1.createBrowserSessionApi)(),
    // Multi-window API (window.maestro.windows.* - enumerate/create/move windows)
    windows: (0, windows_1.createWindowsApi)(),
    // Session Images API (resolve maestro-image:// refs back to data URLs)
    images: (0, images_1.createImagesApi)(),
    // Codex `visualize` content references rendered inline
    codexVisualization: (0, codexVisualization_1.createCodexVisualizationApi)(),
});
