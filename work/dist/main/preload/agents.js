"use strict";
/**
 * Preload API for agent management
 *
 * Provides the window.maestro.agents namespace for:
 * - Detecting available agents (Claude Code, Codex, OpenCode, etc.)
 * - Managing agent configurations and custom paths
 * - Getting agent capabilities
 * - Discovering slash commands and models
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAgentsApi = createAgentsApi;
const electron_1 = require("electron");
const agentCapabilities_1 = require("../../shared/agentCapabilities");
const agentModelsRefresh_1 = require("../../shared/agentModelsRefresh");
/**
 * Creates the agents API object for preload exposure
 */
function createAgentsApi() {
    return {
        /**
         * Detect available agents
         */
        detect: (sshRemoteId) => electron_1.ipcRenderer.invoke('agents:detect', sshRemoteId),
        /**
         * Refresh agent detection (optionally for a specific agent)
         */
        refresh: (agentId, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:refresh', agentId, sshRemoteId),
        /**
         * Get a specific agent's configuration.
         * When sshRemoteId is provided, detects the agent on the remote host
         * instead of locally (with a 10s timeout).
         */
        get: (agentId, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:get', agentId, sshRemoteId),
        /**
         * Get an agent's capabilities
         */
        getCapabilities: (agentId) => electron_1.ipcRenderer.invoke('agents:getCapabilities', agentId),
        /**
         * Get capabilities for every known agent type in one round trip.
         * Used to prime the renderer capability cache at startup so background
         * work (CLI dispatch) is not judged against an empty cache.
         */
        getAllCapabilities: () => electron_1.ipcRenderer.invoke('agents:getAllCapabilities'),
        /**
         * Get an agent's full configuration
         */
        getConfig: (agentId) => electron_1.ipcRenderer.invoke('agents:getConfig', agentId),
        /**
         * Set an agent's configuration
         */
        setConfig: (agentId, config) => electron_1.ipcRenderer.invoke('agents:setConfig', agentId, config),
        /**
         * Get a specific configuration value for an agent
         */
        getConfigValue: (agentId, key) => electron_1.ipcRenderer.invoke('agents:getConfigValue', agentId, key),
        /**
         * Set a specific configuration value for an agent
         */
        setConfigValue: (agentId, key, value) => electron_1.ipcRenderer.invoke('agents:setConfigValue', agentId, key, value),
        /**
         * Set a custom path for an agent
         */
        setCustomPath: (agentId, customPath) => electron_1.ipcRenderer.invoke('agents:setCustomPath', agentId, customPath),
        /**
         * Get the custom path for an agent
         */
        getCustomPath: (agentId) => electron_1.ipcRenderer.invoke('agents:getCustomPath', agentId),
        /**
         * Get all custom paths for all agents
         */
        getAllCustomPaths: () => electron_1.ipcRenderer.invoke('agents:getAllCustomPaths'),
        /**
         * Set custom CLI arguments that are appended to all agent invocations
         */
        setCustomArgs: (agentId, customArgs) => electron_1.ipcRenderer.invoke('agents:setCustomArgs', agentId, customArgs),
        /**
         * Get custom CLI arguments for an agent
         */
        getCustomArgs: (agentId) => electron_1.ipcRenderer.invoke('agents:getCustomArgs', agentId),
        /**
         * Get all custom arguments for all agents
         */
        getAllCustomArgs: () => electron_1.ipcRenderer.invoke('agents:getAllCustomArgs'),
        /**
         * Set custom environment variables that are passed to all agent invocations
         */
        setCustomEnvVars: (agentId, customEnvVars) => electron_1.ipcRenderer.invoke('agents:setCustomEnvVars', agentId, customEnvVars),
        /**
         * Get custom environment variables for an agent
         */
        getCustomEnvVars: (agentId) => electron_1.ipcRenderer.invoke('agents:getCustomEnvVars', agentId),
        /**
         * Get all custom environment variables for all agents
         */
        getAllCustomEnvVars: () => electron_1.ipcRenderer.invoke('agents:getAllCustomEnvVars'),
        /**
         * Return locally configured Claude and Codex account paths without
         * enumerating provider directories on disk.
         */
        getKnownAuthDirs: () => electron_1.ipcRenderer.invoke('agents:getKnownAuthDirs'),
        /**
         * Return env-var NAMES the user has already set, per provider and
         * globally, for the name suggestions in the env-var editors. Values are
         * deliberately left behind: several of them are credentials.
         */
        getKnownEnvVarKeys: () => electron_1.ipcRenderer.invoke('agents:getKnownEnvVarKeys'),
        /**
         * Discover available models for agents that support model selection
         * (e.g., OpenCode with Ollama)
         */
        getModels: (agentId, forceRefresh, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:getModels', agentId, forceRefresh, sshRemoteId),
        getAntigravityModelCatalog: (forceRefresh = false, sshRemoteId) => electron_1.ipcRenderer.invoke("agents:getAntigravityModelCatalog", forceRefresh, sshRemoteId),
        getModelCapabilities: (agentId, customPath, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:getModelCapabilities', agentId, customPath, sshRemoteId),
        /**
         * Subscribe to forced model discoveries from ANY surface (Settings, a
         * picker's refresh button, `maestro-cli models --refresh`). The payload
         * carries the fresh list. Returns an unsubscribe fn.
         */
        onModelsRefreshed: (callback) => {
            const handler = (_, payload) => callback(payload);
            electron_1.ipcRenderer.on(agentModelsRefresh_1.MODELS_REFRESHED_CHANNEL, handler);
            return () => electron_1.ipcRenderer.removeListener(agentModelsRefresh_1.MODELS_REFRESHED_CHANNEL, handler);
        },
        /**
         * Discover available values for a dynamic select config option
         */
        getConfigOptions: (agentId, optionKey, forceRefresh) => electron_1.ipcRenderer.invoke('agents:getConfigOptions', agentId, optionKey, forceRefresh),
        /**
         * Discover available slash commands for an agent.
         * Returns objects with name, optional prompt (OpenCode custom commands),
         * and optional description (Claude Code skill frontmatter).
         */
        discoverSlashCommands: (agentId, cwd, customPath, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:discoverSlashCommands', agentId, cwd, customPath, sshRemoteId),
        /**
         * Get the persisted capability snapshot for an agent in a given
         * environment (local or per-SSH-remote). Returns null when no
         * snapshot exists yet - callers should fall back to detect().
         */
        getSnapshot: (agentId, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:getSnapshot', agentId, sshRemoteId),
        /** Read every persisted snapshot - used to hydrate the renderer at startup. */
        getAllSnapshots: () => electron_1.ipcRenderer.invoke('agents:getAllSnapshots'),
        /**
         * Clear an agent's snapshot and re-run detection. Resolves with the
         * post-detection snapshot (or null when nothing was written, e.g.
         * the terminal agent or an unknown id).
         */
        reprobe: (agentId, sshRemoteId) => electron_1.ipcRenderer.invoke('agents:reprobe', agentId, sshRemoteId),
        /**
         * Subscribe to live snapshot mutations. Returns an unsubscribe fn.
         * The renderer mirror calls this once at startup and updates state
         * in place - no polling needed.
         */
        onSnapshotUpdated: (callback) => {
            const handler = (_, payload) => callback(payload);
            electron_1.ipcRenderer.on(agentCapabilities_1.SNAPSHOT_UPDATED_CHANNEL, handler);
            return () => electron_1.ipcRenderer.removeListener(agentCapabilities_1.SNAPSHOT_UPDATED_CHANNEL, handler);
        },
        /**
         * Resolve the auto-detected maestro-p binary path bundled with the app.
         * Returns null when no bundled script is present (typical for dev builds
         * without an `npm run build` artifact).
         */
        getMaestroPDetectedPath: () => electron_1.ipcRenderer.invoke('agents:getMaestroPDetectedPath'),
        /**
         * Whether `maestro-p` is on the PATH of an SSH remote (used to disable the
         * TUI token-source option when the remote can't run it). Returns a fresh
         * cached result or probes on demand; `null` when it can't be determined.
         * Pass `force` to bypass the cache and re-probe immediately (Refresh button).
         */
        getRemoteMaestroPAvailable: (sshRemoteId, force) => electron_1.ipcRenderer.invoke('agents:getRemoteMaestroPAvailable', sshRemoteId, force),
        /**
         * Fetch the live Claude plan usage snapshot map keyed by canonical
         * `CLAUDE_CONFIG_DIR`. Used by the renderer-side claudeUsageStore to
         * mirror main-process state for the mode badge and Usage Dashboard.
         */
        getClaudeUsageSnapshots: () => electron_1.ipcRenderer.invoke('agents:getClaudeUsageSnapshots'),
        /**
         * Discover local Claude account keys that can be sampled for quota status.
         */
        getClaudeUsageAccountKeys: () => electron_1.ipcRenderer.invoke('agents:getClaudeUsageAccountKeys'),
        /**
         * Best-effort epoch-ms estimate of when a paused agent's provider limit
         * window reopens (Claude only - undefined for other providers). Used by
         * auto-resume to schedule the next probe; callers treat it as advisory.
         */
        getLimitResetAt: (agentId, claudeConfigDir) => electron_1.ipcRenderer.invoke('agents:getLimitResetAt', agentId, claudeConfigDir),
        /**
         * Fetch sanitized Codex quota snapshots keyed by canonical CODEX_HOME.
         * Main owns auth.json reads and quota endpoint calls.
         */
        getCodexUsageSnapshots: () => electron_1.ipcRenderer.invoke('agents:getCodexUsageSnapshots'),
        /**
         * Discover local CODEX_HOME account keys that can be sampled for quota status.
         */
        getCodexUsageAccountKeys: () => electron_1.ipcRenderer.invoke('agents:getCodexUsageAccountKeys'),
        /**
         * READ: every rate-limit reset credit one Codex account holds.
         *
         * The COUNT already rides `getCodexUsageSnapshots()`, so call this only
         * when a surface renders the list itself - it is one request per account.
         */
        getCodexResetCredits: (codexHome) => electron_1.ipcRenderer.invoke('agents:getCodexResetCredits', codexHome),
        /**
         * WRITE: redeem one reset credit, reopening that account's consumed usage
         * windows immediately.
         *
         * Irreversible and finite. Pass a stable `idempotencyKey` when the caller
         * may retry, so a retried redemption cannot spend a second credit; omitted,
         * main mints one for this single attempt. Main re-samples the account's
         * quota afterwards, so callers should refresh the usage store on success.
         */
        consumeCodexResetCredit: (codexHome, creditId, idempotencyKey) => electron_1.ipcRenderer.invoke('agents:consumeCodexResetCredit', codexHome, creditId, idempotencyKey),
        /**
         * Trigger a fresh `runStartupUsageSampling()` pass on main so every known
         * `CLAUDE_CONFIG_DIR` account re-samples `maestro-p --status` and the
         * snapshot store is rewritten. The dashboard / settings refresh button
         * calls this and then pulls the updated map back into the renderer
         * mirror via `claudeUsageStore.refresh()`.
         */
        refreshClaudeUsageSnapshots: () => electron_1.ipcRenderer.invoke('claude:usage:refresh-all'),
        /**
         * Trigger a fresh Codex quota sampling pass on main, then let renderer
         * stores pull the sanitized snapshot map.
         */
        refreshCodexUsageSnapshots: () => electron_1.ipcRenderer.invoke('codex:usage:refresh-all'),
    };
}
