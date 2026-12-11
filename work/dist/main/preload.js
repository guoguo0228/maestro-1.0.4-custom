"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main/preload/index.ts
var index_exports = {};
__export(index_exports, {
  createAgentErrorApi: () => createAgentErrorApi,
  createAgentRunApi: () => createAgentRunApi,
  createAgentSessionsApi: () => createAgentSessionsApi,
  createAgentsApi: () => createAgentsApi,
  createAppApi: () => createAppApi,
  createAttachmentsApi: () => createAttachmentsApi,
  createAutorunApi: () => createAutorunApi,
  createBmadApi: () => createBmadApi,
  createBrowserSessionApi: () => createBrowserSessionApi,
  createClaudeApi: () => createClaudeApi,
  createCliApi: () => createCliApi,
  createCodexVisualizationApi: () => createCodexVisualizationApi,
  createContextApi: () => createContextApi,
  createCoworkingApi: () => createCoworkingApi,
  createCrossAgentApi: () => createCrossAgentApi,
  createCueApi: () => createCueApi,
  createCueBackupApi: () => createCueBackupApi,
  createCueStatsApi: () => createCueStatsApi,
  createDebugApi: () => createDebugApi,
  createDevtoolsApi: () => createDevtoolsApi,
  createDialogApi: () => createDialogApi,
  createDirectorNotesApi: () => createDirectorNotesApi,
  createDocumentGraphApi: () => createDocumentGraphApi,
  createFeedbackApi: () => createFeedbackApi,
  createFontsApi: () => createFontsApi,
  createFsApi: () => createFsApi,
  createGitApi: () => createGitApi,
  createGroupChatApi: () => createGroupChatApi,
  createGroupsApi: () => createGroupsApi,
  createHistoryApi: () => createHistoryApi,
  createImagesApi: () => createImagesApi,
  createLeaderboardApi: () => createLeaderboardApi,
  createLiveApi: () => createLiveApi,
  createLoggerApi: () => createLoggerApi,
  createMaestroCliApi: () => createMaestroCliApi,
  createMarketplaceApi: () => createMarketplaceApi,
  createMemoryApi: () => createMemoryApi,
  createNotificationApi: () => createNotificationApi,
  createOpenspecApi: () => createOpenspecApi,
  createParquetApi: () => createParquetApi,
  createPianolaApi: () => createPianolaApi,
  createPlaybooksApi: () => createPlaybooksApi,
  createPluginsApi: () => createPluginsApi,
  createPowerApi: () => createPowerApi,
  createProcessApi: () => createProcessApi,
  createPromptLinksApi: () => createPromptLinksApi,
  createPromptsApi: () => createPromptsApi,
  createSessionsApi: () => createSessionsApi,
  createSettingsApi: () => createSettingsApi,
  createShellApi: () => createShellApi,
  createShellsApi: () => createShellsApi,
  createSpeckitApi: () => createSpeckitApi,
  createSshRemoteApi: () => createSshRemoteApi,
  createStatsApi: () => createStatsApi,
  createSymphonyApi: () => createSymphonyApi,
  createSyncApi: () => createSyncApi,
  createTabNamingApi: () => createTabNamingApi,
  createTempfileApi: () => createTempfileApi,
  createTunnelApi: () => createTunnelApi,
  createUpdatesApi: () => createUpdatesApi,
  createWakatimeApi: () => createWakatimeApi,
  createWebApi: () => createWebApi,
  createWebLoginApi: () => createWebLoginApi,
  createWebserverApi: () => createWebserverApi,
  createWindowsApi: () => createWindowsApi
});
module.exports = __toCommonJS(index_exports);
var import_electron65 = require("electron");

// src/main/preload/settings.ts
var import_electron = require("electron");
function createSettingsApi() {
  return {
    get: (key) => import_electron.ipcRenderer.invoke("settings:get", key),
    set: (key, value) => import_electron.ipcRenderer.invoke("settings:set", key, value),
    getAll: () => import_electron.ipcRenderer.invoke("settings:getAll"),
    /** Listen for external settings file changes (e.g., from maestro-cli) */
    onExternalChange: (handler) => {
      const wrappedHandler = () => handler();
      import_electron.ipcRenderer.on("settings:externalChange", wrappedHandler);
      return () => import_electron.ipcRenderer.removeListener("settings:externalChange", wrappedHandler);
    }
  };
}
function createSessionsApi() {
  return {
    getAll: () => import_electron.ipcRenderer.invoke("sessions:getAll"),
    getBootstrap: () => import_electron.ipcRenderer.invoke("sessions:getBootstrap"),
    getDeferredContent: (sessionId, tabId, includeCommands) => import_electron.ipcRenderer.invoke("sessions:getDeferredContent", sessionId, tabId, includeCommands),
    setAll: (sessions) => import_electron.ipcRenderer.invoke("sessions:setAll", sessions),
    /**
     * Incremental persistence: merge `updates` into the stored sessions and
     * remove any whose id is in `removeIds`. Preferred over `setAll` for
     * debounced flushes - avoids cloning + serializing the entire sessions
     * tree on every change.
     */
    setMany: (updates, removeIds = []) => import_electron.ipcRenderer.invoke("sessions:setMany", updates, removeIds),
    getActiveSessionId: () => import_electron.ipcRenderer.invoke("sessions:getActiveSessionId"),
    setActiveSessionId: (id) => import_electron.ipcRenderer.invoke("sessions:setActiveSessionId", id),
    /**
     * Listen for main-side focus requests (plugin `sessions.focus` verb). The
     * main store write alone is invisible to the live renderer store, so the
     * renderer must apply the jump itself through the canonical helpers.
     */
    onFocusRequest: (handler) => {
      const wrappedHandler = (_, payload) => handler(payload);
      import_electron.ipcRenderer.on("sessions:focus-request", wrappedHandler);
      return () => import_electron.ipcRenderer.removeListener("sessions:focus-request", wrappedHandler);
    },
    /**
     * Listen for agents another client added or closed. Desktop windows and
     * web-desktop clients each hold their own session tree and flush it to the
     * same store, so without this push a client only learns what the others did
     * by reloading - and its stale copy resurrects agents they closed.
     */
    onLifecycleSync: (handler) => {
      const wrappedHandler = (_, payload) => handler(payload);
      import_electron.ipcRenderer.on("sessions:lifecycleSync", wrappedHandler);
      return () => import_electron.ipcRenderer.removeListener("sessions:lifecycleSync", wrappedHandler);
    }
  };
}
function createGroupsApi() {
  return {
    getAll: () => import_electron.ipcRenderer.invoke("groups:getAll"),
    setAll: (groups) => import_electron.ipcRenderer.invoke("groups:setAll", groups)
  };
}
function createAgentErrorApi() {
  return {
    clearError: (sessionId) => import_electron.ipcRenderer.invoke("agent:clearError", sessionId),
    retryAfterError: (sessionId, options) => import_electron.ipcRenderer.invoke("agent:retryAfterError", sessionId, options)
  };
}

// src/main/preload/context.ts
var import_electron2 = require("electron");
function createContextApi() {
  return {
    // Get context from a stored agent session
    getStoredSession: (agentId, projectRoot, sessionId) => import_electron2.ipcRenderer.invoke("context:getStoredSession", agentId, projectRoot, sessionId),
    // Single-call grooming (recommended) - spawns batch process and returns response
    groomContext: (projectRoot, agentType, prompt, options) => import_electron2.ipcRenderer.invoke("context:groomContext", projectRoot, agentType, prompt, options),
    // Cancel all active grooming sessions
    cancelGrooming: () => import_electron2.ipcRenderer.invoke("context:cancelGrooming")
  };
}

// src/main/preload/web.ts
var import_electron3 = require("electron");
function createWebApi() {
  return {
    // Atomically reserve one agent before a renderer starts an Auto Run. Main
    // owns the claim so simultaneous desktop/browser starts cannot both win.
    claimAutoRunStart: (sessionId) => import_electron3.ipcRenderer.invoke("web:claimAutoRunStart", sessionId),
    releaseAutoRunStartClaim: (sessionId) => import_electron3.ipcRenderer.invoke("web:releaseAutoRunStartClaim", sessionId),
    // Create a tab in the Electron renderer, which owns canonical tab state.
    requestNewTab: (sessionId, background = false) => import_electron3.ipcRenderer.invoke("web:requestNewTab", sessionId, background),
    requestCloseTab: (sessionId, tabId) => import_electron3.ipcRenderer.invoke("web:requestCloseTab", sessionId, tabId),
    // Broadcast user input to web clients (for keeping web interface in sync)
    broadcastUserInput: (sessionId, command, inputMode) => import_electron3.ipcRenderer.invoke("web:broadcastUserInput", sessionId, command, inputMode),
    // Broadcast AutoRun state to web clients (for showing task progress on mobile)
    broadcastAutoRunState: (sessionId, state) => import_electron3.ipcRenderer.invoke("web:broadcastAutoRunState", sessionId, state),
    // Broadcast tab changes to web clients (for tab sync)
    broadcastTabsChange: (sessionId, aiTabs, activeTabId, activeTabChanged = false) => import_electron3.ipcRenderer.invoke(
      "web:broadcastTabsChange",
      sessionId,
      aiTabs,
      activeTabId,
      activeTabChanged
    ),
    // Broadcast session state change to web clients (for real-time busy/idle updates)
    broadcastSessionState: (sessionId, state, additionalData) => import_electron3.ipcRenderer.invoke("web:broadcastSessionState", sessionId, state, additionalData)
  };
}
function createWebserverApi() {
  return {
    getUrl: () => import_electron3.ipcRenderer.invoke("webserver:getUrl"),
    getConnectedClients: () => import_electron3.ipcRenderer.invoke("webserver:getConnectedClients")
  };
}
function createLiveApi() {
  return {
    toggle: (sessionId, agentSessionId) => import_electron3.ipcRenderer.invoke("live:toggle", sessionId, agentSessionId),
    getStatus: (sessionId) => import_electron3.ipcRenderer.invoke("live:getStatus", sessionId),
    getDashboardUrl: () => import_electron3.ipcRenderer.invoke("live:getDashboardUrl"),
    getLiveSessions: () => import_electron3.ipcRenderer.invoke("live:getLiveSessions"),
    broadcastActiveSession: (sessionId) => import_electron3.ipcRenderer.invoke("live:broadcastActiveSession", sessionId),
    disableAll: () => import_electron3.ipcRenderer.invoke("live:disableAll"),
    startServer: () => import_electron3.ipcRenderer.invoke("live:startServer"),
    stopServer: () => import_electron3.ipcRenderer.invoke("live:stopServer"),
    persistCurrentToken: () => import_electron3.ipcRenderer.invoke("live:persistCurrentToken"),
    // Fires when the machine moves between networks and the LAN address in
    // the URL/QR code goes stale. The server stays up; only the address to
    // display changed.
    onUrlChanged: (handler) => {
      const wrappedHandler = (_event, data) => handler(data);
      import_electron3.ipcRenderer.on("live:urlChanged", wrappedHandler);
      return () => import_electron3.ipcRenderer.removeListener("live:urlChanged", wrappedHandler);
    },
    clearPersistentToken: () => import_electron3.ipcRenderer.invoke("live:clearPersistentToken"),
    // Fires whenever main starts or stops the web interface or the tunnel,
    // whoever asked (the LIVE panel or `maestro-cli live`), so every window's
    // panel follows the real state.
    onStateChanged: (handler) => {
      const wrappedHandler = (_event, state) => handler(state);
      import_electron3.ipcRenderer.on("live:stateChanged", wrappedHandler);
      return () => import_electron3.ipcRenderer.removeListener("live:stateChanged", wrappedHandler);
    }
  };
}

// src/main/preload/webLogin.ts
var import_electron4 = require("electron");
function createWebLoginApi() {
  return {
    listUsers: () => import_electron4.ipcRenderer.invoke("webLogin:listUsers"),
    createUser: (input) => import_electron4.ipcRenderer.invoke("webLogin:createUser", input),
    setPassword: (id, password) => import_electron4.ipcRenderer.invoke("webLogin:setPassword", id, password),
    setDisplayName: (id, displayName) => import_electron4.ipcRenderer.invoke("webLogin:setDisplayName", id, displayName),
    setDisabled: (id, disabled) => import_electron4.ipcRenderer.invoke("webLogin:setDisabled", id, disabled),
    deleteUser: (id) => import_electron4.ipcRenderer.invoke("webLogin:deleteUser", id)
  };
}

// src/main/preload/promptLinks.ts
var import_electron5 = require("electron");
function createPromptLinksApi() {
  return {
    list: () => import_electron5.ipcRenderer.invoke("promptLinks:list"),
    create: (input) => import_electron5.ipcRenderer.invoke("promptLinks:create", input),
    revoke: (id) => import_electron5.ipcRenderer.invoke("promptLinks:revoke", id),
    rendererReady: () => import_electron5.ipcRenderer.invoke("promptLinks:rendererReady")
  };
}

// src/main/preload/system.ts
var import_electron6 = require("electron");
function createDialogApi() {
  return {
    selectFolder: () => import_electron6.ipcRenderer.invoke("dialog:selectFolder"),
    saveFile: (options) => import_electron6.ipcRenderer.invoke("dialog:saveFile", options)
  };
}
function createFontsApi() {
  return {
    detect: () => import_electron6.ipcRenderer.invoke("fonts:detect")
  };
}
function createShellsApi() {
  return {
    detect: () => import_electron6.ipcRenderer.invoke("shells:detect")
  };
}
function createShellApi() {
  return {
    openExternal: (url) => import_electron6.ipcRenderer.invoke("shell:openExternal", url),
    openPath: (itemPath) => import_electron6.ipcRenderer.invoke("shell:openPath", itemPath),
    trashItem: (itemPath) => import_electron6.ipcRenderer.invoke("shell:trashItem", itemPath),
    showItemInFolder: (itemPath) => import_electron6.ipcRenderer.invoke("shell:showItemInFolder", itemPath),
    copyTextToClipboard: (text) => import_electron6.ipcRenderer.invoke("clipboard:writeText", text),
    copyImageToClipboard: (dataUrl) => import_electron6.ipcRenderer.invoke("clipboard:writeImage", dataUrl),
    readImageFromClipboard: () => import_electron6.ipcRenderer.invoke("clipboard:readImage"),
    /**
     * Screenshot this window as a PNG data URL. `rect` (CSS pixels, relative
     * to the viewport) limits the shot to one region. Resolves to null when
     * there is nothing to capture.
     */
    capturePage: (rect) => import_electron6.ipcRenderer.invoke("window:capturePage", rect)
  };
}
function createTunnelApi() {
  return {
    isCloudflaredInstalled: () => import_electron6.ipcRenderer.invoke("tunnel:isCloudflaredInstalled"),
    start: () => import_electron6.ipcRenderer.invoke("tunnel:start"),
    stop: () => import_electron6.ipcRenderer.invoke("tunnel:stop"),
    getStatus: () => import_electron6.ipcRenderer.invoke("tunnel:getStatus")
  };
}
function createSyncApi() {
  return {
    getDefaultPath: () => import_electron6.ipcRenderer.invoke("sync:getDefaultPath"),
    getSettings: () => import_electron6.ipcRenderer.invoke("sync:getSettings"),
    getCurrentStoragePath: () => import_electron6.ipcRenderer.invoke("sync:getCurrentStoragePath"),
    selectSyncFolder: () => import_electron6.ipcRenderer.invoke("sync:selectSyncFolder"),
    setCustomPath: (customPath) => import_electron6.ipcRenderer.invoke("sync:setCustomPath", customPath)
  };
}
function createDevtoolsApi() {
  return {
    open: () => import_electron6.ipcRenderer.invoke("devtools:open"),
    close: () => import_electron6.ipcRenderer.invoke("devtools:close"),
    toggle: () => import_electron6.ipcRenderer.invoke("devtools:toggle")
  };
}
function createPowerApi() {
  return {
    setEnabled: (enabled) => import_electron6.ipcRenderer.invoke("power:setEnabled", enabled),
    isEnabled: () => import_electron6.ipcRenderer.invoke("power:isEnabled"),
    setKeepDisplayAwake: (keepAwake) => import_electron6.ipcRenderer.invoke("power:setKeepDisplayAwake", keepAwake),
    getStatus: () => import_electron6.ipcRenderer.invoke("power:getStatus"),
    addReason: (reason) => import_electron6.ipcRenderer.invoke("power:addReason", reason),
    removeReason: (reason) => import_electron6.ipcRenderer.invoke("power:removeReason", reason)
  };
}
function createUpdatesApi() {
  return {
    check: (includePrerelease) => import_electron6.ipcRenderer.invoke("updates:check", includePrerelease),
    checkin: () => import_electron6.ipcRenderer.invoke("updates:checkin"),
    download: (targetTag) => import_electron6.ipcRenderer.invoke("updates:download", targetTag),
    install: () => import_electron6.ipcRenderer.invoke("updates:install"),
    getStatus: () => import_electron6.ipcRenderer.invoke("updates:getStatus"),
    onStatus: (callback) => {
      const handler = (_, status) => callback(status);
      import_electron6.ipcRenderer.on("updates:status", handler);
      return () => import_electron6.ipcRenderer.removeListener("updates:status", handler);
    },
    setAllowPrerelease: (allow) => import_electron6.ipcRenderer.invoke("updates:setAllowPrerelease", allow)
  };
}
function createAppApi() {
  return {
    onQuitConfirmationRequest: (callback) => {
      const handler = () => callback();
      import_electron6.ipcRenderer.on("app:requestQuitConfirmation", handler);
      return () => import_electron6.ipcRenderer.removeListener("app:requestQuitConfirmation", handler);
    },
    confirmQuit: () => {
      import_electron6.ipcRenderer.send("app:quitConfirmed");
    },
    cancelQuit: () => {
      import_electron6.ipcRenderer.send("app:quitCancelled");
    },
    /**
     * Tell the main process the quit-confirmation modal is now showing and the
     * user is deciding. Disarms the dead-renderer safety timeout so the app
     * doesn't force-quit while the dialog is open.
     */
    quitConfirmationPending: () => {
      import_electron6.ipcRenderer.send("app:quitConfirmationPending");
    },
    /**
     * Listen for system resume event (after sleep/suspend)
     * Used to refresh settings that may have been reset during sleep, and to
     * subtract the measured sleep gap from Auto Run durations. `sleptMs` is the
     * gap the main process measured between suspend and resume.
     */
    onSystemResume: (callback) => {
      const handler = (_event, info) => callback({ sleptMs: info?.sleptMs ?? 0 });
      import_electron6.ipcRenderer.on("app:systemResume", handler);
      return () => import_electron6.ipcRenderer.removeListener("app:systemResume", handler);
    },
    /**
     * Listen for deep link navigation events (maestro:// URLs)
     * Fired when the app is activated via a deep link from OS notification clicks,
     * external apps, or CLI commands.
     */
    /**
     * Listen for keyboard shortcuts forwarded from browser tab webviews.
     * When a webview has focus, keystrokes don't reach the renderer's window
     * event listener, so the main process intercepts them and forwards here.
     */
    onBrowserTabShortcutKey: (callback) => {
      const handler = (_, input) => callback(input);
      import_electron6.ipcRenderer.on("browser-tab:shortcutKey", handler);
      return () => import_electron6.ipcRenderer.removeListener("browser-tab:shortcutKey", handler);
    },
    onDeepLink: (callback) => {
      const handler = (_, deepLink) => callback(deepLink);
      import_electron6.ipcRenderer.on("app:deepLink", handler);
      return () => import_electron6.ipcRenderer.removeListener("app:deepLink", handler);
    },
    /**
     * Listen for global hotkey registration failures (e.g. another app already
     * owns the combo). Renderer should surface this to the user so they pick a
     * different key.
     */
    onGlobalHotkeyRegistrationFailed: (callback) => {
      const handler = (_, keys) => callback(keys);
      import_electron6.ipcRenderer.on("globalHotkey:registrationFailed", handler);
      return () => import_electron6.ipcRenderer.removeListener("globalHotkey:registrationFailed", handler);
    },
    /**
     * Publish the renderer's merged shortcut bindings (bundled defaults plus
     * the user's remaps) so the native application menu can display accurate
     * accelerators next to each item.
     */
    setMenuShortcutKeys: (keys) => {
      import_electron6.ipcRenderer.send("menu:setShortcutKeys", keys);
    },
    /**
     * Listen for native application menu clicks. The payload is the shortcut
     * id behind the clicked item; the renderer replays it as a keystroke so
     * menu and keyboard share one dispatch path (see useAppMenuBridge).
     */
    onMenuCommand: (callback) => {
      const handler = (_, shortcutId) => callback(shortcutId);
      import_electron6.ipcRenderer.on("menu:command", handler);
      return () => import_electron6.ipcRenderer.removeListener("menu:command", handler);
    }
  };
}

// src/main/preload/sshRemote.ts
var import_electron7 = require("electron");
function createSshRemoteApi() {
  return {
    saveConfig: (config) => import_electron7.ipcRenderer.invoke("ssh-remote:saveConfig", config),
    deleteConfig: (id) => import_electron7.ipcRenderer.invoke("ssh-remote:deleteConfig", id),
    getConfigs: () => import_electron7.ipcRenderer.invoke("ssh-remote:getConfigs"),
    getDefaultId: () => import_electron7.ipcRenderer.invoke("ssh-remote:getDefaultId"),
    setDefaultId: (id) => import_electron7.ipcRenderer.invoke("ssh-remote:setDefaultId", id),
    test: (configOrId, agentCommand) => import_electron7.ipcRenderer.invoke("ssh-remote:test", configOrId, agentCommand),
    /** Remotes currently confirmed unreachable. */
    getReachability: () => import_electron7.ipcRenderer.invoke("ssh-remote:getReachability"),
    /** Probe a remote now; resolves with whether it answered. */
    checkReachability: (remoteId) => import_electron7.ipcRenderer.invoke("ssh-remote:checkReachability", remoteId),
    /** Fires once when a remote is confirmed unreachable and once when it returns. */
    onReachability: (callback) => {
      const handler = (_event, payload) => callback(payload);
      import_electron7.ipcRenderer.on("ssh-remote:reachability", handler);
      return () => import_electron7.ipcRenderer.removeListener("ssh-remote:reachability", handler);
    },
    getSshConfigHosts: () => import_electron7.ipcRenderer.invoke("ssh-remote:getSshConfigHosts")
  };
}

// src/main/preload/logger.ts
var import_electron8 = require("electron");
function createLoggerApi() {
  return {
    log: (level, message, context, data) => import_electron8.ipcRenderer.invoke("logger:log", level, message, context, data),
    getLogs: (filter) => import_electron8.ipcRenderer.invoke("logger:getLogs", filter),
    clearLogs: () => import_electron8.ipcRenderer.invoke("logger:clearLogs"),
    setLogLevel: (level) => import_electron8.ipcRenderer.invoke("logger:setLogLevel", level),
    getLogLevel: () => import_electron8.ipcRenderer.invoke("logger:getLogLevel"),
    setMaxLogBuffer: (max) => import_electron8.ipcRenderer.invoke("logger:setMaxLogBuffer", max),
    getMaxLogBuffer: () => import_electron8.ipcRenderer.invoke("logger:getMaxLogBuffer"),
    // Convenience method for logging toast notifications
    toast: (title, data) => import_electron8.ipcRenderer.invoke("logger:log", "toast", title, "Toast", data),
    // Convenience method for Auto Run workflow logging (cannot be turned off)
    autorun: (message, context, data) => import_electron8.ipcRenderer.invoke("logger:log", "autorun", message, context || "AutoRun", data),
    // Subscribe to new log entries in real-time.
    // Main forwards entries in batches via `logger:newLogBatch` to amortize
    // IPC overhead - we fan them out here so consumers keep a per-entry API.
    onNewLog: (callback) => {
      const batchHandler = (_, batch) => {
        for (const log2 of batch) callback(log2);
      };
      import_electron8.ipcRenderer.on("logger:newLogBatch", batchHandler);
      return () => import_electron8.ipcRenderer.removeListener("logger:newLogBatch", batchHandler);
    },
    // File logging (enabled by default on Windows for debugging)
    getLogFilePath: () => import_electron8.ipcRenderer.invoke("logger:getLogFilePath"),
    isFileLoggingEnabled: () => import_electron8.ipcRenderer.invoke("logger:isFileLoggingEnabled"),
    enableFileLogging: () => import_electron8.ipcRenderer.invoke("logger:enableFileLogging")
  };
}

// src/main/preload/sessions.ts
var import_electron9 = require("electron");
var logDeprecationWarning = (method, replacement) => {
  const message = replacement ? `[Deprecation Warning] window.maestro.claude.${method}() is deprecated. Use window.maestro.agentSessions.${replacement}() instead.` : `[Deprecation Warning] window.maestro.claude.${method}() is deprecated. Use the agentSessions API instead.`;
  console.warn(message);
};
function createClaudeApi() {
  return {
    listSessions: (projectPath) => {
      logDeprecationWarning("listSessions", "list");
      return import_electron9.ipcRenderer.invoke("claude:listSessions", projectPath);
    },
    listSessionsPaginated: (projectPath, options) => {
      logDeprecationWarning("listSessionsPaginated", "listPaginated");
      return import_electron9.ipcRenderer.invoke("claude:listSessionsPaginated", projectPath, options);
    },
    getProjectStats: (projectPath, ownerAgentId) => {
      logDeprecationWarning("getProjectStats");
      return import_electron9.ipcRenderer.invoke("claude:getProjectStats", projectPath, ownerAgentId);
    },
    getSessionTimestamps: (projectPath) => {
      logDeprecationWarning("getSessionTimestamps");
      return import_electron9.ipcRenderer.invoke("claude:getSessionTimestamps", projectPath);
    },
    onProjectStatsUpdate: (callback) => {
      logDeprecationWarning("onProjectStatsUpdate");
      const handler = (_, stats) => callback(stats);
      import_electron9.ipcRenderer.on("claude:projectStatsUpdate", handler);
      return () => import_electron9.ipcRenderer.removeListener("claude:projectStatsUpdate", handler);
    },
    getGlobalStats: () => {
      logDeprecationWarning("getGlobalStats");
      return import_electron9.ipcRenderer.invoke("claude:getGlobalStats");
    },
    onGlobalStatsUpdate: (callback) => {
      logDeprecationWarning("onGlobalStatsUpdate");
      const handler = (_, stats) => callback(stats);
      import_electron9.ipcRenderer.on("claude:globalStatsUpdate", handler);
      return () => import_electron9.ipcRenderer.removeListener("claude:globalStatsUpdate", handler);
    },
    readSessionMessages: (projectPath, sessionId, options) => {
      logDeprecationWarning("readSessionMessages", "read");
      return import_electron9.ipcRenderer.invoke("claude:readSessionMessages", projectPath, sessionId, options);
    },
    searchSessions: (projectPath, query, searchMode) => {
      logDeprecationWarning("searchSessions", "search");
      return import_electron9.ipcRenderer.invoke("claude:searchSessions", projectPath, query, searchMode);
    },
    getCommands: (projectPath) => {
      logDeprecationWarning("getCommands");
      return import_electron9.ipcRenderer.invoke("claude:getCommands", projectPath);
    },
    getSkills: (projectPath) => {
      logDeprecationWarning("getSkills");
      return import_electron9.ipcRenderer.invoke("claude:getSkills", projectPath);
    },
    registerSessionOrigin: (projectPath, agentSessionId, origin, sessionName) => {
      logDeprecationWarning("registerSessionOrigin");
      return import_electron9.ipcRenderer.invoke(
        "claude:registerSessionOrigin",
        projectPath,
        agentSessionId,
        origin,
        sessionName
      );
    },
    updateSessionName: (projectPath, agentSessionId, sessionName) => {
      logDeprecationWarning("updateSessionName");
      return import_electron9.ipcRenderer.invoke(
        "claude:updateSessionName",
        projectPath,
        agentSessionId,
        sessionName
      );
    },
    updateSessionStarred: (projectPath, agentSessionId, starred) => {
      logDeprecationWarning("updateSessionStarred");
      return import_electron9.ipcRenderer.invoke(
        "claude:updateSessionStarred",
        projectPath,
        agentSessionId,
        starred
      );
    },
    updateSessionContextUsage: (projectPath, agentSessionId, contextUsage) => {
      return import_electron9.ipcRenderer.invoke(
        "claude:updateSessionContextUsage",
        projectPath,
        agentSessionId,
        contextUsage
      );
    },
    getSessionOrigins: (projectPath) => {
      logDeprecationWarning("getSessionOrigins");
      return import_electron9.ipcRenderer.invoke("claude:getSessionOrigins", projectPath);
    },
    getAllNamedSessions: () => {
      logDeprecationWarning("getAllNamedSessions");
      return import_electron9.ipcRenderer.invoke("claude:getAllNamedSessions");
    },
    deleteMessagePair: (projectPath, sessionId, userMessageUuid, fallbackContent) => {
      logDeprecationWarning("deleteMessagePair", "deleteMessagePair");
      return import_electron9.ipcRenderer.invoke(
        "claude:deleteMessagePair",
        projectPath,
        sessionId,
        userMessageUuid,
        fallbackContent
      );
    }
  };
}
function createAgentSessionsApi() {
  return {
    list: (agentId, projectPath, sshRemoteId) => import_electron9.ipcRenderer.invoke("agentSessions:list", agentId, projectPath, sshRemoteId),
    listPaginated: (agentId, projectPath, options, sshRemoteId) => import_electron9.ipcRenderer.invoke("agentSessions:listPaginated", agentId, projectPath, options, sshRemoteId),
    read: (agentId, projectPath, sessionId, options, sshRemoteId) => import_electron9.ipcRenderer.invoke(
      "agentSessions:read",
      agentId,
      projectPath,
      sessionId,
      options,
      sshRemoteId
    ),
    search: (agentId, projectPath, query, searchMode, sshRemoteId) => import_electron9.ipcRenderer.invoke(
      "agentSessions:search",
      agentId,
      projectPath,
      query,
      searchMode,
      sshRemoteId
    ),
    getPath: (agentId, projectPath, sessionId, sshRemoteId) => import_electron9.ipcRenderer.invoke("agentSessions:getPath", agentId, projectPath, sessionId, sshRemoteId),
    deleteMessagePair: (agentId, projectPath, sessionId, userMessageUuid, fallbackContent) => import_electron9.ipcRenderer.invoke(
      "agentSessions:deleteMessagePair",
      agentId,
      projectPath,
      sessionId,
      userMessageUuid,
      fallbackContent
    ),
    hasStorage: (agentId) => import_electron9.ipcRenderer.invoke("agentSessions:hasStorage", agentId),
    getAvailableStorages: () => import_electron9.ipcRenderer.invoke("agentSessions:getAvailableStorages"),
    getGlobalStats: () => import_electron9.ipcRenderer.invoke("agentSessions:getGlobalStats"),
    getAllNamedSessions: () => import_electron9.ipcRenderer.invoke("agentSessions:getAllNamedSessions"),
    onGlobalStatsUpdate: (callback) => {
      const handler = (_, stats) => callback(stats);
      import_electron9.ipcRenderer.on("agentSessions:globalStatsUpdate", handler);
      return () => import_electron9.ipcRenderer.removeListener("agentSessions:globalStatsUpdate", handler);
    },
    registerSessionOrigin: (projectPath, agentSessionId, origin, sessionName) => import_electron9.ipcRenderer.invoke(
      "claude:registerSessionOrigin",
      projectPath,
      agentSessionId,
      origin,
      sessionName
    ),
    updateSessionName: (projectPath, agentSessionId, sessionName) => import_electron9.ipcRenderer.invoke("claude:updateSessionName", projectPath, agentSessionId, sessionName),
    getOrigins: (agentId, projectPath) => import_electron9.ipcRenderer.invoke("agentSessions:getOrigins", agentId, projectPath),
    setSessionName: (agentId, projectPath, sessionId, sessionName) => import_electron9.ipcRenderer.invoke(
      "agentSessions:setSessionName",
      agentId,
      projectPath,
      sessionId,
      sessionName
    ),
    setSessionStarred: (agentId, projectPath, sessionId, starred) => import_electron9.ipcRenderer.invoke(
      "agentSessions:setSessionStarred",
      agentId,
      projectPath,
      sessionId,
      starred
    ),
    /**
     * Mirror a session's transcript so it survives provider-side deletion.
     * `reason` records why the copy is kept ('starred' by default, 'snoozed'
     * for a tab put away until later); a mirror lives until every reason is
     * released.
     */
    snapshotStarredTranscript: (agentId, projectPath, sessionId, sessionName, reason) => import_electron9.ipcRenderer.invoke(
      "agentSessions:snapshotStarredTranscript",
      agentId,
      projectPath,
      sessionId,
      sessionName,
      reason
    ),
    /**
     * Release a snooze's hold on a mirrored transcript (on wake or dismiss).
     * Rehydrates the provider file first, so letting go of the snooze can never
     * be what loses the conversation.
     */
    releaseSnoozedTranscript: (agentId, projectPath, sessionId) => import_electron9.ipcRenderer.invoke("agentSessions:releaseSnoozedTranscript", agentId, projectPath, sessionId)
  };
}

// src/main/preload/files.ts
var import_electron10 = require("electron");
function createTempfileApi() {
  return {
    write: (content, filename) => import_electron10.ipcRenderer.invoke("tempfile:write", content, filename),
    read: (filePath) => import_electron10.ipcRenderer.invoke("tempfile:read", filePath),
    delete: (filePath) => import_electron10.ipcRenderer.invoke("tempfile:delete", filePath)
  };
}
function createHistoryApi() {
  return {
    getAll: (projectPath, sessionId, sharedContext) => import_electron10.ipcRenderer.invoke("history:getAll", projectPath, sessionId, sharedContext),
    getAllPaginated: (options) => import_electron10.ipcRenderer.invoke("history:getAllPaginated", options),
    /**
     * The individual runs behind one collapsed Cue row. `groupKey` is the
     * `cueGroup.key` the grouped read put on that row, and `lookbackHours`
     * must match the window it was counted over.
     */
    getCueGroupRuns: (options) => import_electron10.ipcRenderer.invoke("history:getCueGroupRuns", options),
    add: (entry, sharedContext) => import_electron10.ipcRenderer.invoke("history:add", entry, sharedContext),
    clear: (projectPath) => import_electron10.ipcRenderer.invoke("history:clear", projectPath),
    delete: (entryId, sessionId) => import_electron10.ipcRenderer.invoke("history:delete", entryId, sessionId),
    update: (entryId, updates, sessionId) => import_electron10.ipcRenderer.invoke("history:update", entryId, updates, sessionId),
    updateSessionName: (agentSessionId, sessionName) => import_electron10.ipcRenderer.invoke("history:updateSessionName", agentSessionId, sessionName),
    getFilePath: (sessionId) => import_electron10.ipcRenderer.invoke("history:getFilePath", sessionId),
    listSessions: () => import_electron10.ipcRenderer.invoke("history:listSessions"),
    // Cached graph buckets for a single session. The lookback parameter
    // controls the window - `null` for "all time", or hours back from
    // "now". Each (bucketCount, lookback) pair gets its own cached
    // aggregate keyed by source-file fingerprint.
    getGraphData: (sessionId, bucketCount, lookbackHours, sharedContext, projectPath) => import_electron10.ipcRenderer.invoke(
      "history:getGraphData",
      sessionId,
      bucketCount,
      lookbackHours,
      sharedContext,
      projectPath
    ),
    // Resolve the offset (newest-first sorted, with the same lookback
    // filter applied to the paginated list) of the first entry whose
    // timestamp is <= the given timestamp. Powers the activity-graph's
    // click-to-jump behavior.
    getOffsetForTimestamp: (sessionId, timestamp, lookbackHours, types) => import_electron10.ipcRenderer.invoke(
      "history:getOffsetForTimestamp",
      sessionId,
      timestamp,
      lookbackHours,
      types
    ),
    onExternalChange: (handler) => {
      const wrappedHandler = () => handler();
      import_electron10.ipcRenderer.on("history:externalChange", wrappedHandler);
      return () => import_electron10.ipcRenderer.removeListener("history:externalChange", wrappedHandler);
    },
    reload: () => import_electron10.ipcRenderer.invoke("history:reload")
  };
}
function createCliApi() {
  return {
    getActivity: () => import_electron10.ipcRenderer.invoke("cli:getActivity"),
    onActivityChange: (handler) => {
      const wrappedHandler = () => handler();
      import_electron10.ipcRenderer.on("cli:activityChange", wrappedHandler);
      return () => import_electron10.ipcRenderer.removeListener("cli:activityChange", wrappedHandler);
    }
  };
}

// src/main/preload/commands.ts
var import_electron11 = require("electron");
function createSpeckitApi() {
  return {
    getMetadata: () => import_electron11.ipcRenderer.invoke("speckit:getMetadata"),
    getPrompts: () => import_electron11.ipcRenderer.invoke("speckit:getPrompts"),
    getCommand: (slashCommand) => import_electron11.ipcRenderer.invoke("speckit:getCommand", slashCommand),
    savePrompt: (id, content) => import_electron11.ipcRenderer.invoke("speckit:savePrompt", id, content),
    resetPrompt: (id) => import_electron11.ipcRenderer.invoke("speckit:resetPrompt", id),
    refresh: () => import_electron11.ipcRenderer.invoke("speckit:refresh")
  };
}
function createOpenspecApi() {
  return {
    getMetadata: () => import_electron11.ipcRenderer.invoke("openspec:getMetadata"),
    getPrompts: () => import_electron11.ipcRenderer.invoke("openspec:getPrompts"),
    getCommand: (slashCommand) => import_electron11.ipcRenderer.invoke("openspec:getCommand", slashCommand),
    savePrompt: (id, content) => import_electron11.ipcRenderer.invoke("openspec:savePrompt", id, content),
    resetPrompt: (id) => import_electron11.ipcRenderer.invoke("openspec:resetPrompt", id),
    refresh: () => import_electron11.ipcRenderer.invoke("openspec:refresh")
  };
}
function createBmadApi() {
  return {
    getMetadata: () => import_electron11.ipcRenderer.invoke("bmad:getMetadata"),
    getPrompts: () => import_electron11.ipcRenderer.invoke("bmad:getPrompts"),
    getCommand: (slashCommand) => import_electron11.ipcRenderer.invoke("bmad:getCommand", slashCommand),
    savePrompt: (id, content) => import_electron11.ipcRenderer.invoke("bmad:savePrompt", id, content),
    resetPrompt: (id) => import_electron11.ipcRenderer.invoke("bmad:resetPrompt", id),
    refresh: () => import_electron11.ipcRenderer.invoke("bmad:refresh")
  };
}

// src/main/preload/autorun.ts
var import_electron12 = require("electron");
function createAutorunApi() {
  return {
    listDocs: (folderPath, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:listDocs", folderPath, sshRemoteId),
    hasDocuments: (folderPath) => import_electron12.ipcRenderer.invoke("autorun:hasDocuments", folderPath),
    readDoc: (folderPath, filename, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:readDoc", folderPath, filename, sshRemoteId),
    writeDoc: (folderPath, filename, content, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:writeDoc", folderPath, filename, content, sshRemoteId),
    saveImage: (folderPath, docName, base64Data, extension, sshRemoteId) => import_electron12.ipcRenderer.invoke(
      "autorun:saveImage",
      folderPath,
      docName,
      base64Data,
      extension,
      sshRemoteId
    ),
    deleteImage: (folderPath, relativePath, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:deleteImage", folderPath, relativePath, sshRemoteId),
    replaceImage: (folderPath, relativePath, base64Data, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:replaceImage", folderPath, relativePath, base64Data, sshRemoteId),
    listImages: (folderPath, docName, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:listImages", folderPath, docName, sshRemoteId),
    deleteFolder: (projectPath) => import_electron12.ipcRenderer.invoke("autorun:deleteFolder", projectPath),
    watchFolder: (folderPath, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:watchFolder", folderPath, sshRemoteId),
    unwatchFolder: (folderPath) => import_electron12.ipcRenderer.invoke("autorun:unwatchFolder", folderPath),
    onFileChanged: (handler) => {
      const wrappedHandler = (_event, data) => handler(data);
      import_electron12.ipcRenderer.on("autorun:fileChanged", wrappedHandler);
      return () => import_electron12.ipcRenderer.removeListener("autorun:fileChanged", wrappedHandler);
    },
    createBackup: (folderPath, filename, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:createBackup", folderPath, filename, sshRemoteId),
    restoreBackup: (folderPath, filename, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:restoreBackup", folderPath, filename, sshRemoteId),
    deleteBackups: (folderPath, sshRemoteId) => import_electron12.ipcRenderer.invoke("autorun:deleteBackups", folderPath, sshRemoteId),
    createWorkingCopy: (folderPath, filename, loopNumber, sshRemoteId) => import_electron12.ipcRenderer.invoke(
      "autorun:createWorkingCopy",
      folderPath,
      filename,
      loopNumber,
      sshRemoteId
    ),
    // Watch .maestro/STATUS.json for live playbook progress. Returns the
    // current status (if the file already exists) so the panel can populate
    // immediately; subsequent updates arrive via onStatusChanged.
    watchStatus: (projectPath, subscriberId, isRemote) => import_electron12.ipcRenderer.invoke("autorun:watchStatus", projectPath, subscriberId, isRemote),
    unwatchStatus: (projectPath, subscriberId) => import_electron12.ipcRenderer.invoke("autorun:unwatchStatus", projectPath, subscriberId),
    onStatusChanged: (handler) => {
      const wrappedHandler = (_event, data) => handler(data);
      import_electron12.ipcRenderer.on("autorun:statusChanged", wrappedHandler);
      return () => import_electron12.ipcRenderer.removeListener("autorun:statusChanged", wrappedHandler);
    }
  };
}
function createPlaybooksApi() {
  return {
    list: (sessionId) => import_electron12.ipcRenderer.invoke("playbooks:list", sessionId),
    create: (sessionId, playbook) => import_electron12.ipcRenderer.invoke("playbooks:create", sessionId, playbook),
    update: (sessionId, playbookId, updates) => import_electron12.ipcRenderer.invoke("playbooks:update", sessionId, playbookId, updates),
    delete: (sessionId, playbookId) => import_electron12.ipcRenderer.invoke("playbooks:delete", sessionId, playbookId),
    deleteAll: (sessionId) => import_electron12.ipcRenderer.invoke("playbooks:deleteAll", sessionId),
    export: (sessionId, playbookId, autoRunFolderPath) => import_electron12.ipcRenderer.invoke("playbooks:export", sessionId, playbookId, autoRunFolderPath),
    import: (sessionId, autoRunFolderPath) => import_electron12.ipcRenderer.invoke("playbooks:import", sessionId, autoRunFolderPath)
  };
}
function createMarketplaceApi() {
  return {
    getManifest: () => import_electron12.ipcRenderer.invoke("marketplace:getManifest"),
    refreshManifest: () => import_electron12.ipcRenderer.invoke("marketplace:refreshManifest"),
    getDocument: (playbookPath, filename) => import_electron12.ipcRenderer.invoke("marketplace:getDocument", playbookPath, filename),
    getReadme: (playbookPath) => import_electron12.ipcRenderer.invoke("marketplace:getReadme", playbookPath),
    importPlaybook: (playbookId, targetFolderName, autoRunFolderPath, sessionId, sshRemoteId) => import_electron12.ipcRenderer.invoke(
      "marketplace:importPlaybook",
      playbookId,
      targetFolderName,
      autoRunFolderPath,
      sessionId,
      sshRemoteId
    ),
    onManifestChanged: (handler) => {
      const wrappedHandler = () => handler();
      import_electron12.ipcRenderer.on("marketplace:manifestChanged", wrappedHandler);
      return () => import_electron12.ipcRenderer.removeListener("marketplace:manifestChanged", wrappedHandler);
    }
  };
}

// src/main/preload/debug.ts
var import_electron13 = require("electron");
function createDebugApi() {
  return {
    createPackage: (options) => import_electron13.ipcRenderer.invoke("debug:createPackage", options),
    previewPackage: () => import_electron13.ipcRenderer.invoke("debug:previewPackage"),
    getAppStats: () => import_electron13.ipcRenderer.invoke("debug:getAppStats"),
    // Performance profiling (Chromium contentTracing). Off by default with no
    // steady-state cost; see src/main/profiling.
    getProfilingStatus: () => import_electron13.ipcRenderer.invoke("debug:getProfilingStatus"),
    startProfiling: () => import_electron13.ipcRenderer.invoke("debug:startProfiling"),
    stopProfiling: () => import_electron13.ipcRenderer.invoke("debug:stopProfiling"),
    // The user dismissed the progress modal mid-stop: skip the save dialog and
    // write to the default location instead.
    profilingRunInBackground: () => import_electron13.ipcRenderer.invoke("debug:profilingRunInBackground"),
    // Stop the recording and bundle it to a temp .zip without a save dialog,
    // for attaching a trace to in-app feedback.
    stopProfilingToFile: () => import_electron13.ipcRenderer.invoke("debug:stopProfilingToFile"),
    // Delete an abandoned temp trace zip produced by stopProfilingToFile.
    discardTrace: (filePath) => import_electron13.ipcRenderer.invoke("debug:discardTrace", filePath),
    /**
     * Fire a synthetic provider credential failure through the real event
     * channel, so the whole re-authentication flow can be exercised without
     * waiting for a token to actually expire.
     */
    simulateAuthExpiry: (payload) => import_electron13.ipcRenderer.invoke("debug:simulateAuthExpiry", payload),
    // Subscribe to capture progress (stopping -> compressing -> done). Returns
    // an unsubscribe function. Mirrors the documentGraph:filesChanged pattern.
    onProfilingProgress: (handler) => {
      const wrapped = (_event, data) => handler(data);
      import_electron13.ipcRenderer.on("debug:profilingProgress", wrapped);
      return () => import_electron13.ipcRenderer.removeListener("debug:profilingProgress", wrapped);
    },
    /**
     * Subscribe to the buffer watchdog ending a recording. Returns an
     * unsubscribe function.
     */
    onProfilingAutoStopped: (handler) => {
      const wrapped = (_event, data) => handler(data);
      import_electron13.ipcRenderer.on("debug:profilingAutoStopped", wrapped);
      return () => import_electron13.ipcRenderer.removeListener("debug:profilingAutoStopped", wrapped);
    }
  };
}
function createDocumentGraphApi() {
  return {
    watchFolder: (rootPath) => import_electron13.ipcRenderer.invoke("documentGraph:watchFolder", rootPath),
    unwatchFolder: (rootPath) => import_electron13.ipcRenderer.invoke("documentGraph:unwatchFolder", rootPath),
    onFilesChanged: (handler) => {
      const wrappedHandler = (_event, data) => handler(data);
      import_electron13.ipcRenderer.on("documentGraph:filesChanged", wrappedHandler);
      return () => import_electron13.ipcRenderer.removeListener("documentGraph:filesChanged", wrappedHandler);
    }
  };
}

// src/main/preload/groupChat.ts
var import_electron14 = require("electron");
function createGroupChatApi() {
  return {
    // Storage
    create: (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, initialParticipantIds) => import_electron14.ipcRenderer.invoke(
      "groupChat:create",
      name,
      moderatorAgentId,
      moderatorConfig,
      requireIdleParticipants,
      ...(initialParticipantIds !== undefined ? [workspacePath, initialParticipantIds] : workspacePath === undefined ? [] : [workspacePath])
    ),
    list: () => import_electron14.ipcRenderer.invoke("groupChat:list"),
    load: (id) => import_electron14.ipcRenderer.invoke("groupChat:load", id),
    delete: (id) => import_electron14.ipcRenderer.invoke("groupChat:delete", id),
    rename: (id, name) => import_electron14.ipcRenderer.invoke("groupChat:rename", id, name),
    decideInvitation: (id, key, accept, mode) => import_electron14.ipcRenderer.invoke("groupChat:decideInvitation", id, key, accept, mode),
    update: (id, updates) => import_electron14.ipcRenderer.invoke("groupChat:update", id, updates),
    archive: (id, archived) => import_electron14.ipcRenderer.invoke("groupChat:archive", id, archived),
    // Chat log
    appendMessage: (id, from, content) => import_electron14.ipcRenderer.invoke("groupChat:appendMessage", id, from, content),
    getMessages: (id) => import_electron14.ipcRenderer.invoke("groupChat:getMessages", id),
    saveImage: (id, imageData, filename) => import_electron14.ipcRenderer.invoke("groupChat:saveImage", id, imageData, filename),
    // Moderator
    startModerator: (id) => import_electron14.ipcRenderer.invoke("groupChat:startModerator", id),
    sendToModerator: (id, message, images, readOnly, launchRequest) => launchRequest === void 0
      ? import_electron14.ipcRenderer.invoke("groupChat:sendToModerator", id, message, images, readOnly)
      : import_electron14.ipcRenderer.invoke("groupChat:sendToModerator", id, message, images, readOnly, launchRequest),
    // Execution queue. The queue lives in MAIN, so every one of these returns
    // the whole state and main also broadcasts it on `groupChat:queueState` -
    // a client renders what it is told rather than its own private copy, which
    // is what made a phone's queue invisible to the desktop.
    submitMessage: (id, item, launchRequest) => {
      const nextItem = buildQueueItemWithLaunchRequest(item, launchRequest, null);
      return launchRequest === void 0
        ? import_electron14.ipcRenderer.invoke("groupChat:submitMessage", id, nextItem)
        : import_electron14.ipcRenderer.invoke("groupChat:submitMessage", id, nextItem, launchRequest);
    },
    getQueue: (id) => import_electron14.ipcRenderer.invoke("groupChat:getQueue", id),
    queueAdd: (id, item, launchRequest) => {
      const nextItem = buildQueueItemWithLaunchRequest(item, launchRequest, null);
      return launchRequest === void 0
        ? import_electron14.ipcRenderer.invoke("groupChat:queueAdd", id, nextItem)
        : import_electron14.ipcRenderer.invoke("groupChat:queueAdd", id, nextItem, launchRequest);
    },
    queueRemove: (id, itemId) => import_electron14.ipcRenderer.invoke("groupChat:queueRemove", id, itemId),
    queueReorder: (id, itemId, toIndex) => import_electron14.ipcRenderer.invoke("groupChat:queueReorder", id, itemId, toIndex),
    queueResume: (id, itemId) => itemId === void 0
      ? import_electron14.ipcRenderer.invoke("groupChat:queueResume", id)
      : import_electron14.ipcRenderer.invoke("groupChat:queueResume", id, itemId),
    onQueueState: (callback) => {
      const handler = (_e, groupChatId, state) => callback(groupChatId, state);
      import_electron14.ipcRenderer.on("groupChat:queueState", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:queueState", handler);
    },
    stopModerator: (id) => import_electron14.ipcRenderer.invoke("groupChat:stopModerator", id),
    stopAll: (id) => import_electron14.ipcRenderer.invoke("groupChat:stopAll", id),
    reportAutoRunComplete: (groupChatId, participantName, summary) => import_electron14.ipcRenderer.invoke("groupChat:reportAutoRunComplete", groupChatId, participantName, summary),
    getModeratorSessionId: (id) => import_electron14.ipcRenderer.invoke("groupChat:getModeratorSessionId", id),
    // Participants
    addParticipantsByAgentIds: (id, sources) => import_electron14.ipcRenderer.invoke("groupChat:addParticipantsByAgentIds", id, sources),
    addParticipant: (id, name, agentId, cwd) => import_electron14.ipcRenderer.invoke("groupChat:addParticipant", id, name, agentId, cwd),
    sendToParticipant: (id, name, message, images) => import_electron14.ipcRenderer.invoke("groupChat:sendToParticipant", id, name, message, images),
    setParticipantModelSettings: (id, name, sessionId, model, effort, serviceTier) => import_electron14.ipcRenderer.invoke("groupChat:setParticipantModelSettings", id, name, sessionId, model, effort, ...(serviceTier === undefined ? [] : [serviceTier])),
    removeParticipant: (id, name) => import_electron14.ipcRenderer.invoke("groupChat:removeParticipant", id, name),
    compactContext: id => import_electron14.ipcRenderer.invoke("groupChat:compactContext", id),
    resetParticipantContext: (id, name, cwd) => import_electron14.ipcRenderer.invoke("groupChat:resetParticipantContext", id, name, cwd),
    // History
    getHistory: (id) => import_electron14.ipcRenderer.invoke("groupChat:getHistory", id),
    addHistoryEntry: (id, entry) => import_electron14.ipcRenderer.invoke("groupChat:addHistoryEntry", id, entry),
    deleteHistoryEntry: (groupChatId, entryId) => import_electron14.ipcRenderer.invoke("groupChat:deleteHistoryEntry", groupChatId, entryId),
    clearHistory: (id) => import_electron14.ipcRenderer.invoke("groupChat:clearHistory", id),
    getHistoryFilePath: (id) => import_electron14.ipcRenderer.invoke("groupChat:getHistoryFilePath", id),
    // Export
    getImages: (id) => import_electron14.ipcRenderer.invoke("groupChat:getImages", id),
    // Events
    onMessage: (callback) => {
      const handler = (_, groupChatId, message) => callback(groupChatId, message);
      import_electron14.ipcRenderer.on("groupChat:message", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:message", handler);
    },
    onMessageTime: (callback) => {
      const handler = (_, groupChatId, timestamp) => callback(groupChatId, timestamp);
      import_electron14.ipcRenderer.on("groupChat:messageTime", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:messageTime", handler);
    },
    onStateChange: (callback) => {
      const handler = (_, groupChatId, state) => callback(groupChatId, state);
      import_electron14.ipcRenderer.on("groupChat:stateChange", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:stateChange", handler);
    },
    onParticipantsChanged: (callback) => {
      const handler = (_, groupChatId, participants) => callback(groupChatId, participants);
      import_electron14.ipcRenderer.on("groupChat:participantsChanged", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:participantsChanged", handler);
    },
    onModeratorUsage: (callback) => {
      const handler = (_, groupChatId, usage) => callback(groupChatId, usage);
      import_electron14.ipcRenderer.on("groupChat:moderatorUsage", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:moderatorUsage", handler);
    },
    onHistoryEntry: (callback) => {
      const handler = (_, groupChatId, entry) => callback(groupChatId, entry);
      import_electron14.ipcRenderer.on("groupChat:historyEntry", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:historyEntry", handler);
    },
    onParticipantState: (callback) => {
      const handler = (_, groupChatId, participantName, state) => callback(groupChatId, participantName, state);
      import_electron14.ipcRenderer.on("groupChat:participantState", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:participantState", handler);
    },
    onParticipantLiveOutput: (callback) => {
      const handler = (_, groupChatId, participantName, chunk) => callback(groupChatId, participantName, chunk);
      import_electron14.ipcRenderer.on("groupChat:participantLiveOutput", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:participantLiveOutput", handler);
    },
    onAutoRunTriggered: (callback) => {
      const handler = (_, groupChatId, participantName, filename, permissionMode) => callback(groupChatId, participantName, filename, permissionMode);
      import_electron14.ipcRenderer.on("groupChat:autoRunTriggered", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:autoRunTriggered", handler);
    },
    onAutoRunBatchComplete: (callback) => {
      const handler = (_, groupChatId, participantName) => callback(groupChatId, participantName);
      import_electron14.ipcRenderer.on("groupChat:autoRunBatchComplete", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:autoRunBatchComplete", handler);
    },
    onModeratorSessionIdChanged: (callback) => {
      const handler = (_, groupChatId, sessionId) => callback(groupChatId, sessionId);
      import_electron14.ipcRenderer.on("groupChat:moderatorSessionIdChanged", handler);
      return () => import_electron14.ipcRenderer.removeListener("groupChat:moderatorSessionIdChanged", handler);
    }
  };
}

// src/main/preload/crossAgent.ts
var import_electron15 = require("electron");
function createCrossAgentApi() {
  return {
    /**
     * Dispatch a cross-agent request. Non-blocking: the target agent's response
     * streams back via {@link onChunk}, correlated by the returned `requestId`.
     */
    send: (request) => import_electron15.ipcRenderer.invoke("cross-agent:send", request),
    /**
     * Stop every consult a source agent still has in flight (the Stop button).
     * Each one settles with a terminal `canceled` chunk, so the response bubbles
     * and the "N agents responding" indicator both close out.
     */
    cancel: (sourceSessionId) => import_electron15.ipcRenderer.invoke("cross-agent:cancel", { sourceSessionId }),
    /**
     * Subscribe to streamed cross-agent response chunks.
     * @returns Cleanup function to unsubscribe.
     */
    onChunk: (handler) => {
      const wrappedHandler = (_event, chunk) => handler(chunk);
      import_electron15.ipcRenderer.on("cross-agent:chunk", wrappedHandler);
      return () => import_electron15.ipcRenderer.removeListener("cross-agent:chunk", wrappedHandler);
    }
  };
}

// src/main/preload/stats.ts
var import_electron16 = require("electron");
function createStatsApi() {
  return {
    // Record a query event (interactive conversation turn)
    recordQuery: (event) => import_electron16.ipcRenderer.invoke("stats:record-query", event),
    // Start an Auto Run session (returns session ID)
    startAutoRun: (session) => import_electron16.ipcRenderer.invoke("stats:start-autorun", session),
    // End an Auto Run session (update duration and completed count). The
    // optional `tasksTotal` is the run's best checkbox total (a looping run
    // re-checks tasks); main never stores a total below the completed count.
    endAutoRun: (id, duration, tasksCompleted, tasksTotal) => import_electron16.ipcRenderer.invoke("stats:end-autorun", id, duration, tasksCompleted, tasksTotal),
    // Record an Auto Run task completion
    recordAutoTask: (task) => import_electron16.ipcRenderer.invoke("stats:record-task", task),
    // Get query events with time range and optional filters
    getStats: (range, filters) => import_electron16.ipcRenderer.invoke("stats:get-stats", range, filters),
    // Get Auto Run sessions within a time range
    getAutoRunSessions: (range) => import_electron16.ipcRenderer.invoke("stats:get-autorun-sessions", range),
    // Auto Run agent turns per local hour of day (24 entries, zero-filled)
    getAutoRunTurnsByHour: (range) => import_electron16.ipcRenderer.invoke("stats:get-autorun-turns-by-hour", range),
    // Get aggregated stats for dashboard display
    getAggregation: (range) => import_electron16.ipcRenderer.invoke("stats:get-aggregation", range),
    // Interactive vs autonomous (Auto Run + Cue) totals. Merges the stats DB
    // and the Cue DB in the main process; defaults to all retained history,
    // which is what the lifetime delegation score reads.
    getDelegationTotals: (range = "all") => import_electron16.ipcRenderer.invoke("stats:get-delegation-totals", range),
    // The same split bucketed by local-time day. Days with no activity are
    // omitted; the caller zero-fills.
    getDelegationByDay: (range = "all") => import_electron16.ipcRenderer.invoke("stats:get-delegation-by-day", range),
    // Token & cost usage aggregate (Cost & Tokens tab). Reads agent session
    // storage; `force` bypasses the accessor's in-memory memo for a refresh.
    getAntigravityQuota:(force=false)=>import_electron16.ipcRenderer.invoke("stats:get-antigravity-quota",force==="cached"?"cached":force===true),
    onAntigravityQuota:callback=>{
        const listener=(_event,snapshot)=>callback(snapshot);
        import_electron16.ipcRenderer.on("stats:antigravity-quota",listener);
        return ()=>import_electron16.ipcRenderer.removeListener("stats:antigravity-quota",listener);
    },getTokenUsage: (query = {}, force = false) => import_electron16.ipcRenderer.invoke("stats:get-token-usage", query, force),
    // Export every stats table for a range to `filePath`: one JSON file, or a
    // zip with one CSV per table. Main writes the file.
    exportUsage: (range, format, filePath) => import_electron16.ipcRenderer.invoke("stats:export", range, format, filePath),
    // Progress of the long transcript scans behind the usage caches (a version
    // upgrade or a first index). `getIndexingState` reads it once; the
    // subscription follows it.
    getIndexingState: () => import_electron16.ipcRenderer.invoke("stats:get-indexing-state"),
    onIndexingUpdate: (callback) => {
      const handler = (_event, state) => callback(state);
      import_electron16.ipcRenderer.on("stats:indexingUpdate", handler);
      return () => import_electron16.ipcRenderer.removeListener("stats:indexingUpdate", handler);
    },
    // Subscribe to stats updates (for real-time dashboard refresh)
    // The event names the table that changed (undefined when unknown), so a
    // panel can skip refetches for tables it does not read.
    onStatsUpdate: (callback) => {
      const handler = (_event, table) => callback(table);
      import_electron16.ipcRenderer.on("stats:updated", handler);
      return () => import_electron16.ipcRenderer.removeListener("stats:updated", handler);
    },
    // Get database size in bytes
    getDatabaseSize: () => import_electron16.ipcRenderer.invoke("stats:get-database-size"),
    // Record a keyboard shortcut firing. The main process buckets `firedAt`
    // into a local-time day and increments that day's counter. Resolves to
    // the YYYY-MM-DD bucket, or null when stats collection is disabled.
    // `shortcutId` also bumps that shortcut's own counter (Most used shortcuts).
    recordShortcutUsage: (firedAt, shortcutId) => import_electron16.ipcRenderer.invoke("stats:record-shortcut-usage", firedAt, shortcutId),
    // Get per-day shortcut usage counts within a time range. Days with no
    // activity are omitted; the renderer is responsible for zero-filling.
    getShortcutUsageByDay: (range) => import_electron16.ipcRenderer.invoke("stats:get-shortcut-usage-by-day", range),
    // Get the total number of shortcut firings in a time range
    getShortcutUsageTotal: (range) => import_electron16.ipcRenderer.invoke("stats:get-shortcut-usage-total", range),
    // Firings per shortcut id within a time range, most used first
    getShortcutUsageByShortcut: (range) => import_electron16.ipcRenderer.invoke("stats:get-shortcut-usage-by-shortcut", range),
    // Record an image annotation save event
    recordImageAnnotation: (createdAt) => import_electron16.ipcRenderer.invoke("stats:record-image-annotation", createdAt),
    // Record a resolved Agent Resilience outage
    recordResilience: (event) => import_electron16.ipcRenderer.invoke("stats:record-resilience", event),
    getResilience: (range) => import_electron16.ipcRenderer.invoke("stats:get-resilience", range),
    // Upsert one Auto Run wizard run (idempotent on run.id) - called at each
    // milestone of a wizard conversation, not just at the end.
    recordWizardRun: (run) => import_electron16.ipcRenderer.invoke("stats:record-wizard-run", run),
    getWizardRuns: (range) => import_electron16.ipcRenderer.invoke("stats:get-wizard-runs", range),
    recordSessionCreated: (event) => import_electron16.ipcRenderer.invoke("stats:record-session-created", event),
    // Record session closure (for lifecycle tracking)
    recordSessionClosed: (sessionId, closedAt) => import_electron16.ipcRenderer.invoke("stats:record-session-closed", sessionId, closedAt),
    // Get session lifecycle events within a time range
    getSessionLifecycle: (range) => import_electron16.ipcRenderer.invoke("stats:get-session-lifecycle", range),
    // Get initialization result (for showing database reset notification).
    // Non-null only when opening the database had to replace a damaged file.
    getInitializationResult: () => import_electron16.ipcRenderer.invoke("stats:get-initialization-result"),
    // Clear initialization result (after user has acknowledged the notification)
    clearInitializationResult: () => import_electron16.ipcRenderer.invoke("stats:clear-initialization-result")
  };
}

// src/main/preload/cueStats.ts
var import_electron17 = require("electron");
function createCueStatsApi() {
  return {
    // Get the full Cue stats aggregation payload for the given time range.
    // Throws an Error with message exactly 'CueStatsDisabled' when either
    // Encore flag is off. Electron's IPC layer wraps thrown errors into
    // `Error invoking remote method '...': Error: <original>`, so we
    // detect that wrapper here and rethrow the bare sentinel - keeps the
    // preload contract stable for renderer consumers.
    //
    // `excludeTriggerTypes` drops the named raw event types (`time.heartbeat`
    // etc) from every rollup in the payload except `triggerTypeOptions`,
    // which always reports the unfiltered universe.
    getAggregation: async (range, excludeTriggerTypes) => {
      try {
        return await import_electron17.ipcRenderer.invoke("cue-stats:get-aggregation", range, excludeTriggerTypes);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("CueStatsDisabled")) {
          throw new Error("CueStatsDisabled");
        }
        throw error;
      }
    },
    // Runs, completed-run time and tokens for a range, without the full
    // rollup (the Overview's source chart). Same 'CueStatsDisabled' contract
    // as getAggregation.
    getSourceTotals: async (range) => {
      try {
        return await import_electron17.ipcRenderer.invoke("cue-stats:get-source-totals", range);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.includes("CueStatsDisabled")) {
          throw new Error("CueStatsDisabled");
        }
        throw error;
      }
    },
    // Total Conductor time (ms) the Cue runs still retained in cue.db would
    // have credited, under the engine's completed-and-floored-to-minutes
    // rule. Feeds the one-time `cueTimeMs` backfill; ungated, and resolves 0
    // when there is no retained history.
    getHistoricalConductorCredit: () => import_electron17.ipcRenderer.invoke("cue-stats:get-historical-conductor-credit")
  };
}

// src/main/preload/notifications.ts
var import_electron18 = require("electron");
function installTaskbarReadReceipts(send) {
    if (process.platform !== 'win32') return;
    const attribute='data-maestro-unread-view';
    const selector='['+attribute+']';
    let frame=0,last='';
    function publish(){
        frame=0;
        const views=[];
        if(document.visibilityState==='visible' && document.hasFocus()) {
            for(const region of document.querySelectorAll(selector)){
                if(!region.getClientRects().length || !region.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
                try {
                    const parts=JSON.parse(region.getAttribute(attribute));
                    const scroller=parts[0]==="tab"?region.querySelector(".overflow-y-auto"):region;
                    if(!scroller) continue;
                    const bounds=scroller.getBoundingClientRect();
                    const top=Math.max(0,bounds.top), bottom=Math.min(innerHeight,bounds.bottom);
                    const ids=new Set();
                    for(const row of region.querySelectorAll("[data-maestro-read-marker]")){
                        const rect=row.getBoundingClientRect();
                        if(rect.bottom<=top || !rect.width || !rect.height) continue;
                        if(rect.top>=bottom) break;
                        ids.add(row.getAttribute("data-maestro-read-marker"));
                    }
                    views.push([parts,[...ids]]);
                } catch { /* view was unmounted */ }
            }
        }
        const serialized=JSON.stringify(views);
        if(serialized!==last) { last=serialized;send(views); }
    }
    function next(){if(!frame) frame=requestAnimationFrame(publish);}
    function reset(){last='';next();}
    const relevant=selector+",[data-maestro-read-marker]";
    const includesRegion=node=>node.nodeType===1 && (node.matches(relevant)||node.querySelector(relevant));
    function start(){
        new MutationObserver(changes=>{
            if(changes.some(c=>c.type==="attributes"
                ? (c.attributeName===attribute || c.attributeName==="data-maestro-read-marker" ||
                    c.target.matches(selector) || c.target.querySelector(selector))
                : [...c.addedNodes,...c.removedNodes].some(includesRegion))) next();
        }).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:[attribute,"data-maestro-read-marker","class","hidden","style"]});
        document.addEventListener("scroll",next,{capture:true,passive:true});
        window.addEventListener("resize",next);
        window.addEventListener('focus',reset);
        window.addEventListener('blur',()=>{last='';send([]);});
        document.addEventListener('visibilitychange',reset);
        next();
    }
    if(document.readyState==='loading')window.addEventListener('DOMContentLoaded',start,{once:true});
    else start();
}

function createNotificationApi() {
    installTaskbarReadReceipts(views => import_electron18.ipcRenderer.send("taskbarUnread:view",views));
  return {
    reportFinalReply: (session,tab,user,reply) => import_electron18.ipcRenderer.send("taskbarUnread:reply",session,tab,user,reply),
        incomingMessage: (alert) => import_electron18.ipcRenderer.invoke("notification:incomingMessage", alert),
    onPlayMessageSound: (callback) => {
      const listener = () => callback();
      import_electron18.ipcRenderer.on("notification:playMessageSound", listener);
      return () => import_electron18.ipcRenderer.removeListener("notification:playMessageSound", listener);
    },
    onOpenMessageGroup: (callback) => {
      const listener = (_event, id) => callback(id);
      import_electron18.ipcRenderer.on("notification:openMessageGroup", listener);
      return () => import_electron18.ipcRenderer.removeListener("notification:openMessageGroup", listener);
    },
    /** Apply a history mutation in the main process and wait for durable acknowledgement. */
    changeHistory: (change) => import_electron18.ipcRenderer.invoke("notification:changeHistory", change),
    /** Observe the shared history after another window's committed mutation. */
    onHistoryChanged: (callback) => {
      const handler = (_event, snapshot) => callback(snapshot);
      import_electron18.ipcRenderer.on("notification:historyChanged", handler);
      return () => import_electron18.ipcRenderer.removeListener("notification:historyChanged", handler);
    },
    /** Focus the window and tab currently owning this source agent. */
    navigateToSource: (sessionId, tabId, action) => import_electron18.ipcRenderer.invoke("notification:navigateToSource", sessionId, tabId, action),
    /** Run in the owning window and acknowledge whether its destination was available. */
    onActivateAction: (callback) => {
      const handler = async (_event, action, responseChannel) => {
        if (!responseChannel?.startsWith("notification:activateAction:response:")) return;
        try {
          import_electron18.ipcRenderer.send(responseChannel, await callback(action) === true);
        } catch {
          import_electron18.ipcRenderer.send(responseChannel, false);
        }
      };
      import_electron18.ipcRenderer.on("notification:activateAction", handler);
      return () => import_electron18.ipcRenderer.removeListener("notification:activateAction", handler);
    },
    /**
     * Show an OS notification
     * @param title - Notification title
     * @param body - Notification body text
     * @param sessionId - Optional session ID for click-to-navigate
     * @param tabId - Optional tab ID for click-to-navigate
     */
    show: (title, body, sessionId, tabId) => import_electron18.ipcRenderer.invoke("notification:show", title, body, sessionId, tabId),
    /**
     * Execute a custom notification command (e.g., TTS, logging)
     * @param text - Text to pass to the command via stdin
     * @param command - Command to execute (default: 'say' on macOS)
     * @param vars - Optional Maestro context exposed to the command as
     *   MAESTRO_NOTIFY_* environment variables (agent, tab, group, task)
     */
    speak: (text, command, vars) => (
      // Only append `vars` when provided so the wire call stays 3-arg for
      // existing callers (and their tests) that don't pass context.
      vars === void 0 ? import_electron18.ipcRenderer.invoke("notification:speak", text, command) : import_electron18.ipcRenderer.invoke("notification:speak", text, command, vars)
    ),
    /**
     * Stop a running notification command process
     * @param notificationId - ID of the notification process to stop
     */
    stopSpeak: (notificationId) => import_electron18.ipcRenderer.invoke("notification:stopSpeak", notificationId),
    /**
     * Subscribe to notification command completion events
     * @param handler - Callback when a notification command completes
     * @returns Cleanup function to unsubscribe
     */
    onCommandCompleted: (handler) => {
      const wrappedHandler = (_event, notificationId) => handler(notificationId);
      import_electron18.ipcRenderer.on("notification:commandCompleted", wrappedHandler);
      return () => import_electron18.ipcRenderer.removeListener("notification:commandCompleted", wrappedHandler);
    },
    /** @deprecated Use onCommandCompleted instead */
    onTtsCompleted: (handler) => {
      const wrappedHandler = (_event, notificationId) => handler(notificationId);
      import_electron18.ipcRenderer.on("notification:commandCompleted", wrappedHandler);
      return () => import_electron18.ipcRenderer.removeListener("notification:commandCompleted", wrappedHandler);
    }
  };
}

// src/main/preload/leaderboard.ts
var import_electron19 = require("electron");
function createLeaderboardApi() {
  return {
    /**
     * Get the unique installation ID for this Maestro installation
     */
    getInstallationId: () => import_electron19.ipcRenderer.invoke("leaderboard:getInstallationId"),
    /**
     * Submit leaderboard entry to runmaestro.ai
     * @param data - Leaderboard submission data
     */
    submit: (data) => import_electron19.ipcRenderer.invoke("leaderboard:submit", data),
    /**
     * Poll for auth token after email confirmation
     * @param clientToken - Client token from initial submission
     */
    pollAuthStatus: (clientToken) => import_electron19.ipcRenderer.invoke("leaderboard:pollAuthStatus", clientToken),
    /**
     * Resend confirmation email (self-service auth token recovery)
     * @param data - Email and client token
     */
    resendConfirmation: (data) => import_electron19.ipcRenderer.invoke("leaderboard:resendConfirmation", data),
    /**
     * Get leaderboard entries (cumulative time rankings)
     * @param options - Optional limit (default: 50)
     */
    get: (options) => import_electron19.ipcRenderer.invoke("leaderboard:get", options),
    /**
     * Get longest runs leaderboard
     * @param options - Optional limit (default: 50)
     */
    getLongestRuns: (options) => import_electron19.ipcRenderer.invoke("leaderboard:getLongestRuns", options),
    /**
     * Sync user stats from server (for new device installations)
     * @param data - Email and auth token
     */
    sync: (data) => import_electron19.ipcRenderer.invoke("leaderboard:sync", data)
  };
}

// src/main/preload/attachments.ts
var import_electron20 = require("electron");
function createAttachmentsApi() {
  return {
    /**
     * Save an attachment for a session
     * @param sessionId - Session ID
     * @param base64Data - Base64 encoded file data
     * @param filename - Filename to save as
     */
    save: (sessionId, base64Data, filename) => import_electron20.ipcRenderer.invoke("attachments:save", sessionId, base64Data, filename),
    /**
     * Load an attachment for a session
     * @param sessionId - Session ID
     * @param filename - Filename to load
     */
    load: (sessionId, filename) => import_electron20.ipcRenderer.invoke("attachments:load", sessionId, filename),
    /**
     * Delete an attachment for a session
     * @param sessionId - Session ID
     * @param filename - Filename to delete
     */
    delete: (sessionId, filename) => import_electron20.ipcRenderer.invoke("attachments:delete", sessionId, filename),
    /**
     * List all attachments for a session
     * @param sessionId - Session ID
     */
    list: (sessionId) => import_electron20.ipcRenderer.invoke("attachments:list", sessionId),
    /**
     * Get the filesystem path for session attachments
     * @param sessionId - Session ID
     */
    getPath: (sessionId) => import_electron20.ipcRenderer.invoke("attachments:getPath", sessionId)
  };
}

// src/main/preload/process/core.ts
var import_electron21 = require("electron");
function createProcessCoreApi() {
  return {
    /**
     * Spawn a new process (agent or terminal)
     */
    spawn: (config) => import_electron21.ipcRenderer.invoke("process:spawn", config),
    /**
     * Spawn a terminal tab PTY (convenience wrapper for xterm.js terminal tabs)
     */
    spawnTerminalTab: (config) => import_electron21.ipcRenderer.invoke("process:spawnTerminalTab", config),
    /**
     * Write data to a process stdin
     */
    write: (sessionId, data) => import_electron21.ipcRenderer.invoke("process:write", sessionId, data),
    broadcastUserInput: (payload) => import_electron21.ipcRenderer.invoke("process:broadcast-user-input", payload),
    /**
     * Send interrupt signal (Ctrl+C) to a process
     */
    interrupt: (sessionId) => import_electron21.ipcRenderer.invoke("process:interrupt", sessionId),
    /**
     * Kill a process
     */
    kill: (sessionId) => import_electron21.ipcRenderer.invoke("process:kill", sessionId),
    /**
     * Resize process terminal
     */
    resize: (sessionId, cols, rows) => import_electron21.ipcRenderer.invoke("process:resize", sessionId, cols, rows),
    /**
     * Run a single command and capture only stdout/stderr (no PTY echo/prompts)
     * Supports SSH remote execution when sessionSshRemoteConfig is provided
     */
    runCommand: (config) => import_electron21.ipcRenderer.invoke("process:runCommand", config),
    /**
     * Terminate an in-flight runCommand. Returns false when nothing is running
     * under that sessionId (already exited, or never started).
     */
    cancelCommand: (sessionId) => import_electron21.ipcRenderer.invoke("process:cancelCommand", { sessionId }),
    /**
     * Get all active processes from ProcessManager
     */
    getActiveProcesses: (options) => options === void 0 ? import_electron21.ipcRenderer.invoke("process:getActiveProcesses") : import_electron21.ipcRenderer.invoke("process:getActiveProcesses", options),
    /**
     * Check whether a terminal tab's PTY has a non-shell foreground process
     * (i.e. is actively running a command). Returns false if no PTY is found.
     */
    isTerminalBusy: (sessionId) => import_electron21.ipcRenderer.invoke("process:isTerminalBusy", sessionId),
    // Event listeners
    /**
     * Subscribe to process data output
     */
    onData: (callback) => {
      const handler = (_, sessionId, data) => callback(sessionId, data);
      import_electron21.ipcRenderer.on("process:data", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:data", handler);
    },
    onUserInput: (callback) => {
      const handler = (_, payload) => callback(payload);
      import_electron21.ipcRenderer.on("process:user-input", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:user-input", handler);
    },
    /**
     * Subscribe to process exit events.
     * `signal` is present only when the process was killed by a signal.
     */
    onExit: (callback) => {
      const handler = (_, sessionId, code, signal) => callback(sessionId, code, signal);
      import_electron21.ipcRenderer.on("process:exit", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:exit", handler);
    },
    /**
     * Subscribe to Claude Code permission-relay requests (standard mode).
     * The renderer shows a prompt and replies via respondPermission().
     */
    onPermissionRequest: (callback) => {
      const handler = (_, request) => callback(request);
      import_electron21.ipcRenderer.on("process:permission-request", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:permission-request", handler);
    },
    /**
     * Send the user's allow/deny decision for a relayed permission request.
     */
    respondPermission: (requestId, decision) => import_electron21.ipcRenderer.invoke("permission:respond", requestId, decision),
    /**
     * Subscribe to agent session ID events
     */
    onSessionId: (callback) => {
      const handler = (_, sessionId, agentSessionId) => callback(sessionId, agentSessionId);
      import_electron21.ipcRenderer.on("process:session-id", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:session-id", handler);
    },
    /**
     * Subscribe to slash commands discovered from agent
     */
    onSlashCommands: (callback) => {
      const handler = (_, sessionId, slashCommands) => callback(sessionId, slashCommands);
      import_electron21.ipcRenderer.on("process:slash-commands", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:slash-commands", handler);
    },
    /**
     * Subscribe to thinking/streaming content chunks from AI agents
     * Emitted when agents produce partial text events (isPartial: true)
     * Renderer decides whether to display based on tab's showThinking setting
     */
    onThinkingChunk: (callback) => {
      const handler = (_, sessionId, content) => callback(sessionId, content);
      import_electron21.ipcRenderer.on("process:thinking-chunk", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:thinking-chunk", handler);
    },
    /**
     * Subscribe to tool execution events
     */
    onToolExecution: (callback) => {
      const handler = (_, sessionId, toolEvent) => callback(sessionId, toolEvent);
      import_electron21.ipcRenderer.on("process:tool-execution", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:tool-execution", handler);
    },
    /**
     * Subscribe to SSH remote execution status
     * Emitted when a process starts executing via SSH on a remote host
     */
    onSshRemote: (callback) => {
      const handler = (_, sessionId, sshRemote) => callback(sessionId, sshRemote);
      import_electron21.ipcRenderer.on("process:ssh-remote", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:ssh-remote", handler);
    },
    /**
     * Subscribe to Claude headless-mode resolution.
     * Emitted after a Claude Code spawn succeeds, carrying the mode the spawner
     * actually picked (`api` vs `interactive`/maestro-p), the reason tag for
     * persistence, and the canonical CLAUDE_CONFIG_DIR key the snapshot was
     * consulted under. Non-Claude agents and SSH Claude spawns don't fire this.
     */
    onClaudeModeResolved: (callback) => {
      const handler = (_, sessionId, resolution) => callback(sessionId, resolution);
      import_electron21.ipcRenderer.on("process:claude-mode-resolved", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:claude-mode-resolved", handler);
    },
    /**
     * Subscribe to stderr from runCommand (separate stream)
     */
    onStderr: (callback) => {
      const handler = (_, sessionId, data) => callback(sessionId, data);
      import_electron21.ipcRenderer.on("process:stderr", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:stderr", handler);
    },
    /**
     * Subscribe to command exit from runCommand (separate from PTY exit)
     */
    onCommandExit: (callback) => {
      const handler = (_, sessionId, code) => callback(sessionId, code);
      import_electron21.ipcRenderer.on("process:command-exit", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:command-exit", handler);
    },
    /**
     * Subscribe to usage statistics from AI responses
     */
    onUsage: (callback) => {
      const handler = (_, sessionId, usageStats) => callback(sessionId, usageStats);
      import_electron21.ipcRenderer.on("process:usage", handler);
      return () => import_electron21.ipcRenderer.removeListener("process:usage", handler);
    },
    /**
     * Subscribe to agent error events (auth expired, token exhaustion, rate limits, etc.)
     */
    onAgentError: (callback) => {
      const handler = (_, sessionId, error) => callback(sessionId, error);
      import_electron21.ipcRenderer.on("agent:error", handler);
      return () => import_electron21.ipcRenderer.removeListener("agent:error", handler);
    },
    /**
     * Subscribe to expired-credentials notices raised outside the agent
     * streaming path - today, Cue pipeline runs, which spawn their agents
     * directly and therefore never emit `agent:error`.
     */
    onAuthExpired: (callback) => {
      const handler = (_, payload) => callback(payload);
      import_electron21.ipcRenderer.on("agent:authExpired", handler);
      return () => import_electron21.ipcRenderer.removeListener("agent:authExpired", handler);
    }
  };
}

// src/main/preload/process/commandRemote.ts
var import_electron22 = require("electron");
var log = (message, data) => {
  import_electron22.ipcRenderer.invoke("logger:log", "debug", message, "Preload", data);
};
function createCommandRemoteApi() {
  return {
    /**
     * Subscribe to remote command execution from web interface
     * This allows web commands to go through the same code path as desktop commands
     * inputMode is optional - if provided, renderer should use it instead of session state
     *
     * `receiptChannel` is the reply channel the web server mints per command;
     * the renderer MUST answer it via `sendRemoteCommandReceipt` so the CLI's
     * `success` reflects delivery rather than "an IPC send was issued". It is
     * undefined for senders that do not wait for a receipt (main's own
     * `remote:executeCommand` sends), so the renderer must tolerate that.
     */
    onRemoteCommand: (callback) => {
      log("Registering onRemoteCommand listener");
      const handler = (_, sessionId, command, inputMode, tabId, force, images, background, receiptChannel) => {
        log("Received remote:executeCommand IPC", {
          sessionId,
          commandPreview: command?.substring(0, 50),
          inputMode,
          tabId,
          force,
          imageCount: images?.length ?? 0,
          background,
          receiptChannel
        });
        try {
          callback(sessionId, command, inputMode, tabId, force, images, background, receiptChannel);
        } catch (error) {
          import_electron22.ipcRenderer.invoke(
            "logger:log",
            "error",
            "Error invoking remote command callback",
            "Preload",
            { error: String(error) }
          );
        }
      };
      import_electron22.ipcRenderer.on("remote:executeCommand", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:executeCommand", handler);
    },
    /**
     * Answer a `remote:executeCommand` receipt channel. `accepted: true` means
     * the command was handed to the spawn/queue logic - NOT that it finished.
     * `reason` names the branch that dropped it (session-not-found,
     * tab-not-found, session-busy, unsupported-agent, ...) so the CLI can say
     * why instead of reporting a meaningless `success: true`.
     */
    sendRemoteCommandReceipt: (receiptChannel, accepted, reason) => {
      log("Sending remote command receipt", { receiptChannel, accepted, reason });
      import_electron22.ipcRenderer.send(receiptChannel, { accepted, reason });
    },
    /**
     * Subscribe to cross-agent consults asked for over the CLI
     * (`maestro-cli ask`). Unlike `remote:executeCommand`, the reply is the
     * ANSWER, not a delivery receipt - the caller is an agent blocked on a tool
     * result - so the renderer answers `responseChannel` when the consulted
     * agent finishes, which can be minutes later.
     */
    onRemoteCrossAgentAsk: (callback) => {
      log("Registering onRemoteCrossAgentAsk listener");
      const handler = (_, request, responseChannel) => {
        log("Received remote:crossAgentAsk IPC", {
          targetSessionId: request?.targetSessionId,
          fromSessionId: request?.fromSessionId,
          withContext: request?.withContext,
          responseChannel
        });
        try {
          callback(request, responseChannel);
        } catch (error) {
          import_electron22.ipcRenderer.invoke(
            "logger:log",
            "error",
            "Error invoking remote cross-agent ask callback",
            "Preload",
            { error: String(error) }
          );
        }
      };
      import_electron22.ipcRenderer.on("remote:crossAgentAsk", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:crossAgentAsk", handler);
    },
    /** Answer a `remote:crossAgentAsk` channel with the consult's outcome. */
    sendRemoteCrossAgentAskResponse: (responseChannel, result) => {
      log("Sending cross-agent ask response", {
        responseChannel,
        success: result?.success,
        answerLength: result?.answer?.length ?? 0
      });
      import_electron22.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to delegations an agent made from its own shell
     * (`maestro-cli dispatch`), delivered to the window that owns the CALLER so
     * the hand-off can be marked in its transcript. Fire-and-forget: there is
     * no reply channel, because the dispatch already succeeded.
     */
    onRemoteAgentDelegation: (callback) => {
      const handler = (_, notice) => {
        try {
          callback(notice);
        } catch (error) {
          import_electron22.ipcRenderer.invoke(
            "logger:log",
            "error",
            "Error invoking remote agent delegation callback",
            "Preload",
            { error: String(error) }
          );
        }
      };
      import_electron22.ipcRenderer.on("remote:agentDelegation", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:agentDelegation", handler);
    },
    /**
     * Subscribe to remote mode switch from web interface
     * Forwards to desktop's toggleInputMode logic
     */
    onRemoteSwitchMode: (callback) => {
      log("Registering onRemoteSwitchMode listener");
      const handler = (_, sessionId, mode, background) => {
        log("Received remote:switchMode IPC", { sessionId, mode, background });
        callback(sessionId, mode, background === true);
      };
      import_electron22.ipcRenderer.on("remote:switchMode", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:switchMode", handler);
    },
    /**
     * Subscribe to remote interrupt from web interface
     * Forwards to desktop's handleInterrupt logic
     */
    onRemoteInterrupt: (callback) => {
      const handler = (_, sessionId) => callback(sessionId);
      import_electron22.ipcRenderer.on("remote:interrupt", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:interrupt", handler);
    },
    /**
     * Subscribe to remote session selection from web interface
     * Forwards to desktop's setActiveSessionId logic
     * Optional tabId to also switch to a specific tab within the session
     */
    onRemoteSelectSession: (callback) => {
      log("Registering onRemoteSelectSession listener");
      const handler = (_, sessionId, tabId) => {
        log("Received remote:selectSession IPC", { sessionId, tabId });
        callback(sessionId, tabId);
      };
      import_electron22.ipcRenderer.on("remote:selectSession", handler);
      return () => import_electron22.ipcRenderer.removeListener("remote:selectSession", handler);
    }
  };
}

// src/main/preload/process/tabRemote.ts
var import_electron23 = require("electron");
function createTabRemoteApi() {
  return {
    /**
     * Subscribe to remote tab selection from web interface
     */
    onRemoteSelectTab: (callback) => {
      const handler = (_, sessionId, tabId, aiTabs) => callback(sessionId, tabId, aiTabs);
      import_electron23.ipcRenderer.on("remote:selectTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:selectTab", handler);
    },
    /**
     * Subscribe to remote new tab from web interface
     */
    onRemoteNewTab: (callback) => {
      const handler = (_, sessionId, responseChannel, background) => callback(sessionId, responseChannel, background === true);
      import_electron23.ipcRenderer.on("remote:newTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:newTab", handler);
    },
    /**
     * Send response for remote new tab
     */
    sendRemoteNewTabResponse: (responseChannel, result) => {
      import_electron23.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote close tab from web interface
     */
    onRemoteCloseTab: (callback) => {
      const handler = (_, sessionId, tabId) => callback(sessionId, tabId);
      import_electron23.ipcRenderer.on("remote:closeTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:closeTab", handler);
    },
    /**
     * Subscribe to remote rename tab from web interface
     */
    onRemoteRenameTab: (callback) => {
      const handler = (_, sessionId, tabId, newName, responseChannel) => callback(sessionId, tabId, newName, responseChannel);
      import_electron23.ipcRenderer.on("remote:renameTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:renameTab", handler);
    },
    sendRemoteRenameTabResponse: (responseChannel, result) => {
      import_electron23.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote star tab from web interface
     */
    onRemoteStarTab: (callback) => {
      const handler = (_, sessionId, tabId, starred) => callback(sessionId, tabId, starred);
      import_electron23.ipcRenderer.on("remote:starTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:starTab", handler);
    },
    /**
     * Subscribe to a remote Reopen Closed Tab (`maestro-cli tab reopen`). A
     * round trip: the answer names the tab that came back, or says the
     * agent's closed-tab history was empty.
     */
    onRemoteReopenClosedTab: (callback) => {
      const handler = (_, sessionId, background, responseChannel) => callback(sessionId, background, responseChannel);
      import_electron23.ipcRenderer.on("remote:reopenClosedTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:reopenClosedTab", handler);
    },
    sendRemoteReopenClosedTabResponse: (responseChannel, result) => {
      import_electron23.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to a remote snooze verb (`maestro-cli snooze`).
     *
     * A round trip rather than a fire-and-forget send: every verb answers the
     * caller with what it parked, woke, or listed, so the response channel is
     * part of the contract rather than an optimization.
     */
    onRemoteSnoozeCommand: (callback) => {
      const handler = (_, request, responseChannel) => callback(request, responseChannel);
      import_electron23.ipcRenderer.on("remote:snoozeCommand", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:snoozeCommand", handler);
    },
    sendRemoteSnoozeCommandResponse: (responseChannel, result) => {
      import_electron23.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote reorder tab from web interface
     */
    onRemoteReorderTab: (callback) => {
      const handler = (_, sessionId, fromIndex, toIndex) => callback(sessionId, fromIndex, toIndex);
      import_electron23.ipcRenderer.on("remote:reorderTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:reorderTab", handler);
    },
    /**
     * Subscribe to remote bookmark toggle from web interface
     */
    onRemoteToggleBookmark: (callback) => {
      const handler = (_, sessionId) => callback(sessionId);
      import_electron23.ipcRenderer.on("remote:toggleBookmark", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:toggleBookmark", handler);
    },
    /**
     * Subscribe to remote open file tab from web interface.
     *
     * `background: true` creates the preview tab without moving the view at all:
     * neither the active agent nor the active tab within any agent changes.
     * `switchToAgent: false` is the older, weaker `--no-switch` ask - stay on
     * the current agent, but still activate the tab inside the target one.
     * `mediaMode: 'queue'` adds audio/video to the player without playing it.
     */
    onRemoteOpenFileTab: (callback) => {
      const handler = (_, sessionId, filePath, options) => callback(sessionId, filePath, {
        background: options?.background === true,
        switchToAgent: options?.switchToAgent !== false,
        mediaMode: options?.mediaMode === "queue" ? "queue" : "play"
      });
      import_electron23.ipcRenderer.on("remote:openFileTab", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:openFileTab", handler);
    },
    /**
     * Subscribe to a remote request to render the Document Graph over an
     * explicit set of documents (from `maestro-cli open-graph`). Paths are
     * ABSOLUTE - the renderer relativizes them against the graph's own root,
     * which is not always the cwd the caller resolved against.
     */
    onRemoteOpenDocumentGraph: (callback) => {
      const handler = (_, params) => callback(params);
      import_electron23.ipcRenderer.on("remote:openDocumentGraph", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:openDocumentGraph", handler);
    },
    /**
     * Subscribe to remote refresh file tree from web interface
     */
    onRemoteRefreshFileTree: (callback) => {
      const handler = (_, sessionId) => callback(sessionId);
      import_electron23.ipcRenderer.on("remote:refreshFileTree", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:refreshFileTree", handler);
    },
    /**
     * Subscribe to a remote request to open one of the app's modals /
     * dashboards (from `maestro-cli open`). `surface` is a `UiSurface.id`
     * and `tab` (when present) has already been validated against it in
     * the main process.
     */
    onRemoteOpenModal: (callback) => {
      const handler = (_, params) => callback(params);
      import_electron23.ipcRenderer.on("remote:openModal", handler);
      return () => import_electron23.ipcRenderer.removeListener("remote:openModal", handler);
    }
  };
}

// src/main/preload/process/notificationRemote.ts
var import_electron24 = require("electron");
function createNotificationRemoteApi() {
  return {
    /** Subscribe to inbox operations and acknowledge the resulting live-store snapshot. */
    onRemoteNotificationInbox: (callback) => {
      const handler = async (_, request, responseChannel) => {
        try {
          import_electron24.ipcRenderer.send(responseChannel, await callback(request));
        } catch (error) {
          import_electron24.ipcRenderer.send(responseChannel, {
            success: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };
      import_electron24.ipcRenderer.on("remote:notificationInbox", handler);
      return () => import_electron24.ipcRenderer.removeListener("remote:notificationInbox", handler);
    },
    /**
     * Subscribe to remote toast notifications from CLI/web interface.
     * Color is one of the 5 canonical Toast/Center Flash colors.
     * `dismissible: true` makes the toast sticky (no auto-dismiss, click-to-close).
     */
    onRemoteNotifyToast: (callback) => {
      const handler = (_, params) => callback(params);
      import_electron24.ipcRenderer.on("remote:notifyToast", handler);
      return () => import_electron24.ipcRenderer.removeListener("remote:notifyToast", handler);
    },
    /**
     * Subscribe to remote center-flash notifications from CLI/web interface.
     * Color is one of the 5 canonical Center Flash colors.
     */
    onRemoteNotifyCenterFlash: (callback) => {
      const handler = (_, params) => callback(params);
      import_electron24.ipcRenderer.on("remote:notifyCenterFlash", handler);
      return () => import_electron24.ipcRenderer.removeListener("remote:notifyCenterFlash", handler);
    }
  };
}

// src/main/preload/process/cadenzaMovementRemote.ts
var import_electron25 = require("electron");
function createCadenzaMovementRemoteApi() {
  return {
    /**
     * Subscribe to remote cadenza-view operations (open/update/close) from
     * the CLI/web interface. Cadenzas are small agent-opened panels that
     * display or track work.
     */
    onRemoteCadenza: (callback) => {
      const handler = (_, params) => callback(params);
      import_electron25.ipcRenderer.on("remote:cadenza", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:cadenza", handler);
    },
    /**
     * Subscribe to a cadenza "flash" pulse (from a chat "point" chip). The main
     * process routes it to whichever renderer holds the cadenza - the HUD window,
     * or the in-app fallback layer - so the card pulses even though cadenzas
     * normally live in the separate HUD renderer.
     */
    onRemoteCadenzaFlash: (callback) => {
      const handler = (_, id) => callback(id);
      import_electron25.ipcRenderer.on("remote:cadenzaFlash", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:cadenzaFlash", handler);
    },
    /**
     * Subscribe to the "stash all cadenzas" toggle. Cadenzas normally live in
     * the HUD window, but the hotkey and command palette that flip the stash
     * are in the main window, so main forwards the new value here.
     */
    onRemoteCadenzaHidden: (callback) => {
      const handler = (_, hidden) => callback(hidden);
      import_electron25.ipcRenderer.on("remote:cadenzaHidden", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:cadenzaHidden", handler);
    },
    /**
     * Subscribe to remote movement operations and Concerto progress reports from
     * the CLI/web interface. The renderer applies window mutations to the movement
     * store and routes progress reports to the creation pipeline.
     */
    onRemoteMovement: (callback) => {
      const handler = (_, params, responseChannel) => callback(params, responseChannel);
      import_electron25.ipcRenderer.on("remote:movement", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:movement", handler);
    },
    /** Ack a movement mutation after the renderer has committed it. */
    sendMovementAppliedResponse: (responseChannel, applied) => {
      import_electron25.ipcRenderer.send(responseChannel, applied);
    },
    /** Release an isolated HTML document after its owning UI view is closed. */
    releaseConcertoHtmlDocument: (surface, id) => {
      import_electron25.ipcRenderer.send("concerto-html:release", surface, id);
    },
    /** Restore a recently closed isolated document before recreating its view. */
    restoreConcertoHtmlDocument: (surface, id, html) => import_electron25.ipcRenderer.invoke("concerto-html:restore", surface, id, html),
    /**
     * Subscribe to `movement state` reads: the main process sends a request with a
     * response channel; the renderer replies via sendMovementStateResponse with the
     * current movement snapshot (so an agent can compose around what's there).
     */
    onRequestMovementState: (callback) => {
      const handler = (_, responseChannel) => callback(responseChannel);
      import_electron25.ipcRenderer.on("remote:getMovementState", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:getMovementState", handler);
    },
    /** Reply to a `movement state` read with the current snapshot. */
    sendMovementStateResponse: (responseChannel, snapshot) => {
      import_electron25.ipcRenderer.send(responseChannel, snapshot);
    },
    /** Ask the renderer for a live HTML Movement frame's crop and diagnostics. */
    onRequestMovementDesignerInspection: (callback) => {
      const handler = (_, id, expectedRevision, responseChannel) => callback(id, expectedRevision, responseChannel);
      import_electron25.ipcRenderer.on("remote:getMovementDesignerInspection", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:getMovementDesignerInspection", handler);
    },
    /** Reply with frame geometry and runtime diagnostics for screenshot capture. */
    sendMovementDesignerInspectionResponse: (responseChannel, snapshot) => {
      import_electron25.ipcRenderer.send(responseChannel, snapshot);
    },
    /** Ask the sandboxed HTML Movement to perform a selector-scoped action. */
    onRequestMovementDesignerInteraction: (callback) => {
      const handler = (_, id, action, expectedRevision, responseChannel) => callback(id, action, expectedRevision, responseChannel);
      import_electron25.ipcRenderer.on("remote:interactMovementDesigner", handler);
      return () => import_electron25.ipcRenderer.removeListener("remote:interactMovementDesigner", handler);
    },
    /** Reply with the outcome of a sandboxed designer action. */
    sendMovementDesignerInteractionResponse: (responseChannel, result) => {
      import_electron25.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Signal that the cadenza HUD window's renderer has mounted and
     * subscribed to `remote:cadenza`. The main process buffers the cadenza
     * that triggered the (lazy) HUD creation until this fires, then flushes it -
     * otherwise the very first cadenza is dropped before the listener exists.
     */
    notifyCadenzaHudReady: () => {
      import_electron25.ipcRenderer.send("cadenza-hud:ready");
    },
    /**
     * Ask main to flash (pulse) a cadenza by id - used by the chat "point" chip.
     * Main routes it to whichever renderer holds the cadenza (HUD window, or the
     * in-app fallback layer), respecting the Concerto gate.
     */
    flashCadenza: (id) => {
      import_electron25.ipcRenderer.send("cadenza:flash", id);
    },
    /**
     * Show or stash every cadenza at once. The main renderer flips its own
     * store directly; this tells main to mirror the change into the HUD window,
     * which is where cadenzas actually render whenever it is up.
     */
    setCadenzasHidden: (hidden) => {
      import_electron25.ipcRenderer.send("cadenza:set-hidden", hidden);
    },
    /**
     * Report the cadenza cards' hit regions (in HUD-window content
     * coordinates) so the main process can poll the cursor against them and
     * toggle click-through. Cross-platform by design: renderer mouse-move
     * forwarding (`setIgnoreMouseEvents` `forward`) is unsupported on Linux.
     */
    setCadenzaHudCardRects: (rects) => {
      import_electron25.ipcRenderer.send("cadenza-hud:card-rects", rects);
    },
    /**
     * Expand a file cadenza from the HUD window into the owning agent's File
     * Preview tab in the main window. The HUD is a separate window, so it can't
     * dispatch the in-app `maestro:openFileTab` event directly; the main process
     * forwards this to the main renderer (and raises it - a deliberate "take me
     * to Maestro" action, unlike ordinary card interaction).
     */
    openCadenzaFileTab: (sessionId, filePath) => {
      import_electron25.ipcRenderer.send("cadenza-hud:open-file", sessionId, filePath);
    },
    /**
     * Reply to the owning agent from a `decision` cadenza: the chosen option's
     * value is injected as a live prompt into that agent's session (the same
     * path `maestro-cli dispatch` uses), so the agent's next turn sees the
     * choice. Does not raise Maestro - the decision is made in place.
     */
    sendCadenzaDecision: (sessionId, message) => {
      import_electron25.ipcRenderer.send("cadenza-hud:decision", sessionId, message);
    }
  };
}

// src/main/preload/process/browserTabRemote.ts
var import_electron26 = require("electron");
function createBrowserTabRemoteApi() {
  return {
    /**
     * Subscribe to remote open browser tab from CLI/web interface.
     * Renderer must ack success via sendRemoteOpenBrowserTabResponse.
     * If the callback throws synchronously, ack false first so the CLI
     * doesn't wait for the 5s response timeout, then rethrow for Sentry.
     */
    onRemoteOpenBrowserTab: (callback) => {
      const handler = (_, sessionId, url, responseChannel, options) => {
        try {
          callback(sessionId, url, responseChannel, options ?? {});
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, { success: false });
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:openBrowserTab", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:openBrowserTab", handler);
    },
    /**
     * Send response for remote open browser tab. The tab id lets the caller
     * close the tab again later (see `sendRemoteCloseBrowserTabResponse`).
     */
    sendRemoteOpenBrowserTabResponse: (responseChannel, success, tabId) => {
      import_electron26.ipcRenderer.send(responseChannel, { success, tabId });
    },
    /**
     * Subscribe to remote close browser tab from CLI/web interface.
     * Renderer must ack via sendRemoteCloseBrowserTabResponse.
     */
    onRemoteCloseBrowserTab: (callback) => {
      const handler = (_, tabId, responseChannel) => {
        try {
          callback(tabId, responseChannel);
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, false);
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:closeBrowserTab", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:closeBrowserTab", handler);
    },
    /**
     * Send response for remote close browser tab
     */
    sendRemoteCloseBrowserTabResponse: (responseChannel, success) => {
      import_electron26.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote open terminal tab from CLI/web interface.
     * Renderer must ack success via sendRemoteOpenTerminalTabResponse.
     * Ack false before rethrowing synchronous callback errors so the CLI
     * doesn't wait for the 5s response timeout.
     */
    onRemoteOpenTerminalTab: (callback) => {
      const handler = (_, sessionId, config, responseChannel, options) => {
        try {
          callback(sessionId, config, responseChannel, {
            background: options?.background === true
          });
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, false);
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:openTerminalTab", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:openTerminalTab", handler);
    },
    /**
     * Send response for remote open terminal tab
     */
    sendRemoteOpenTerminalTabResponse: (responseChannel, success, tabId) => {
      import_electron26.ipcRenderer.send(responseChannel, { success, tabId });
    },
    /**
     * Subscribe to remote writes into an existing terminal tab from CLI/web
     * interface. Renderer must ack via sendRemoteWriteTerminalTabResponse.
     */
    onRemoteWriteTerminalTab: (callback) => {
      const handler = (_, sessionId, payload, responseChannel) => {
        try {
          callback(sessionId, payload, responseChannel);
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, { success: false, error: "Renderer error" });
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:writeTerminalTab", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:writeTerminalTab", handler);
    },
    /**
     * Send response for a remote terminal write. The resolved tab is echoed
     * back so the CLI can report which terminal actually received the command.
     */
    sendRemoteWriteTerminalTabResponse: (responseChannel, success, result) => {
      import_electron26.ipcRenderer.send(responseChannel, { success, ...result });
    },
    /**
     * Subscribe to remote terminal tab listing from CLI/web interface.
     */
    onRemoteListTerminalTabs: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          callback(sessionId, responseChannel);
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, []);
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:listTerminalTabs", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:listTerminalTabs", handler);
    },
    /**
     * Send response for a remote terminal tab listing.
     */
    sendRemoteListTerminalTabsResponse: (responseChannel, tabs) => {
      import_electron26.ipcRenderer.send(responseChannel, tabs);
    },
    /**
     * Subscribe to remote terminal scrollback reads from CLI/web interface.
     * Renderer must ack via sendRemoteReadTerminalTabResponse.
     */
    onRemoteReadTerminalTab: (callback) => {
      const handler = (_, sessionId, payload, responseChannel) => {
        try {
          callback(sessionId, payload, responseChannel);
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, { success: false, error: "Renderer error" });
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:readTerminalTab", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:readTerminalTab", handler);
    },
    /**
     * Send response for a remote terminal scrollback read. The resolved tab is
     * echoed back so the CLI can report which terminal it actually read.
     */
    sendRemoteReadTerminalTabResponse: (responseChannel, success, result) => {
      import_electron26.ipcRenderer.send(responseChannel, { success, ...result });
    },
    /**
     * Subscribe to remote "new AI tab with prompt" from CLI/web interface.
     * Renderer must ack success via sendRemoteNewAITabWithPromptResponse.
     * Ack false before rethrowing synchronous callback errors so the CLI
     * doesn't wait for the 5s response timeout.
     */
    onRemoteNewAITabWithPrompt: (callback) => {
      const handler = (_, sessionId, prompt, responseChannel, background) => {
        try {
          callback(sessionId, prompt, responseChannel, background);
        } catch (error) {
          import_electron26.ipcRenderer.send(responseChannel, false);
          throw error;
        }
      };
      import_electron26.ipcRenderer.on("remote:newAITabWithPrompt", handler);
      return () => import_electron26.ipcRenderer.removeListener("remote:newAITabWithPrompt", handler);
    },
    /**
     * Send response for remote "new AI tab with prompt".
     * `tabId` is the id of the freshly-created tab - surfaced so
     * `maestro-cli dispatch --new-tab` can return an addressable id to its
     * caller without owning a persistent channel. `queued` says the prompt is
     * waiting behind the agent's current turn rather than running now, and
     * `error` is the renderer's own reason for a refusal - without it the CLI
     * can only see a missing tab id and has to guess why.
     */
    sendRemoteNewAITabWithPromptResponse: (responseChannel, result) => {
      import_electron26.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/queueRemote.ts
var import_electron27 = require("electron");
function createQueueRemoteApi() {
  return {
    /**
     * Subscribe to remote "enqueue command" from the CLI (`dispatch --queue`).
     * The renderer decides queue-vs-dispatch and must ack via
     * sendRemoteEnqueueCommandResponse. Ack failure before rethrowing
     * synchronous callback errors so the CLI doesn't wait for the timeout.
     */
    onRemoteEnqueueCommand: (callback) => {
      const handler = (_, sessionId, command, responseChannel, inputMode, tabId, images, background) => {
        try {
          callback(sessionId, command, responseChannel, inputMode, tabId, images, background);
        } catch (error) {
          import_electron27.ipcRenderer.send(responseChannel, { success: false });
          throw error;
        }
      };
      import_electron27.ipcRenderer.on("remote:enqueueCommand", handler);
      return () => import_electron27.ipcRenderer.removeListener("remote:enqueueCommand", handler);
    },
    /**
     * Send response for remote "enqueue command". Carries the queue outcome
     * (queued vs dispatched now, position, item id) so `maestro-cli dispatch
     * --queue` can report status to its caller.
     */
    sendRemoteEnqueueCommandResponse: (responseChannel, result) => {
      import_electron27.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote "list queue" from the CLI (`queue list`). Renderer
     * replies via sendRemoteListQueueResponse.
     */
    onRemoteListQueue: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          callback(sessionId, responseChannel);
        } catch (error) {
          import_electron27.ipcRenderer.send(responseChannel, { success: false, queues: [] });
          throw error;
        }
      };
      import_electron27.ipcRenderer.on("remote:listQueue", handler);
      return () => import_electron27.ipcRenderer.removeListener("remote:listQueue", handler);
    },
    sendRemoteListQueueResponse: (responseChannel, result) => {
      import_electron27.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote "remove queue item" from the CLI (`queue remove`).
     * Renderer replies via sendRemoteRemoveQueueItemResponse.
     */
    onRemoteRemoveQueueItem: (callback) => {
      const handler = (_, sessionId, itemId, responseChannel) => {
        try {
          callback(sessionId, itemId, responseChannel);
        } catch (error) {
          import_electron27.ipcRenderer.send(responseChannel, { success: false, removed: false });
          throw error;
        }
      };
      import_electron27.ipcRenderer.on("remote:removeQueueItem", handler);
      return () => import_electron27.ipcRenderer.removeListener("remote:removeQueueItem", handler);
    },
    sendRemoteRemoveQueueItemResponse: (responseChannel, result) => {
      import_electron27.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/gistRemote.ts
var import_electron28 = require("electron");
function createGistRemoteApi() {
  return {
    /**
     * Subscribe to remote create-gist requests from the web/CLI interface.
     * Uses request-response pattern with a unique responseChannel. Ack a
     * structured failure before rethrowing synchronous callback errors so
     * the CLI doesn't wait for the 60s response timeout.
     */
    onRemoteCreateGist: (callback) => {
      const handler = (_, sessionId, description, isPublic, agentSessionId, responseChannel) => {
        try {
          callback(sessionId, description, isPublic, agentSessionId, responseChannel);
        } catch (error) {
          import_electron28.ipcRenderer.send(responseChannel, {
            success: false,
            error: error instanceof Error ? error.message : String(error)
          });
          throw error;
        }
      };
      import_electron28.ipcRenderer.on("remote:createGist", handler);
      return () => import_electron28.ipcRenderer.removeListener("remote:createGist", handler);
    },
    /**
     * Send response for remote create-gist
     */
    sendRemoteCreateGistResponse: (responseChannel, result) => {
      import_electron28.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/cueRemote.ts
var import_electron29 = require("electron");
function createCueRemoteApi() {
  return {
    /**
     * Listen for remote trigger Cue subscription requests (from web/CLI clients)
     */
    onRemoteTriggerCueSubscription: (callback) => {
      const handler = (_, subscriptionName, prompt, responseChannel, sourceAgentId) => {
        try {
          Promise.resolve(callback(subscriptionName, prompt, responseChannel, sourceAgentId)).catch(
            (error) => {
              console.error("[Cue] Remote trigger callback failed:", error);
              import_electron29.ipcRenderer.send(responseChannel, false);
            }
          );
        } catch (error) {
          console.error("[Cue] Remote trigger callback threw:", error);
          import_electron29.ipcRenderer.send(responseChannel, false);
        }
      };
      import_electron29.ipcRenderer.on("remote:triggerCueSubscription", handler);
      return () => import_electron29.ipcRenderer.removeListener("remote:triggerCueSubscription", handler);
    },
    /**
     * Send response for remote trigger Cue subscription
     */
    sendRemoteTriggerCueSubscriptionResponse: (responseChannel, result) => {
      import_electron29.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/autoRunConfigRemote.ts
var import_electron30 = require("electron");
function createAutoRunConfigRemoteApi() {
  return {
    /**
     * Subscribe to remote refresh auto-run docs from web interface
     */
    onRemoteRefreshAutoRunDocs: (callback) => {
      const handler = (_, sessionId, background) => callback(sessionId, background);
      import_electron30.ipcRenderer.on("remote:refreshAutoRunDocs", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:refreshAutoRunDocs", handler);
    },
    /**
     * Subscribe to remote configure auto-run from CLI/web interface
     */
    onRemoteConfigureAutoRun: (callback) => {
      const handler = (_, sessionId, config, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, config, responseChannel)).catch((error) => {
            import_electron30.ipcRenderer.send(responseChannel, {
              success: false,
              error: error instanceof Error ? error.message : String(error)
            });
          });
        } catch (error) {
          import_electron30.ipcRenderer.send(responseChannel, {
            success: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };
      import_electron30.ipcRenderer.on("remote:configureAutoRun", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:configureAutoRun", handler);
    },
    /**
     * Send response for remote configure auto-run
     */
    sendRemoteConfigureAutoRunResponse: (responseChannel, result) => {
      import_electron30.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to a remote Goal-Driven Auto Run launch (`goal-run --visible`).
     * Mirrors `onRemoteConfigureAutoRun`, but carries the goal config instead
     * of a document list.
     */
    onRemoteLaunchGoalRun: (callback) => {
      const handler = (_, sessionId, config, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, config, responseChannel)).catch((error) => {
            import_electron30.ipcRenderer.send(responseChannel, {
              success: false,
              code: "LAUNCH_FAILED",
              error: error instanceof Error ? error.message : String(error)
            });
            throw error;
          });
        } catch (error) {
          import_electron30.ipcRenderer.send(responseChannel, {
            success: false,
            code: "LAUNCH_FAILED",
            error: error instanceof Error ? error.message : String(error)
          });
          throw error;
        }
      };
      import_electron30.ipcRenderer.on("remote:launchGoalRun", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:launchGoalRun", handler);
    },
    /**
     * Send response for a remote Goal-Driven Auto Run launch
     */
    sendRemoteLaunchGoalRunResponse: (responseChannel, result) => {
      import_electron30.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote set Auto Run folder from web interface
     * (request-response). Web clients use this to repoint a session at a
     * different `.maestro/` folder, mirroring desktop's `dialog.selectFolder`
     * + `handleAutoRunFolderSelected` flow.
     */
    onRemoteSetAutoRunFolder: (callback) => {
      const handler = (_, sessionId, folderPath, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, folderPath, responseChannel)).catch((error) => {
            import_electron30.ipcRenderer.send(responseChannel, {
              success: false,
              error: error instanceof Error ? error.message : String(error)
            });
            throw error;
          });
        } catch (error) {
          import_electron30.ipcRenderer.send(responseChannel, {
            success: false,
            error: error instanceof Error ? error.message : String(error)
          });
          throw error;
        }
      };
      import_electron30.ipcRenderer.on("remote:setAutoRunFolder", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:setAutoRunFolder", handler);
    },
    /**
     * Send response for remote set Auto Run folder
     */
    sendRemoteSetAutoRunFolderResponse: (responseChannel, result) => {
      import_electron30.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote get auto-run docs from web interface (request-response)
     */
    onRemoteGetAutoRunDocs: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch(() => {
            import_electron30.ipcRenderer.send(responseChannel, []);
          });
        } catch {
          import_electron30.ipcRenderer.send(responseChannel, []);
        }
      };
      import_electron30.ipcRenderer.on("remote:getAutoRunDocs", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:getAutoRunDocs", handler);
    },
    /**
     * Send response for remote get auto-run docs
     */
    sendRemoteGetAutoRunDocsResponse: (responseChannel, documents) => {
      import_electron30.ipcRenderer.send(responseChannel, documents);
    },
    /**
     * Subscribe to remote get auto-run doc content from web interface (request-response)
     */
    onRemoteGetAutoRunDocContent: (callback) => {
      const handler = (_, sessionId, filename, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, filename, responseChannel)).catch(() => {
            import_electron30.ipcRenderer.send(responseChannel, "");
          });
        } catch {
          import_electron30.ipcRenderer.send(responseChannel, "");
        }
      };
      import_electron30.ipcRenderer.on("remote:getAutoRunDocContent", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:getAutoRunDocContent", handler);
    },
    /**
     * Send response for remote get auto-run doc content
     */
    sendRemoteGetAutoRunDocContentResponse: (responseChannel, content) => {
      import_electron30.ipcRenderer.send(responseChannel, content);
    },
    /**
     * Subscribe to remote save auto-run doc from web interface (request-response)
     */
    onRemoteSaveAutoRunDoc: (callback) => {
      const handler = (_, sessionId, filename, content, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, filename, content, responseChannel)).catch(() => {
            import_electron30.ipcRenderer.send(responseChannel, false);
          });
        } catch {
          import_electron30.ipcRenderer.send(responseChannel, false);
        }
      };
      import_electron30.ipcRenderer.on("remote:saveAutoRunDoc", handler);
      return () => import_electron30.ipcRenderer.removeListener("remote:saveAutoRunDoc", handler);
    },
    /**
     * Send response for remote save auto-run doc
     */
    sendRemoteSaveAutoRunDocResponse: (responseChannel, success) => {
      import_electron30.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process/autoRunControlRemote.ts
var import_electron31 = require("electron");
function createAutoRunControlRemoteApi() {
  return {
    /**
     * Subscribe to Auto Run state belonging to a DIFFERENT Maestro client.
     *
     * Two producers feed this one channel. In the web-desktop (browser) build
     * the WebSocket shim maps the server's `autorun_state` packet onto it. In
     * the Electron desktop app main sends it directly, for a run owned by a
     * browser tab - the desktop is not a WebSocket client, so without that
     * forward a web-started run was invisible here for its whole duration
     * (issue #1519).
     *
     * A window is never sent its own run back, so the owner keeps its
     * controls; see `forwardAutoRunStateToDesktopWindows` in
     * `main/ipc/handlers/web.ts`.
     */
    onRemoteAutoRunStateMirror: (callback) => {
      const handler = (_, sessionId, state) => callback(sessionId, state);
      import_electron31.ipcRenderer.on("remote:autoRunStateMirror", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:autoRunStateMirror", handler);
    },
    /**
     * Subscribe to remote stop auto-run from web interface (fire-and-forget)
     */
    onRemoteStopAutoRun: (callback) => {
      const handler = (_, sessionId) => callback(sessionId);
      import_electron31.ipcRenderer.on("remote:stopAutoRun", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:stopAutoRun", handler);
    },
    /**
     * Subscribe to remote reset auto-run document tasks
     * (request-response - renderer reads/writes the document via existing autorun IPC).
     *
     * On failure we ack the channel with a fallback (so the web client doesn't hang)
     * and then rethrow so the unhandled rejection reaches Sentry via the global handler.
     */
    onRemoteResetAutoRunDocTasks: (callback) => {
      const handler = (_, sessionId, filename, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, filename, responseChannel)).catch((err) => {
            import_electron31.ipcRenderer.send(responseChannel, false);
            throw err;
          });
        } catch (err) {
          import_electron31.ipcRenderer.send(responseChannel, false);
          throw err;
        }
      };
      import_electron31.ipcRenderer.on("remote:resetAutoRunDocTasks", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:resetAutoRunDocTasks", handler);
    },
    sendRemoteResetAutoRunDocTasksResponse: (responseChannel, success) => {
      import_electron31.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote auto-run error-recovery actions (resume / skip-document / abort).
     * Each action mirrors the desktop AutoRunErrorBanner buttons.
     */
    onRemoteResumeAutoRunError: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch((err) => {
            import_electron31.ipcRenderer.send(responseChannel, false);
            throw err;
          });
        } catch (err) {
          import_electron31.ipcRenderer.send(responseChannel, false);
          throw err;
        }
      };
      import_electron31.ipcRenderer.on("remote:resumeAutoRunError", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:resumeAutoRunError", handler);
    },
    sendRemoteResumeAutoRunErrorResponse: (responseChannel, success) => {
      import_electron31.ipcRenderer.send(responseChannel, success);
    },
    onRemoteSkipAutoRunDocument: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch((err) => {
            import_electron31.ipcRenderer.send(responseChannel, false);
            throw err;
          });
        } catch (err) {
          import_electron31.ipcRenderer.send(responseChannel, false);
          throw err;
        }
      };
      import_electron31.ipcRenderer.on("remote:skipAutoRunDocument", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:skipAutoRunDocument", handler);
    },
    sendRemoteSkipAutoRunDocumentResponse: (responseChannel, success) => {
      import_electron31.ipcRenderer.send(responseChannel, success);
    },
    onRemoteAbortAutoRunError: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch((err) => {
            import_electron31.ipcRenderer.send(responseChannel, false);
            throw err;
          });
        } catch (err) {
          import_electron31.ipcRenderer.send(responseChannel, false);
          throw err;
        }
      };
      import_electron31.ipcRenderer.on("remote:abortAutoRunError", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:abortAutoRunError", handler);
    },
    sendRemoteAbortAutoRunErrorResponse: (responseChannel, success) => {
      import_electron31.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to a remote Auto Run steering verb (`maestro-cli steer-auto-run`).
     *
     * A round trip rather than a fire-and-forget send: every verb answers the
     * caller with the note it parked or took back, or with the run's notes
     * and replies, so the response channel is part of the contract.
     */
    onRemoteAutoRunSteeringCommand: (callback) => {
      const handler = (_, request, responseChannel) => callback(request, responseChannel);
      import_electron31.ipcRenderer.on("remote:autoRunSteeringCommand", handler);
      return () => import_electron31.ipcRenderer.removeListener("remote:autoRunSteeringCommand", handler);
    },
    sendRemoteAutoRunSteeringCommandResponse: (responseChannel, result) => {
      import_electron31.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/diffReviewRemote.ts
var import_electron32 = require("electron");
function createDiffReviewRemoteApi() {
  return {
    /**
     * Subscribe to a remote diff review verb. A round trip rather than a
     * fire-and-forget send: every verb answers the caller with the comment it
     * added or removed, the pending list, or what the agent was sent.
     */
    onRemoteDiffReviewCommand: (callback) => {
      const handler = (_, request, responseChannel) => callback(request, responseChannel);
      import_electron32.ipcRenderer.on("remote:diffReviewCommand", handler);
      return () => import_electron32.ipcRenderer.removeListener("remote:diffReviewCommand", handler);
    },
    sendRemoteDiffReviewCommandResponse: (responseChannel, result) => {
      import_electron32.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/playbookRemote.ts
var import_electron33 = require("electron");
function createPlaybookRemoteApi() {
  return {
    onRemoteListPlaybooks: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch((err) => {
            import_electron33.ipcRenderer.send(responseChannel, []);
            throw err;
          });
        } catch (err) {
          import_electron33.ipcRenderer.send(responseChannel, []);
          throw err;
        }
      };
      import_electron33.ipcRenderer.on("remote:listPlaybooks", handler);
      return () => import_electron33.ipcRenderer.removeListener("remote:listPlaybooks", handler);
    },
    sendRemoteListPlaybooksResponse: (responseChannel, playbooks) => {
      import_electron33.ipcRenderer.send(responseChannel, playbooks);
    },
    onRemoteCreatePlaybook: (callback) => {
      const handler = (_, sessionId, playbook, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, playbook, responseChannel)).catch((err) => {
            import_electron33.ipcRenderer.send(responseChannel, null);
            throw err;
          });
        } catch (err) {
          import_electron33.ipcRenderer.send(responseChannel, null);
          throw err;
        }
      };
      import_electron33.ipcRenderer.on("remote:createPlaybook", handler);
      return () => import_electron33.ipcRenderer.removeListener("remote:createPlaybook", handler);
    },
    sendRemoteCreatePlaybookResponse: (responseChannel, playbook) => {
      import_electron33.ipcRenderer.send(responseChannel, playbook);
    },
    onRemoteUpdatePlaybook: (callback) => {
      const handler = (_, sessionId, playbookId, updates, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, playbookId, updates, responseChannel)).catch(
            (err) => {
              import_electron33.ipcRenderer.send(responseChannel, null);
              throw err;
            }
          );
        } catch (err) {
          import_electron33.ipcRenderer.send(responseChannel, null);
          throw err;
        }
      };
      import_electron33.ipcRenderer.on("remote:updatePlaybook", handler);
      return () => import_electron33.ipcRenderer.removeListener("remote:updatePlaybook", handler);
    },
    sendRemoteUpdatePlaybookResponse: (responseChannel, playbook) => {
      import_electron33.ipcRenderer.send(responseChannel, playbook);
    },
    onRemoteDeletePlaybook: (callback) => {
      const handler = (_, sessionId, playbookId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, playbookId, responseChannel)).catch((err) => {
            import_electron33.ipcRenderer.send(responseChannel, false);
            throw err;
          });
        } catch (err) {
          import_electron33.ipcRenderer.send(responseChannel, false);
          throw err;
        }
      };
      import_electron33.ipcRenderer.on("remote:deletePlaybook", handler);
      return () => import_electron33.ipcRenderer.removeListener("remote:deletePlaybook", handler);
    },
    sendRemoteDeletePlaybookResponse: (responseChannel, success) => {
      import_electron33.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process/sessionCrudRemote.ts
var import_electron34 = require("electron");
function createSessionCrudRemoteApi() {
  return {
    /**
     * Subscribe to remote create-worktree-agent from the CLI. Creates a new
     * agent in a git worktree branched off a parent agent, without Auto Run.
     */
    onRemoteCreateWorktreeSession: (callback) => {
      const handler = (_, parentSessionId, config, responseChannel, background) => {
        try {
          Promise.resolve(
            callback(parentSessionId, config, responseChannel, background === true)
          ).catch((error) => {
            import_electron34.ipcRenderer.send(responseChannel, {
              success: false,
              error: error instanceof Error ? error.message : String(error)
            });
          });
        } catch (error) {
          import_electron34.ipcRenderer.send(responseChannel, {
            success: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };
      import_electron34.ipcRenderer.on("remote:createWorktreeSession", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:createWorktreeSession", handler);
    },
    /**
     * Send response for remote create-worktree-agent
     */
    sendRemoteCreateWorktreeSessionResponse: (responseChannel, result) => {
      import_electron34.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote create session from web interface
     * Uses request-response pattern with a unique responseChannel
     *
     * `background` is the last argument and must be forwarded: the renderer
     * gates its Left Bar switch on it, and a handler that stops at
     * `responseChannel` silently turns every `create-agent --background` back
     * into a foreground create (issue #1496).
     */
    onRemoteCreateSession: (callback) => {
      const handler = (_, name, toolType, cwd, groupId, config, responseChannel, background) => callback(name, toolType, cwd, groupId, config, responseChannel, background);
      import_electron34.ipcRenderer.on("remote:createSession", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:createSession", handler);
    },
    /**
     * Send response for remote create session
     */
    sendRemoteCreateSessionResponse: (responseChannel, result) => {
      import_electron34.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote delete session from web interface (fire-and-forget)
     */
    onRemoteDeleteSession: (callback) => {
      const handler = (_, sessionId) => callback(sessionId);
      import_electron34.ipcRenderer.on("remote:deleteSession", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:deleteSession", handler);
    },
    /**
     * Subscribe to remote rename session from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteRenameSession: (callback) => {
      const handler = (_, sessionId, newName, responseChannel) => callback(sessionId, newName, responseChannel);
      import_electron34.ipcRenderer.on("remote:renameSession", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:renameSession", handler);
    },
    /**
     * Send response for remote rename session
     */
    sendRemoteRenameSessionResponse: (responseChannel, success) => {
      import_electron34.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote update session cwd from CLI/web.
     * Uses request-response pattern with a unique responseChannel; the
     * renderer responds with { success, error? } so the caller can surface
     * the reason a cwd change was refused (e.g. agent still running).
     */
    onRemoteUpdateSessionCwd: (callback) => {
      const handler = (_, sessionId, newCwd, responseChannel) => callback(sessionId, newCwd, responseChannel);
      import_electron34.ipcRenderer.on("remote:updateSessionCwd", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:updateSessionCwd", handler);
    },
    /**
     * Send response for remote update session cwd
     */
    sendRemoteUpdateSessionCwdResponse: (responseChannel, result) => {
      import_electron34.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote requests to update an agent's SSH execution config.
     * The renderer merges the partial patch and responds with { success, error? }
     * so the caller can surface why an update was refused (e.g. agent running).
     */
    onRemoteUpdateSessionSsh: (callback) => {
      const handler = (_, sessionId, sshPatch, responseChannel) => callback(sessionId, sshPatch, responseChannel);
      import_electron34.ipcRenderer.on("remote:updateSessionSsh", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:updateSessionSsh", handler);
    },
    /**
     * Send response for remote update session SSH config
     */
    sendRemoteUpdateSessionSshResponse: (responseChannel, result) => {
      import_electron34.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote requests to update an agent's editable per-session
     * config (nudge/new-session message, custom path/args/env vars, model,
     * effort, context window, Claude token source). The renderer merges the
     * partial patch and responds with { success, error? }.
     */
    onRemoteUpdateSessionConfig: (callback) => {
      const handler = (_, sessionId, configPatch, responseChannel) => callback(sessionId, configPatch, responseChannel);
      import_electron34.ipcRenderer.on("remote:updateSessionConfig", handler);
      return () => import_electron34.ipcRenderer.removeListener("remote:updateSessionConfig", handler);
    },
    /**
     * Send response for remote update session config
     */
    sendRemoteUpdateSessionConfigResponse: (responseChannel, result) => {
      import_electron34.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/groupCrudRemote.ts
var import_electron35 = require("electron");
function createGroupCrudRemoteApi() {
  return {
    /**
     * Subscribe to remote create group from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteCreateGroup: (callback) => {
      const handler = (_, name, emoji, parentGroupId, appearance, responseChannel) => {
        callback(name, emoji, parentGroupId, appearance ?? {}, responseChannel);
      };
      import_electron35.ipcRenderer.on("remote:createGroup", handler);
      return () => import_electron35.ipcRenderer.removeListener("remote:createGroup", handler);
    },
    /**
     * Send response for remote create group
     */
    sendRemoteCreateGroupResponse: (responseChannel, result) => {
      import_electron35.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote rename group from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteRenameGroup: (callback) => {
      const handler = (_, groupId, name, responseChannel) => callback(groupId, name, responseChannel);
      import_electron35.ipcRenderer.on("remote:renameGroup", handler);
      return () => import_electron35.ipcRenderer.removeListener("remote:renameGroup", handler);
    },
    /**
     * Send response for remote rename group
     */
    sendRemoteRenameGroupResponse: (responseChannel, success) => {
      import_electron35.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote group updates (name / appearance / parent).
     * Uses request-response pattern with a unique responseChannel.
     */
    onRemoteUpdateGroup: (callback) => {
      const handler = (_, groupId, update, responseChannel) => callback(groupId, update, responseChannel);
      import_electron35.ipcRenderer.on("remote:updateGroup", handler);
      return () => import_electron35.ipcRenderer.removeListener("remote:updateGroup", handler);
    },
    /**
     * Send response for remote update group
     */
    sendRemoteUpdateGroupResponse: (responseChannel, success) => {
      import_electron35.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote delete group from web interface (fire-and-forget)
     */
    onRemoteDeleteGroup: (callback) => {
      const handler = (_, groupId) => callback(groupId);
      import_electron35.ipcRenderer.on("remote:deleteGroup", handler);
      return () => import_electron35.ipcRenderer.removeListener("remote:deleteGroup", handler);
    },
    /**
     * Subscribe to remote move session to group from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteMoveSessionToGroup: (callback) => {
      const handler = (_, sessionId, groupId, responseChannel) => callback(sessionId, groupId, responseChannel);
      import_electron35.ipcRenderer.on("remote:moveSessionToGroup", handler);
      return () => import_electron35.ipcRenderer.removeListener("remote:moveSessionToGroup", handler);
    },
    /**
     * Send response for remote move session to group
     */
    sendRemoteMoveSessionToGroupResponse: (responseChannel, success) => {
      import_electron35.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process/gitRemote.ts
var import_electron36 = require("electron");
function createGitRemoteApi() {
  return {
    /**
     * Subscribe to remote get git status from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteGetGitStatus: (callback) => {
      const handler = (_, sessionId, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, responseChannel)).catch(() => {
            import_electron36.ipcRenderer.send(responseChannel, { branch: "", files: [], ahead: 0, behind: 0 });
          });
        } catch {
          import_electron36.ipcRenderer.send(responseChannel, { branch: "", files: [], ahead: 0, behind: 0 });
        }
      };
      import_electron36.ipcRenderer.on("remote:getGitStatus", handler);
      return () => import_electron36.ipcRenderer.removeListener("remote:getGitStatus", handler);
    },
    /**
     * Send response for remote get git status
     */
    sendRemoteGetGitStatusResponse: (responseChannel, result) => {
      import_electron36.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote get git diff from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteGetGitDiff: (callback) => {
      const handler = (_, sessionId, filePath, responseChannel) => {
        try {
          Promise.resolve(callback(sessionId, filePath, responseChannel)).catch(() => {
            import_electron36.ipcRenderer.send(responseChannel, { diff: "", files: [] });
          });
        } catch {
          import_electron36.ipcRenderer.send(responseChannel, { diff: "", files: [] });
        }
      };
      import_electron36.ipcRenderer.on("remote:getGitDiff", handler);
      return () => import_electron36.ipcRenderer.removeListener("remote:getGitDiff", handler);
    },
    /**
     * Send response for remote get git diff
     */
    sendRemoteGetGitDiffResponse: (responseChannel, result) => {
      import_electron36.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/process/groupChatRemote.ts
var import_electron37 = require("electron");
function createGroupChatRemoteApi() {
  return {
    /**
     * Subscribe to remote get group chats from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteGetGroupChats: (callback) => {
      const handler = (_, responseChannel) => callback(responseChannel);
      import_electron37.ipcRenderer.on("remote:getGroupChats", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:getGroupChats", handler);
    },
    /**
     * Send response for remote get group chats
     */
    sendRemoteGetGroupChatsResponse: (responseChannel, result) => {
      import_electron37.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote start group chat from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteStartGroupChat: (callback) => {
      const handler = (_, topic, participantIds, responseChannel, options) => callback(topic, participantIds, responseChannel, options);
      import_electron37.ipcRenderer.on("remote:startGroupChat", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:startGroupChat", handler);
    },
    /**
     * Send response for remote start group chat
     */
    sendRemoteStartGroupChatResponse: (responseChannel, result) => {
      import_electron37.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote get group chat state from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteGetGroupChatState: (callback) => {
      const handler = (_, chatId, responseChannel) => callback(chatId, responseChannel);
      import_electron37.ipcRenderer.on("remote:getGroupChatState", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:getGroupChatState", handler);
    },
    /**
     * Send response for remote get group chat state
     */
    sendRemoteGetGroupChatStateResponse: (responseChannel, result) => {
      import_electron37.ipcRenderer.send(responseChannel, result);
    },
    /**
     * Subscribe to remote stop group chat from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteStopGroupChat: (callback) => {
      const handler = (_, chatId, responseChannel) => callback(chatId, responseChannel);
      import_electron37.ipcRenderer.on("remote:stopGroupChat", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:stopGroupChat", handler);
    },
    /**
     * Send response for remote stop group chat
     */
    sendRemoteStopGroupChatResponse: (responseChannel, success) => {
      import_electron37.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote archive/unarchive group chat (maestro-cli group-chat archive)
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteArchiveGroupChat: (callback) => {
      const handler = (_, chatId, archived, responseChannel) => callback(chatId, archived, responseChannel);
      import_electron37.ipcRenderer.on("remote:archiveGroupChat", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:archiveGroupChat", handler);
    },
    /**
     * Send response for remote archive group chat
     */
    sendRemoteArchiveGroupChatResponse: (responseChannel, success) => {
      import_electron37.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote send group chat message from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteSendGroupChatMessage: (callback) => {
      const handler = (_, chatId, message, responseChannel) => callback(chatId, message, responseChannel);
      import_electron37.ipcRenderer.on("remote:sendGroupChatMessage", handler);
      return () => import_electron37.ipcRenderer.removeListener("remote:sendGroupChatMessage", handler);
    },
    /**
     * Send response for remote send group chat message
     */
    sendRemoteSendGroupChatMessageResponse: (responseChannel, success) => {
      import_electron37.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process/contextOpsRemote.ts
var import_electron38 = require("electron");
function createContextOpsRemoteApi() {
  return {
    /**
     * Subscribe to remote merge context from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteMergeContext: (callback) => {
      const handler = (_, sourceSessionId, targetSessionId, responseChannel) => callback(sourceSessionId, targetSessionId, responseChannel);
      import_electron38.ipcRenderer.on("remote:mergeContext", handler);
      return () => import_electron38.ipcRenderer.removeListener("remote:mergeContext", handler);
    },
    /**
     * Send response for remote merge context
     */
    sendRemoteMergeContextResponse: (responseChannel, success) => {
      import_electron38.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote transfer context from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteTransferContext: (callback) => {
      const handler = (_, sourceSessionId, targetSessionId, responseChannel) => callback(sourceSessionId, targetSessionId, responseChannel);
      import_electron38.ipcRenderer.on("remote:transferContext", handler);
      return () => import_electron38.ipcRenderer.removeListener("remote:transferContext", handler);
    },
    /**
     * Send response for remote transfer context
     */
    sendRemoteTransferContextResponse: (responseChannel, success) => {
      import_electron38.ipcRenderer.send(responseChannel, success);
    },
    /**
     * Subscribe to remote summarize context from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteSummarizeContext: (callback) => {
      const handler = (_, sessionId, responseChannel) => callback(sessionId, responseChannel);
      import_electron38.ipcRenderer.on("remote:summarizeContext", handler);
      return () => import_electron38.ipcRenderer.removeListener("remote:summarizeContext", handler);
    },
    /**
     * Send response for remote summarize context
     */
    sendRemoteSummarizeContextResponse: (responseChannel, success) => {
      import_electron38.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process/settingsRemote.ts
var import_electron39 = require("electron");
function createSettingsRemoteApi() {
  return {
    /**
     * Subscribe to remote set setting from web interface
     * Uses request-response pattern with a unique responseChannel
     */
    onRemoteSetSetting: (callback) => {
      const handler = (_, key, value, responseChannel) => callback(key, value, responseChannel);
      import_electron39.ipcRenderer.on("remote:setSetting", handler);
      return () => import_electron39.ipcRenderer.removeListener("remote:setSetting", handler);
    },
    /**
     * Send response for remote set setting
     */
    sendRemoteSetSettingResponse: (responseChannel, success) => {
      import_electron39.ipcRenderer.send(responseChannel, success);
    }
  };
}

// src/main/preload/process.ts
function createProcessApi() {
  return {
    ...createProcessCoreApi(),
    ...createCommandRemoteApi(),
    ...createTabRemoteApi(),
    ...createNotificationRemoteApi(),
    ...createCadenzaMovementRemoteApi(),
    ...createBrowserTabRemoteApi(),
    ...createQueueRemoteApi(),
    ...createAutoRunConfigRemoteApi(),
    ...createSessionCrudRemoteApi(),
    ...createAutoRunControlRemoteApi(),
    ...createDiffReviewRemoteApi(),
    ...createPlaybookRemoteApi(),
    ...createSettingsRemoteApi(),
    ...createGroupCrudRemoteApi(),
    ...createGitRemoteApi(),
    ...createGroupChatRemoteApi(),
    ...createContextOpsRemoteApi(),
    ...createGistRemoteApi(),
    ...createCueRemoteApi()
  };
}

// src/main/preload/git.ts
var import_electron40 = require("electron");
function createGitApi() {
  return {
    /**
     * Get git status for a repository
     */
    status: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:status", cwd, sshRemoteId, remoteCwd),
    /**
     * Get git diff for a repository or specific file
     */
    diff: (cwd, file, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:diff", cwd, file, sshRemoteId, remoteCwd),
    /**
     * Check if a directory is a git repository
     */
    isRepo: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:isRepo", cwd, sshRemoteId, remoteCwd),
    /**
     * Initialize a new git repository at the given directory.
     */
    init: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:init", cwd, sshRemoteId, remoteCwd),
    /**
     * Stage all changes and commit them. A clean tree returns
     * { success: true, committed: false } (not an error).
     */
    commitAll: (cwd, message, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:commitAll", cwd, message, sshRemoteId, remoteCwd),
    /**
     * Get git diff numstat
     */
    numstat: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:numstat", cwd, sshRemoteId, remoteCwd),
    /**
     * Get current branch name
     */
    branch: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:branch", cwd, sshRemoteId, remoteCwd),
    /**
     * Get list of all branches
     */
    branches: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:branches", cwd, sshRemoteId, remoteCwd),
    /**
     * Get list of tags
     */
    tags: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:tags", cwd, sshRemoteId, remoteCwd),
    /**
     * Get remote URL
     */
    remote: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:remote", cwd, sshRemoteId, remoteCwd),
    /**
     * Get comprehensive git info (branch, remote, ahead/behind, changes)
     */
    info: (cwd, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:info", cwd, sshRemoteId, remoteCwd),
    /**
     * Get git log with optional limit and search
     */
    log: (cwd, options, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:log", cwd, options, sshRemoteId),
    /**
     * Get topology graph data (commits with parent hashes) for graph rendering
     */
    graph: (cwd, options, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:graph", cwd, options, sshRemoteId, remoteCwd),
    /**
     * Switch the current working tree to an existing branch.
     * Returns success=false on dirty working tree (stderr contains git's message).
     */
    switchBranch: (cwd, branchName, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:switch", cwd, branchName, sshRemoteId, remoteCwd),
    /**
     * Run a network git operation (pull/push/fetch), streaming its output.
     *
     * Subscribe with `onCommandOutput` BEFORE calling this: chunks start
     * arriving as soon as the child process writes them.
     */
    runCommand: (options) => import_electron40.ipcRenderer.invoke("git:runCommand", options),
    /**
     * Terminate an in-flight `runCommand`.
     */
    cancelCommand: (runId) => import_electron40.ipcRenderer.invoke("git:cancelCommand", runId),
    /**
     * Subscribe to streamed output from `runCommand`. Returns an unsubscribe.
     */
    onCommandOutput: (callback) => {
      const handler = (_event, data) => callback(data);
      import_electron40.ipcRenderer.on("git:commandOutput", handler);
      return () => import_electron40.ipcRenderer.removeListener("git:commandOutput", handler);
    },
    /**
     * Check out a branch in the session's working tree.
     * Pass `createTracking` for a branch that only exists on origin.
     */
    checkoutBranch: (cwd, branch, createTracking, sshRemoteId, remoteCwd) => import_electron40.ipcRenderer.invoke("git:checkoutBranch", cwd, branch, createTracking, sshRemoteId, remoteCwd),
    /**
     * Get commit count
     */
    commitCount: (cwd, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:commitCount", cwd, sshRemoteId),
    /**
     * Show a specific commit
     */
    show: (cwd, hash, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:show", cwd, hash, sshRemoteId),
    /**
     * Show file content at a specific ref
     */
    showFile: (cwd, ref, filePath) => import_electron40.ipcRenderer.invoke("git:showFile", cwd, ref, filePath),
    // Git worktree operations for Auto Run parallelization
    // All worktree operations support SSH remote execution via optional sshRemoteId parameter
    /**
     * Get worktree information
     */
    worktreeInfo: (worktreePath, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:worktreeInfo", worktreePath, sshRemoteId),
    /**
     * Get the root of a git repository
     */
    getRepoRoot: (cwd, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:getRepoRoot", cwd, sshRemoteId),
    /**
     * Setup a worktree (create if needed).
     *
     * `baseBranch` is honored only when the named branch does not already exist;
     * it is forwarded as the third positional arg to `git worktree add -b`.
     * Omitting it preserves the historical behavior of branching from the main
     * repo's current HEAD.
     */
    worktreeSetup: (mainRepoCwd, worktreePath, branchName, sshRemoteId, baseBranch) => import_electron40.ipcRenderer.invoke(
      "git:worktreeSetup",
      mainRepoCwd,
      worktreePath,
      branchName,
      sshRemoteId,
      baseBranch
    ),
    /**
     * Run the configured post-create setup script inside a new worktree.
     * A blank script resolves to `{ success: true, ran: false }`.
     */
    worktreeRunSetup: (script, context, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:worktreeRunSetup", script, context, sshRemoteId),
    /**
     * Checkout a branch in a worktree
     */
    worktreeCheckout: (worktreePath, branchName, createIfMissing, sshRemoteId) => import_electron40.ipcRenderer.invoke(
      "git:worktreeCheckout",
      worktreePath,
      branchName,
      createIfMissing,
      sshRemoteId
    ),
    /**
     * Create a GitHub PR
     */
    createPR: (worktreePath, baseBranch, title, body, ghPath, sshRemoteId) => import_electron40.ipcRenderer.invoke(
      "git:createPR",
      worktreePath,
      baseBranch,
      title,
      body,
      ghPath,
      sshRemoteId
    ),
    /**
     * Get the default branch of a repository
     */
    getDefaultBranch: (cwd, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:getDefaultBranch", cwd, sshRemoteId),
    /**
     * Check if GitHub CLI is installed and authenticated
     */
    checkGhCli: (ghPath) => import_electron40.ipcRenderer.invoke("git:checkGhCli", ghPath),
    /**
     * Create a GitHub Gist from file content
     */
    createGist: (filename, content, description, isPublic, ghPath) => import_electron40.ipcRenderer.invoke("git:createGist", filename, content, description, isPublic, ghPath),
    /**
     * List all worktrees for a git repository
     * Supports SSH remote execution via optional sshRemoteId parameter
     * Passing basePath resolves SSH directory aliases for safe reconciliation.
     */
    listWorktrees: (cwd, sshRemoteId, basePath, sessionPaths) => import_electron40.ipcRenderer.invoke("git:listWorktrees", cwd, sshRemoteId, basePath, sessionPaths),
    /**
     * Scan a directory for subdirectories that are git repositories or worktrees
     * Supports SSH remote execution via optional sshRemoteId parameter
     */
    scanWorktreeDirectory: (parentPath, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:scanWorktreeDirectory", parentPath, sshRemoteId),
    /**
     * Watch a worktree directory for new worktrees
     * Note: File watching is not available for SSH remote sessions.
     * For remote sessions, returns isRemote: true indicating polling should be used instead.
     */
    watchWorktreeDirectory: (sessionId, worktreePath, sshRemoteId) => import_electron40.ipcRenderer.invoke("git:watchWorktreeDirectory", sessionId, worktreePath, sshRemoteId),
    /**
     * Stop watching a worktree directory
     */
    unwatchWorktreeDirectory: (sessionId) => import_electron40.ipcRenderer.invoke("git:unwatchWorktreeDirectory", sessionId),
    /**
     * Remove a worktree directory from disk
     */
    removeWorktree: (worktreePath, force) => import_electron40.ipcRenderer.invoke("git:removeWorktree", worktreePath, force),
    /**
     * Subscribe to discovered worktrees
     */
    onWorktreeDiscovered: (callback) => {
      const handler = (_event, data) => callback(data);
      import_electron40.ipcRenderer.on("worktree:discovered", handler);
      return () => import_electron40.ipcRenderer.removeListener("worktree:discovered", handler);
    },
    onWorktreeRemoved: (callback) => {
      const handler = (_event, data) => callback(data);
      import_electron40.ipcRenderer.on("worktree:removed", handler);
      return () => import_electron40.ipcRenderer.removeListener("worktree:removed", handler);
    }
  };
}

// src/main/preload/feedback.ts
var import_electron41 = require("electron");
function createFeedbackApi() {
  return {
    checkGhAuth: (options) => import_electron41.ipcRenderer.invoke("feedback:check-gh-auth", { fresh: options?.fresh === true }),
    getGhLoginCommand: () => import_electron41.ipcRenderer.invoke("feedback:gh-login-command"),
    submit: (payload) => import_electron41.ipcRenderer.invoke("feedback:submit", {
      ...payload,
      attachments: payload.attachments ?? []
    }),
    composePrompt: (feedbackText, attachments = []) => import_electron41.ipcRenderer.invoke("feedback:compose-prompt", { feedbackText, attachments }),
    getConversationPrompt: () => import_electron41.ipcRenderer.invoke("feedback:get-conversation-prompt"),
    submitConversation: (payload) => import_electron41.ipcRenderer.invoke("feedback:submit-conversation", payload),
    searchIssues: (query) => import_electron41.ipcRenderer.invoke("feedback:search-issues", { query }),
    subscribeIssue: (issueNumber, comment) => import_electron41.ipcRenderer.invoke("feedback:subscribe-issue", { issueNumber, comment }),
    drafts: {
      list: () => import_electron41.ipcRenderer.invoke("feedback:drafts:list"),
      save: (draft) => import_electron41.ipcRenderer.invoke("feedback:drafts:save", draft),
      delete: (id) => import_electron41.ipcRenderer.invoke("feedback:drafts:delete", { id })
    },
    issues: {
      list: () => import_electron41.ipcRenderer.invoke("feedback:issues:list"),
      delete: (issueNumber) => import_electron41.ipcRenderer.invoke("feedback:issues:delete", { number: issueNumber }),
      refreshStates: () => import_electron41.ipcRenderer.invoke("feedback:issues:refresh-states")
    },
    listAccounts: () => import_electron41.ipcRenderer.invoke("feedback:list-accounts"),
    rememberAccount: (key) => import_electron41.ipcRenderer.invoke("feedback:remember-account", { key })
  };
}

// src/main/preload/fs.ts
var import_electron42 = require("electron");
function createFsApi() {
  return {
    /**
     * Get the user's home directory
     */
    homeDir: () => import_electron42.ipcRenderer.invoke("fs:homeDir"),
    /**
     * Read directory contents
     */
    readDir: (dirPath, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:readDir", dirPath, sshRemoteId),
    /**
     * Enumerate a remote directory tree in a single SSH round-trip.
     * Returns flat lists of directory and file paths relative to `rootPath`.
     * SSH-only - local trees go through `readDirTree`.
     */
    listTreeRemote: (rootPath, sshRemoteId, options) => import_electron42.ipcRenderer.invoke("fs:listTreeRemote", rootPath, sshRemoteId, options),
    /**
     * Read file contents.
     *
     * For SSH remote files, pass `requestId` to make the read cancellable -
     * call `cancelReadFile(requestId)` to abort the underlying ssh+cat process.
     * Cancelled reads resolve to null.
     */
    readFile: (filePath, sshRemoteId, requestId) => import_electron42.ipcRenderer.invoke("fs:readFile", filePath, sshRemoteId, requestId),
    /**
     * Cancel an in-flight remote `readFile` by requestId. No-op if unknown.
     */
    cancelReadFile: (requestId) => import_electron42.ipcRenderer.invoke("fs:cancelReadFile", requestId),
    /**
     * Download a remote SSH file to the local disk (binary-safe). Omit
     * `localDestPath` to write to a temp dir (e.g. to then open in the default
     * app); pass a path for a user-chosen save location. Resolves with the
     * absolute path the file was written to.
     */
    downloadRemoteFile: (remotePath, sshRemoteId, localDestPath) => import_electron42.ipcRenderer.invoke("fs:downloadRemoteFile", remotePath, sshRemoteId, localDestPath),
    /**
     * Write file contents
     */
    writeFile: (filePath, content, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:writeFile", filePath, content, sshRemoteId),
    /**
     * Write a base64 data URL (e.g. `data:image/png;base64,...`) to disk as
     * raw binary. Use this for images/binary payloads; `writeFile` encodes
     * content as UTF-8 and would corrupt binary data.
     */
    writeImageFile: (filePath, dataUrl, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:writeImageFile", filePath, dataUrl, sshRemoteId),
    /**
     * Create a directory (recursive)
     */
    mkdir: (dirPath, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:mkdir", dirPath, sshRemoteId),
    /**
     * Get file/directory stats. Resolves to null when the path does not exist.
     */
    stat: (filePath, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:stat", filePath, sshRemoteId),
    /**
     * Walk a local directory tree in a single round-trip.
     *
     * Prefer this over recursing with {@link readDir} from the renderer: a
     * per-directory walk costs one IPC round-trip per folder, and on a large
     * tree those round-trips - not the disk - are the entire load time.
     * SSH trees use `listTreeRemote` instead.
     */
    readDirTree: (dirPath, options) => import_electron42.ipcRenderer.invoke("fs:readDirTree", dirPath, options),
    /**
     * Get directory size information
     */
    directorySize: (dirPath, sshRemoteId, ignorePatterns, honorGitignore) => import_electron42.ipcRenderer.invoke("fs:directorySize", dirPath, sshRemoteId, ignorePatterns, honorGitignore),
    /**
     * Fetch an image from URL and return as base64
     */
    fetchImageAsBase64: (url) => import_electron42.ipcRenderer.invoke("fs:fetchImageAsBase64", url),
    /**
     * Rename a file or directory
     */
    rename: (oldPath, newPath, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:rename", oldPath, newPath, sshRemoteId),
    /**
     * Delete a file or directory
     */
    delete: (targetPath, options) => import_electron42.ipcRenderer.invoke("fs:delete", targetPath, options),
    /**
     * Delete a batch of files/directories in a single IPC call.
     *
     * Prefer this over looping `delete` for a multi-selection: one round
     * trip instead of N, deletes overlapped locally, and collapsed into a
     * single remote `rm` over SSH.
     *
     * Resolves with one entry per input path (in input order) rather than
     * rejecting on the first failure, so a partially-successful batch still
     * reports exactly which paths survived.
     */
    deleteMany: (targetPaths, options) => import_electron42.ipcRenderer.invoke("fs:deleteMany", targetPaths, options),
    /**
     * Zip a folder into a `.zip` written beside it in its parent directory.
     * The archive is named after the folder, falling back to `name-1.zip`,
     * `name-2.zip`, ... when that name is taken. Resolves with the absolute
     * path and the file name of the archive that was created.
     */
    compressFolder: (folderPath, options) => import_electron42.ipcRenderer.invoke("fs:compressFolder", folderPath, options),
    /**
     * Count files and folders in a directory
     */
    countItems: (dirPath, sshRemoteId) => import_electron42.ipcRenderer.invoke("fs:countItems", dirPath, sshRemoteId),
    /**
     * Copy a file or folder from an arbitrary source path into a destination
     * path. Used by drag-and-drop import of OS files into the file tree. The
     * source is always a local OS path; pass `sshRemoteId` to upload it to a
     * remote host (the file panel is showing a remote session). Pass
     * `overwrite: true` to replace an existing destination.
     */
    copyPath: (sourcePath, destPath, options) => import_electron42.ipcRenderer.invoke("fs:copyPath", sourcePath, destPath, options),
    /**
     * Start an OS-level file drag-out (drag a file from the file panel to
     * Finder/Explorer). `paths` are absolute LOCAL paths that must exist on
     * disk - for remote files the caller downloads to a temp file first and
     * passes that. Fire-and-forget: it hooks into the live drag gesture via
     * Electron's `startDrag`, so it must be invoked from the row's `dragstart`.
     */
    startDragOut: (paths) => {
      import_electron42.ipcRenderer.send("fs:startDragOut", paths);
    },
    /**
     * Resolve the absolute filesystem path of a dropped/selected `File`.
     * Electron removed the non-standard `File.path` property; `webUtils`
     * is the supported replacement and must be called from the preload
     * context. Returns an empty string for files with no backing path
     * (e.g. synthesized File objects).
     */
    getPathForFile: (file) => {
      try {
        return import_electron42.webUtils.getPathForFile(file);
      } catch {
        return "";
      }
    }
  };
}

// src/main/preload/parquet.ts
var import_electron43 = require("electron");
function createParquetApi() {
  return {
    /**
     * Open a parquet file and read its schema. Returns a handle used by
     * every subsequent call. Reads only the footer, so the cost is
     * independent of file size.
     */
    open: (filePath, sshRemoteId) => import_electron43.ipcRenderer.invoke("parquet:open", filePath, sshRemoteId),
    /**
     * Fetch one window of rows. A result with `complete: false` means the
     * scan hit its time budget mid-file: ask again to continue it.
     */
    query: (request) => import_electron43.ipcRenderer.invoke("parquet:query", request),
    /** Write the current match set to a local file as CSV or JSON Lines. */
    export: (options) => import_electron43.ipcRenderer.invoke("parquet:export", options),
    /** Release the file handle and its cached scan. */
    close: (handle) => import_electron43.ipcRenderer.invoke("parquet:close", handle),
    /**
     * Subscribe to remote-copy progress, emitted only while `open()` is
     * pulling an SSH-backed file across. Returns an unsubscribe function.
     *
     * Fires with `done: true` exactly once per open, including for a file
     * already in the cache, so a listener always sees a terminal event and
     * never leaves a progress bar stuck on screen.
     */
    onFetchProgress: (callback) => {
      const listener = (_event, progress) => callback(progress);
      import_electron43.ipcRenderer.on("parquet:fetchProgress", listener);
      return () => {
        import_electron43.ipcRenderer.removeListener("parquet:fetchProgress", listener);
      };
    }
  };
}

// src/main/preload/agents.ts
var import_electron44 = require("electron");

// src/shared/agentCapabilities.ts
var SNAPSHOT_UPDATED_CHANNEL = "agents:snapshot-updated";

// src/shared/agentModelsRefresh.ts
var MODELS_REFRESHED_CHANNEL = "agents:modelsRefreshed";

// src/main/preload/agents.ts
function createAgentsApi() {
  return {
    /**
     * Detect available agents
     */
    detect: (sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:detect", sshRemoteId),
    /**
     * Refresh agent detection (optionally for a specific agent)
     */
    refresh: (agentId, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:refresh", agentId, sshRemoteId),
    /**
     * Get a specific agent's configuration.
     * When sshRemoteId is provided, detects the agent on the remote host
     * instead of locally (with a 10s timeout).
     */
    get: (agentId, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:get", agentId, sshRemoteId),
    /**
     * Get an agent's capabilities
     */
    getCapabilities: (agentId) => import_electron44.ipcRenderer.invoke("agents:getCapabilities", agentId),
    /**
     * Get capabilities for every known agent type in one round trip.
     * Used to prime the renderer capability cache at startup so background
     * work (CLI dispatch) is not judged against an empty cache.
     */
    getAllCapabilities: () => import_electron44.ipcRenderer.invoke("agents:getAllCapabilities"),
    /**
     * Get an agent's full configuration
     */
    getConfig: (agentId) => import_electron44.ipcRenderer.invoke("agents:getConfig", agentId),
    /**
     * Set an agent's configuration
     */
    setConfig: (agentId, config) => import_electron44.ipcRenderer.invoke("agents:setConfig", agentId, config),
    /**
     * Get a specific configuration value for an agent
     */
    getConfigValue: (agentId, key) => import_electron44.ipcRenderer.invoke("agents:getConfigValue", agentId, key),
    /**
     * Set a specific configuration value for an agent
     */
    setConfigValue: (agentId, key, value) => import_electron44.ipcRenderer.invoke("agents:setConfigValue", agentId, key, value),
    /**
     * Set a custom path for an agent
     */
    setCustomPath: (agentId, customPath) => import_electron44.ipcRenderer.invoke("agents:setCustomPath", agentId, customPath),
    /**
     * Get the custom path for an agent
     */
    getCustomPath: (agentId) => import_electron44.ipcRenderer.invoke("agents:getCustomPath", agentId),
    /**
     * Get all custom paths for all agents
     */
    getAllCustomPaths: () => import_electron44.ipcRenderer.invoke("agents:getAllCustomPaths"),
    /**
     * Set custom CLI arguments that are appended to all agent invocations
     */
    setCustomArgs: (agentId, customArgs) => import_electron44.ipcRenderer.invoke("agents:setCustomArgs", agentId, customArgs),
    /**
     * Get custom CLI arguments for an agent
     */
    getCustomArgs: (agentId) => import_electron44.ipcRenderer.invoke("agents:getCustomArgs", agentId),
    /**
     * Get all custom arguments for all agents
     */
    getAllCustomArgs: () => import_electron44.ipcRenderer.invoke("agents:getAllCustomArgs"),
    /**
     * Set custom environment variables that are passed to all agent invocations
     */
    setCustomEnvVars: (agentId, customEnvVars) => import_electron44.ipcRenderer.invoke("agents:setCustomEnvVars", agentId, customEnvVars),
    /**
     * Get custom environment variables for an agent
     */
    getCustomEnvVars: (agentId) => import_electron44.ipcRenderer.invoke("agents:getCustomEnvVars", agentId),
    /**
     * Get all custom environment variables for all agents
     */
    getAllCustomEnvVars: () => import_electron44.ipcRenderer.invoke("agents:getAllCustomEnvVars"),
    /**
     * Return locally configured Claude and Codex account paths without
     * enumerating provider directories on disk.
     */
    getKnownAuthDirs: () => import_electron44.ipcRenderer.invoke("agents:getKnownAuthDirs"),
    /**
     * Return env-var NAMES the user has already set, per provider and
     * globally, for the name suggestions in the env-var editors. Values are
     * deliberately left behind: several of them are credentials.
     */
    getKnownEnvVarKeys: () => import_electron44.ipcRenderer.invoke("agents:getKnownEnvVarKeys"),
    /**
     * Discover available models for agents that support model selection
     * (e.g., OpenCode with Ollama)
     */
    getModels: (agentId, forceRefresh, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:getModels", agentId, forceRefresh, sshRemoteId),
    getAntigravityModelCatalog: (forceRefresh = false, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:getAntigravityModelCatalog", forceRefresh, sshRemoteId),
    getModelCapabilities: (agentId, customPath, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:getModelCapabilities", agentId, customPath, sshRemoteId),
    /**
     * Subscribe to forced model discoveries from ANY surface (Settings, a
     * picker's refresh button, `maestro-cli models --refresh`). The payload
     * carries the fresh list. Returns an unsubscribe fn.
     */
    onModelsRefreshed: (callback) => {
      const handler = (_, payload) => callback(payload);
      import_electron44.ipcRenderer.on(MODELS_REFRESHED_CHANNEL, handler);
      return () => import_electron44.ipcRenderer.removeListener(MODELS_REFRESHED_CHANNEL, handler);
    },
    /**
     * Discover available values for a dynamic select config option
     */
    getConfigOptions: (agentId, optionKey, forceRefresh) => import_electron44.ipcRenderer.invoke("agents:getConfigOptions", agentId, optionKey, forceRefresh),
    /**
     * Discover available slash commands for an agent.
     * Returns objects with name, optional prompt (OpenCode custom commands),
     * and optional description (Claude Code skill frontmatter).
     */
    discoverSlashCommands: (agentId, cwd, customPath, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:discoverSlashCommands", agentId, cwd, customPath, sshRemoteId),
    /**
     * Get the persisted capability snapshot for an agent in a given
     * environment (local or per-SSH-remote). Returns null when no
     * snapshot exists yet - callers should fall back to detect().
     */
    getSnapshot: (agentId, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:getSnapshot", agentId, sshRemoteId),
    /** Read every persisted snapshot - used to hydrate the renderer at startup. */
    getAllSnapshots: () => import_electron44.ipcRenderer.invoke("agents:getAllSnapshots"),
    /**
     * Clear an agent's snapshot and re-run detection. Resolves with the
     * post-detection snapshot (or null when nothing was written, e.g.
     * the terminal agent or an unknown id).
     */
    reprobe: (agentId, sshRemoteId) => import_electron44.ipcRenderer.invoke("agents:reprobe", agentId, sshRemoteId),
    /**
     * Subscribe to live snapshot mutations. Returns an unsubscribe fn.
     * The renderer mirror calls this once at startup and updates state
     * in place - no polling needed.
     */
    onSnapshotUpdated: (callback) => {
      const handler = (_, payload) => callback(payload);
      import_electron44.ipcRenderer.on(SNAPSHOT_UPDATED_CHANNEL, handler);
      return () => import_electron44.ipcRenderer.removeListener(SNAPSHOT_UPDATED_CHANNEL, handler);
    },
    /**
     * Resolve the auto-detected maestro-p binary path bundled with the app.
     * Returns null when no bundled script is present (typical for dev builds
     * without an `npm run build` artifact).
     */
    getMaestroPDetectedPath: () => import_electron44.ipcRenderer.invoke("agents:getMaestroPDetectedPath"),
    /**
     * Whether `maestro-p` is on the PATH of an SSH remote (used to disable the
     * TUI token-source option when the remote can't run it). Returns a fresh
     * cached result or probes on demand; `null` when it can't be determined.
     * Pass `force` to bypass the cache and re-probe immediately (Refresh button).
     */
    getRemoteMaestroPAvailable: (sshRemoteId, force) => import_electron44.ipcRenderer.invoke("agents:getRemoteMaestroPAvailable", sshRemoteId, force),
    /**
     * Fetch the live Claude plan usage snapshot map keyed by canonical
     * `CLAUDE_CONFIG_DIR`. Used by the renderer-side claudeUsageStore to
     * mirror main-process state for the mode badge and Usage Dashboard.
     */
    getClaudeUsageSnapshots: () => import_electron44.ipcRenderer.invoke("agents:getClaudeUsageSnapshots"),
    /**
     * Discover local Claude account keys that can be sampled for quota status.
     */
    getClaudeUsageAccountKeys: () => import_electron44.ipcRenderer.invoke("agents:getClaudeUsageAccountKeys"),
    /**
     * Best-effort epoch-ms estimate of when a paused agent's provider limit
     * window reopens (Claude only - undefined for other providers). Used by
     * auto-resume to schedule the next probe; callers treat it as advisory.
     */
    getLimitResetAt: (agentId, claudeConfigDir) => import_electron44.ipcRenderer.invoke("agents:getLimitResetAt", agentId, claudeConfigDir),
    /**
     * Fetch sanitized Codex quota snapshots keyed by canonical CODEX_HOME.
     * Main owns auth.json reads and quota endpoint calls.
     */
    getCodexUsageSnapshots: () => import_electron44.ipcRenderer.invoke("agents:getCodexUsageSnapshots"),
    /**
     * Discover local CODEX_HOME account keys that can be sampled for quota status.
     */
    getCodexUsageAccountKeys: () => import_electron44.ipcRenderer.invoke("agents:getCodexUsageAccountKeys"),
    /**
     * READ: every rate-limit reset credit one Codex account holds.
     *
     * The COUNT already rides `getCodexUsageSnapshots()`, so call this only
     * when a surface renders the list itself - it is one request per account.
     */
    getCodexResetCredits: (codexHome) => import_electron44.ipcRenderer.invoke("agents:getCodexResetCredits", codexHome),
    /**
     * WRITE: redeem one reset credit, reopening that account's consumed usage
     * windows immediately.
     *
     * Irreversible and finite. Pass a stable `idempotencyKey` when the caller
     * may retry, so a retried redemption cannot spend a second credit; omitted,
     * main mints one for this single attempt. Main re-samples the account's
     * quota afterwards, so callers should refresh the usage store on success.
     */
    consumeCodexResetCredit: (codexHome, creditId, idempotencyKey) => import_electron44.ipcRenderer.invoke("agents:consumeCodexResetCredit", codexHome, creditId, idempotencyKey),
    /**
     * Trigger a fresh `runStartupUsageSampling()` pass on main so every known
     * `CLAUDE_CONFIG_DIR` account re-samples `maestro-p --status` and the
     * snapshot store is rewritten. The dashboard / settings refresh button
     * calls this and then pulls the updated map back into the renderer
     * mirror via `claudeUsageStore.refresh()`.
     */
    refreshClaudeUsageSnapshots: () => import_electron44.ipcRenderer.invoke("claude:usage:refresh-all"),
    /**
     * Trigger a fresh Codex quota sampling pass on main, then let renderer
     * stores pull the sanitized snapshot map.
     */
    refreshCodexUsageSnapshots: () => import_electron44.ipcRenderer.invoke("codex:usage:refresh-all")
  };
}

// src/main/preload/symphony.ts
var import_electron45 = require("electron");
function createSymphonyApi() {
  return {
    // Registry operations
    getRegistry: (forceRefresh) => import_electron45.ipcRenderer.invoke("symphony:getRegistry", forceRefresh),
    getIssues: (repoSlug, forceRefresh) => import_electron45.ipcRenderer.invoke("symphony:getIssues", repoSlug, forceRefresh),
    getIssueCounts: (repoSlugs, forceRefresh) => import_electron45.ipcRenderer.invoke("symphony:getIssueCounts", repoSlugs, forceRefresh),
    // State operations
    getState: () => import_electron45.ipcRenderer.invoke("symphony:getState"),
    getActive: () => import_electron45.ipcRenderer.invoke("symphony:getActive"),
    getCompleted: (limit) => import_electron45.ipcRenderer.invoke("symphony:getCompleted", limit),
    getStats: () => import_electron45.ipcRenderer.invoke("symphony:getStats"),
    // Contribution lifecycle
    start: (params) => import_electron45.ipcRenderer.invoke("symphony:start", params),
    registerActive: (params) => import_electron45.ipcRenderer.invoke("symphony:registerActive", params),
    updateStatus: (params) => import_electron45.ipcRenderer.invoke("symphony:updateStatus", params),
    complete: (params) => import_electron45.ipcRenderer.invoke("symphony:complete", params),
    cancel: (contributionId, cleanup) => import_electron45.ipcRenderer.invoke("symphony:cancel", contributionId, cleanup),
    checkPRStatuses: () => import_electron45.ipcRenderer.invoke("symphony:checkPRStatuses"),
    syncContribution: (contributionId) => import_electron45.ipcRenderer.invoke("symphony:syncContribution", contributionId),
    // Cache operations
    clearCache: () => import_electron45.ipcRenderer.invoke("symphony:clearCache"),
    // Clone and contribution start helpers
    cloneRepo: (params) => import_electron45.ipcRenderer.invoke("symphony:cloneRepo", params),
    startContribution: (params) => import_electron45.ipcRenderer.invoke("symphony:startContribution", params),
    createDraftPR: (params) => import_electron45.ipcRenderer.invoke("symphony:createDraftPR", params),
    fetchDocumentContent: (url) => import_electron45.ipcRenderer.invoke("symphony:fetchDocumentContent", { url }),
    manualCredit: (params) => import_electron45.ipcRenderer.invoke("symphony:manualCredit", params),
    // Real-time updates
    onUpdated: (callback) => {
      const handler = () => callback();
      import_electron45.ipcRenderer.on("symphony:updated", handler);
      return () => import_electron45.ipcRenderer.removeListener("symphony:updated", handler);
    },
    onContributionStarted: (callback) => {
      const handler = (_event, data) => callback(data);
      import_electron45.ipcRenderer.on("symphony:contributionStarted", handler);
      return () => import_electron45.ipcRenderer.removeListener("symphony:contributionStarted", handler);
    },
    onPRCreated: (callback) => {
      const handler = (_event, data) => callback(data);
      import_electron45.ipcRenderer.on("symphony:prCreated", handler);
      return () => import_electron45.ipcRenderer.removeListener("symphony:prCreated", handler);
    }
  };
}

// src/main/preload/tabNaming.ts
var import_electron46 = require("electron");
function createTabNamingApi() {
  return {
    generateTabName: (config) => import_electron46.ipcRenderer.invoke("tabNaming:generateTabName", config)
  };
}

// src/main/preload/tabs.ts
var import_electron47 = require("electron");
function createTabsApi() {
  return {
    notifyAiTabClosed: (agentId, tabId) => import_electron47.ipcRenderer.send("tabs:aiTabClosed", agentId, tabId)
  };
}

// src/main/preload/aiCommand.ts
var import_electron48 = require("electron");
function createAiCommandApi() {
  return {
    suggest: (config) => import_electron48.ipcRenderer.invoke("aiCommand:suggest", config)
  };
}

// src/main/preload/directorNotes.ts
var import_electron49 = require("electron");
function createDirectorNotesApi() {
  return {
    // Get unified history across all sessions with pagination
    getUnifiedHistory: (options) => import_electron49.ipcRenderer.invoke("director-notes:getUnifiedHistory", options),
    // Cached graph buckets aggregated across every session. The
    // lookback parameter controls the window - `null` for "all time",
    // or hours back from "now". Each (bucketCount, lookback) pair gets
    // its own cached aggregate keyed by composite source fingerprint.
    getGraphData: (bucketCount, lookbackHours) => import_electron49.ipcRenderer.invoke("director-notes:getGraphData", bucketCount, lookbackHours),
    // Deterministic Rich Mode stats computed in the main process over history
    // entries: success/failure ratios, per-agent activity, timeline buckets,
    // time-spent. The single source of quantitative truth for Rich Mode.
    getRichOverviewStats: (options) => import_electron49.ipcRenderer.invoke("director-notes:getRichOverviewStats", options),
    // Resolve the offset (newest-first sorted across all sessions) of
    // the first entry whose timestamp is <= the given timestamp. Powers
    // the activity graph's click-to-jump behavior in the unified view.
    getOffsetForTimestamp: (timestamp, options) => import_electron49.ipcRenderer.invoke("director-notes:getOffsetForTimestamp", timestamp, options),
    // Generate AI synopsis
    generateSynopsis: (options) => import_electron49.ipcRenderer.invoke("director-notes:generateSynopsis", options),
    /**
     * Subscribe to synopsis generation progress updates.
     * Returns a cleanup function to unsubscribe.
     */
    onSynopsisProgress: (callback) => {
      const handler = (_event, update) => {
        callback(update);
      };
      import_electron49.ipcRenderer.on("director-notes:synopsisProgress", handler);
      return () => {
        import_electron49.ipcRenderer.removeListener("director-notes:synopsisProgress", handler);
      };
    },
    /**
     * Subscribe to new history entries as they are added in real-time.
     * Returns a cleanup function to unsubscribe.
     */
    onHistoryEntryAdded: (callback) => {
      const handler = (_event, entry, sessionId) => {
        callback(entry, sessionId);
      };
      import_electron49.ipcRenderer.on("history:entryAdded", handler);
      return () => {
        import_electron49.ipcRenderer.removeListener("history:entryAdded", handler);
      };
    }
  };
}

// src/main/preload/cue.ts
var import_electron50 = require("electron");
function createCueApi() {
  return {
    // Get global Cue settings (timeout, concurrency, queue)
    getSettings: () => import_electron50.ipcRenderer.invoke("cue:getSettings"),
    // Persist global Cue settings to every known cue.yaml on disk +
    // refresh engine in-memory state. Returns the list of project roots
    // that were actually written so callers can detect the "no sessions
    // registered" case and warn the user.
    saveSettings: (settings) => import_electron50.ipcRenderer.invoke("cue:saveSettings", { settings }),
    // Get status of all Cue-enabled sessions
    getStatus: () => import_electron50.ipcRenderer.invoke("cue:getStatus"),
    // Get all sessions with their subscriptions (for graph visualization)
    getGraphData: () => import_electron50.ipcRenderer.invoke("cue:getGraphData"),
    // Get currently active Cue runs
    getActiveRuns: () => import_electron50.ipcRenderer.invoke("cue:getActiveRuns"),
    // Snapshot the in-flight stdout/stderr for an active Cue run (live logs).
    // Returns null when the runId isn't currently active.
    getRunLiveOutput: (runId) => import_electron50.ipcRenderer.invoke("cue:getRunLiveOutput", { runId }),
    // Get activity log (recent completed/failed runs)
    getActivityLog: (limit) => import_electron50.ipcRenderer.invoke("cue:getActivityLog", { limit }),
    // Lifetime count of Cue events (dashboard stats)
    getEventCount: () => import_electron50.ipcRenderer.invoke("cue:getEventCount"),
    // Enable the Cue engine (runtime control)
    enable: () => import_electron50.ipcRenderer.invoke("cue:enable"),
    // Disable the Cue engine (runtime control)
    disable: () => import_electron50.ipcRenderer.invoke("cue:disable"),
    // Visibility-aware pause - the renderer flips this on visibilitychange
    // so the scanner subsystem skips expensive background work while the
    // app is hidden. Idempotent.
    setActive: (active) => import_electron50.ipcRenderer.invoke("cue:setActive", active),
    // Stop a specific running Cue execution
    stopRun: (runId) => import_electron50.ipcRenderer.invoke("cue:stopRun", { runId }),
    // Stop all running Cue executions
    stopAll: () => import_electron50.ipcRenderer.invoke("cue:stopAll"),
    // Manually trigger a subscription by name (Run Now), with optional prompt override
    triggerSubscription: (subscriptionName, prompt, sourceAgentId) => import_electron50.ipcRenderer.invoke("cue:triggerSubscription", { subscriptionName, prompt, sourceAgentId }),
    // Get queue status per session
    getQueueStatus: () => import_electron50.ipcRenderer.invoke("cue:getQueueStatus"),
    // Get engine metrics snapshot (runsStarted, eventsDropped, etc.)
    getMetrics: () => import_electron50.ipcRenderer.invoke("cue:getMetrics"),
    // Get stalled fan-in subscriptions (> 50% timeout). Empty = healthy.
    getFanInHealth: () => import_electron50.ipcRenderer.invoke("cue:getFanInHealth"),
    // Refresh a session's Cue configuration
    refreshSession: (sessionId, projectRoot) => import_electron50.ipcRenderer.invoke("cue:refreshSession", { sessionId, projectRoot }),
    // Remove a session from Cue tracking
    removeSession: (sessionId) => import_electron50.ipcRenderer.invoke("cue:removeSession", { sessionId }),
    // ── Scheduled Tasks (time.once / time.scheduled / time.heartbeat) ──
    // Same on-disk representation as `maestro-cli cue schedule`.
    listScheduledTasks: () => import_electron50.ipcRenderer.invoke("cue:listScheduledTasks"),
    createScheduledTask: (input) => import_electron50.ipcRenderer.invoke("cue:createScheduledTask", { input }),
    updateScheduledTask: (projectRoot, name, patch) => import_electron50.ipcRenderer.invoke("cue:updateScheduledTask", { projectRoot, name, patch }),
    cancelScheduledTask: (projectRoot, name) => import_electron50.ipcRenderer.invoke("cue:cancelScheduledTask", { projectRoot, name }),
    // Read raw YAML content from a session's maestro-cue.yaml
    readYaml: (projectRoot) => import_electron50.ipcRenderer.invoke("cue:readYaml", { projectRoot }),
    // Write YAML content to a session's maestro-cue.yaml (with optional external prompt files)
    writeYaml: (projectRoot, content, promptFiles) => import_electron50.ipcRenderer.invoke("cue:writeYaml", { projectRoot, content, promptFiles }),
    // Delete a session's cue.yaml config file
    deleteYaml: (projectRoot) => import_electron50.ipcRenderer.invoke("cue:deleteYaml", { projectRoot }),
    // Rename a pipeline across every cue.yaml it spans
    renamePipeline: (oldName, newName) => import_electron50.ipcRenderer.invoke("cue:renamePipeline", { oldName, newName }),
    // Validate YAML content as a Cue configuration
    validateYaml: (content) => import_electron50.ipcRenderer.invoke("cue:validateYaml", { content }),
    // Save pipeline layout (node positions, viewport, pipeline selection)
    savePipelineLayout: (layout) => import_electron50.ipcRenderer.invoke("cue:savePipelineLayout", { layout }),
    // Load saved pipeline layout
    loadPipelineLayout: () => import_electron50.ipcRenderer.invoke("cue:loadPipelineLayout"),
    // Listen for real-time activity updates from the main process. Payload
    // is a typed CueLogPayload discriminated union - narrow on `data.type`
    // to handle specific events (queueOverflow, runFinished, ...).
    onActivityUpdate: (callback) => {
      const handler = (_e, data) => callback(data);
      import_electron50.ipcRenderer.on("cue:activityUpdate", handler);
      return () => {
        import_electron50.ipcRenderer.removeListener("cue:activityUpdate", handler);
      };
    }
  };
}

// src/main/preload/cueBackup.ts
var import_electron51 = require("electron");
function createCueBackupApi() {
  return {
    create: () => import_electron51.ipcRenderer.invoke("cueBackup:create"),
    list: () => import_electron51.ipcRenderer.invoke("cueBackup:list"),
    inspect: (filePath) => import_electron51.ipcRenderer.invoke("cueBackup:inspect", { filePath }),
    readFile: (filePath, workspaceId, relativePath) => import_electron51.ipcRenderer.invoke("cueBackup:readFile", { filePath, workspaceId, relativePath }),
    readLive: (cwd, relativePath) => import_electron51.ipcRenderer.invoke("cueBackup:readLive", { cwd, relativePath }),
    restoreFile: (filePath, workspaceId, relativePath) => import_electron51.ipcRenderer.invoke("cueBackup:restoreFile", { filePath, workspaceId, relativePath }),
    restoreAll: (filePath) => import_electron51.ipcRenderer.invoke("cueBackup:restoreAll", { filePath }),
    getDiffStatus: (filePath) => import_electron51.ipcRenderer.invoke("cueBackup:getDiffStatus", { filePath }),
    delete: (filePath) => import_electron51.ipcRenderer.invoke("cueBackup:delete", { filePath })
  };
}

// src/main/preload/pianola.ts
var import_electron52 = require("electron");
function createPianolaApi() {
  return {
    /**
     * Read auto-answer rules. Returns { rules, malformed }: `malformed` is true
     * when the rules file exists but is unparseable, so the UI can warn instead
     * of silently showing "no rules" (and risking an overwrite).
     */
    getRules: () => import_electron52.ipcRenderer.invoke("pianola:get-rules"),
    /** Persist the full rules list. Returns the validated, saved rules. */
    saveRules: (rules) => import_electron52.ipcRenderer.invoke("pianola:save-rules", rules),
    /**
     * Read recent decision audit records (most recent last). Pass a limit to
     * tail the log; omit it for the full history.
     */
    getDecisions: (limit) => import_electron52.ipcRenderer.invoke("pianola:get-decisions", limit),
    /** Read the staged learning suggestions (rule proposals + profile draft). */
    getSuggestions: () => import_electron52.ipcRenderer.invoke("pianola:get-suggestions"),
    /** Approve a suggestion: persist a rule and/or a profile draft. Returns updated rules. */
    applySuggestion: (payload) => import_electron52.ipcRenderer.invoke("pianola:apply-suggestion", payload),
    /**
     * Control the desktop supervised daemon (the watchers and orchestrations the
     * app keeps alive across crashes and restarts). Every channel returns a fresh
     * snapshot of persisted targets plus their live health.
     */
    supervisor: {
      /** List persisted supervised targets and their current health. */
      list: () => import_electron52.ipcRenderer.invoke("pianola:supervisor-list"),
      /** Register a supervised target (id/createdAt filled in when omitted). */
      add: (target) => import_electron52.ipcRenderer.invoke("pianola:supervisor-add", target),
      /** Enable or disable a target by id; the daemon reconciles immediately. */
      setEnabled: (id, enabled) => import_electron52.ipcRenderer.invoke("pianola:supervisor-set-enabled", id, enabled),
      /** Remove a target by id; the daemon stops its child if running. */
      remove: (id) => import_electron52.ipcRenderer.invoke("pianola:supervisor-remove", id)
    }
  };
}

// src/main/preload/plugins.ts
var import_electron53 = require("electron");
function createPluginsApi() {
  return {
    /**
     * List discovered plugins (re-reads disk) plus the host API version the UI
     * should display. Each record carries its manifest (or null when invalid),
     * load status, enable toggle, and any validation/compat errors.
     */
    list: () => import_electron53.ipcRenderer.invoke("plugins:list"),
    /** Enable or disable a plugin by id; returns the updated snapshot. */
    setEnabled: (id, enabled) => import_electron53.ipcRenderer.invoke("plugins:set-enabled", id, enabled),
    /**
     * Enable/disable a first-party Encore feature through its host-owned
     * lifecycle bridge (grant mint + supervised-service reconcile/stop), not a
     * bare settings write. Returns the settled bridge state. NOT gated on the
     * `plugins` subsystem flag - first-party features are independent of it.
     */
    setFirstPartyEnabled: (flag, enabled) => import_electron53.ipcRenderer.invoke("plugins:first-party-set-enabled", flag, enabled),
    /** Install a plugin by copying a directory that contains a plugin.json. */
    install: (sourceDir) => import_electron53.ipcRenderer.invoke("plugins:install", sourceDir),
    /**
     * Update an already-installed plugin to a newer version by copying a new
     * source directory over it. Rejects unless the id is already installed and
     * the source version is strictly newer (semver). Returns the updated list.
     */
    update: (sourceDir) => import_electron53.ipcRenderer.invoke("plugins:update", sourceDir),
    /** Uninstall a plugin by id (removes its directory and forgets its toggle). */
    uninstall: (id) => import_electron53.ipcRenderer.invoke("plugins:uninstall", id),
    /**
     * Tier 0 contributions (themes, prompts, settings, command macros)
     * aggregated across all active plugins, plus per-plugin errors. This is the
     * read seam host registries consume plugin-supplied data from.
     */
    contributions: () => import_electron53.ipcRenderer.invoke("plugins:contributions"),
    /** Read a plugin's requested permissions and what the user has granted. */
    getGrants: (id) => import_electron53.ipcRenderer.invoke("plugins:get-grants", id),
    /**
     * Ask the MAIN process to open the dedicated, host-owned consent window for
     * a plugin. The window (not this renderer) collects the approval and mints
     * the grant through the isolated minter; the renderer never sees the nonce.
     */
    requestConsent: (id) => import_electron53.ipcRenderer.invoke("plugins:request-consent", id),
    /** Revoke all of a plugin's grants. */
    revokeGrants: (id) => import_electron53.ipcRenderer.invoke("plugins:revoke-grants", id),
    /**
     * Host-managed dispatch allowlist (issue #1250): replace which agents a
     * plugin's already-consented agents:dispatch grant may target. The main
     * process re-mints the grant SCOPE into the sealed ledger; the plugin is
     * never involved. Only the trusted main renderer may call it. Returns the
     * refreshed requested/granted snapshot.
     */
    setAgentAllowlist: (id, agentIds) => import_electron53.ipcRenderer.invoke("plugins:set-agent-allowlist", id, agentIds),
    /** Invoke a contributed command (`<pluginId>/<localId>`) in its sandbox. */
    invokeCommand: (commandId, args) => import_electron53.ipcRenderer.invoke("plugins:invoke-command", commandId, args),
    /**
     * Invoke a contributed tool (`<pluginId>/<localId>`) and await its result.
     * Unlike invokeCommand (fire-and-forget), this is a brokered request/
     * response round-trip: the resolved value carries the plugin handler's
     * return value under `result`.
     */
    invokeTool: (toolId, args) => import_electron53.ipcRenderer.invoke("plugins:invoke-tool", toolId, args),
    /**
     * Read-only per-plugin observability for running tier-1 plugins: total
     * host calls, current/peak in-flight, last-activity timestamp, crash count,
     * and a bounded buffer of recent log lines. Keyed by plugin id.
     */
    getActivity: () => import_electron53.ipcRenderer.invoke("plugins:get-activity"),
    /** Presentation-only virtual groupings from currently running plugins. */
    getGroupings: () => import_electron53.ipcRenderer.invoke("plugins:get-groupings"),
    /**
     * Subscribe to plugin-registry changes (install/uninstall/enable/disable/
     * refresh). The callback receives no payload - it is a signal to re-read
     * `list()` / `contributions()`. Returns an unsubscribe function.
     */
    onChanged: (callback) => {
      const handler = () => callback();
      import_electron53.ipcRenderer.on("plugins:changed", handler);
      return () => {
        import_electron53.ipcRenderer.removeListener("plugins:changed", handler);
      };
    },
    /**
     * Subscribe to host-to-panel data pushes (`ui.panelPost`). The main process
     * broadcasts `plugins:panel-data` with the already-namespaced panel id and
     * validated, size-capped JSON data; the panel frame forwards it into the
     * matching webview guest. Read-only signal - there is no reply channel.
     */
    onPanelData: (callback) => {
      const handler = (_event, payload) => callback(payload);
      import_electron53.ipcRenderer.on("plugins:panel-data", handler);
      return () => {
        import_electron53.ipcRenderer.removeListener("plugins:panel-data", handler);
      };
    },
    /**
     * Subscribe to plugin-requested modal-panel show/hide (`ui.openPanel` /
     * `ui.closePanel` / `ui.togglePanel`). The main process broadcasts
     * `plugins:panel-visibility` with the already-namespaced panel id (resolved
     * against the calling plugin's OWN declarations) and the requested action;
     * the renderer's single modal-panel mount applies it. Read-only signal -
     * there is no reply channel and no payload data.
     */
    onPanelVisibility: (callback) => {
      const handler = (_event, payload) => callback(payload);
      import_electron53.ipcRenderer.on("plugins:panel-visibility", handler);
      return () => {
        import_electron53.ipcRenderer.removeListener("plugins:panel-visibility", handler);
      };
    },
    onGroupingsChanged: (callback) => {
      const handler = () => callback();
      import_electron53.ipcRenderer.on("plugins:groupings-changed", handler);
      return () => import_electron53.ipcRenderer.removeListener("plugins:groupings-changed", handler);
    },
    /**
     * Subscribe to the host's `ui.runCommand` round-trip. When a plugin
     * invokes the `ui:command` host method, the main process forwards the
     * requested command id (+ args) here on `plugins:run-ui-command` with a
     * unique responseChannel. The callback runs the command against the
     * renderer's shared command registry and returns whether it ran; we ack
     * that boolean on the responseChannel so the host resolves the plugin
     * call (true) or reports "unknown command" (false). The responseChannel
     * never leaves preload - the renderer callback only sees (commandId, args).
     */
    onRunUiCommand: (callback) => {
      const handler = (_, commandId, args, responseChannel) => {
        try {
          Promise.resolve(callback(commandId, args)).then(
            (ok) => import_electron53.ipcRenderer.send(responseChannel, ok === true),
            () => import_electron53.ipcRenderer.send(responseChannel, false)
          );
        } catch {
          import_electron53.ipcRenderer.send(responseChannel, false);
        }
      };
      import_electron53.ipcRenderer.on("plugins:run-ui-command", handler);
      return () => import_electron53.ipcRenderer.removeListener("plugins:run-ui-command", handler);
    }
  };
}

// src/main/preload/wakatime.ts
var import_electron54 = require("electron");
function createWakatimeApi() {
  return {
    checkCli: () => import_electron54.ipcRenderer.invoke("wakatime:checkCli"),
    validateApiKey: (key) => import_electron54.ipcRenderer.invoke("wakatime:validateApiKey", key)
  };
}

// src/main/preload/maestroCli.ts
var import_electron55 = require("electron");
function createMaestroCliApi() {
  return {
    checkStatus: () => import_electron55.ipcRenderer.invoke("maestroCli:checkStatus"),
    installOrUpdate: () => import_electron55.ipcRenderer.invoke("maestroCli:installOrUpdate")
  };
}

// src/main/preload/prompts.ts
var import_electron56 = require("electron");
function createPromptsApi() {
  return {
    // Get a single prompt by ID
    get: (id) => import_electron56.ipcRenderer.invoke("prompts:get", id),
    // Get all prompts with metadata (for UI)
    getAll: () => import_electron56.ipcRenderer.invoke("prompts:getAll"),
    // Get all prompt IDs
    getAllIds: () => import_electron56.ipcRenderer.invoke("prompts:getAllIds"),
    // Save user's edit (immediate effect)
    save: (id, content) => import_electron56.ipcRenderer.invoke("prompts:save", id, content),
    // Reset to bundled default (immediate effect)
    reset: (id) => import_electron56.ipcRenderer.invoke("prompts:reset", id),
    // Fetch the current bundled (un-customized) content - used to surface the
    // shipped default after drift is detected.
    getBundledDefault: (id) => import_electron56.ipcRenderer.invoke("prompts:getBundledDefault", id),
    // Get prompts directory path (for "Open Folder" button)
    getPath: () => import_electron56.ipcRenderer.invoke("prompts:getPath"),
    // List all .md files in the prompts directory (includes user-added files)
    listFiles: () => import_electron56.ipcRenderer.invoke("prompts:listFiles")
  };
}

// src/main/preload/memory.ts
var import_electron57 = require("electron");
function createMemoryApi() {
  return {
    list: (target) => import_electron57.ipcRenderer.invoke("memory:list", target),
    read: (target, filename) => import_electron57.ipcRenderer.invoke("memory:read", target, filename),
    write: (target, filename, content) => import_electron57.ipcRenderer.invoke("memory:write", target, filename, content),
    create: (target, filename, content) => import_electron57.ipcRenderer.invoke("memory:create", target, filename, content),
    delete: (target, filename) => import_electron57.ipcRenderer.invoke("memory:delete", target, filename),
    search: (target, query) => import_electron57.ipcRenderer.invoke("memory:search", target, query),
    orphans: (target) => import_electron57.ipcRenderer.invoke("memory:orphans", target),
    getPath: (target) => import_electron57.ipcRenderer.invoke("memory:getPath", target)
  };
}

// src/main/preload/contextTimeline.ts
var import_electron58 = require("electron");
function createContextTimelineApi() {
  return {
    /** Every raw usage capture main holds for an agent (base) session. */
    getCaptures: (sessionId) => import_electron58.ipcRenderer.invoke("contextTimeline:getCaptures", sessionId),
    /** Drop main's captures for an agent - on Clear, and when the agent is deleted. */
    clearCaptures: (sessionId) => import_electron58.ipcRenderer.invoke("contextTimeline:clearCaptures", sessionId)
  };
}

// src/main/preload/agentRun.ts
var import_electron59 = require("electron");
function createAgentRunApi() {
  return {
    list: (options) => import_electron59.ipcRenderer.invoke("agentRun:list", options),
    record: (run) => import_electron59.ipcRenderer.invoke("agentRun:record", run),
    show: (runId) => import_electron59.ipcRenderer.invoke("agentRun:show", runId),
    events: (runId) => import_electron59.ipcRenderer.invoke("agentRun:events", runId),
    appendEvent: (event) => import_electron59.ipcRenderer.invoke("agentRun:event", event),
    cancel: (runId) => import_electron59.ipcRenderer.invoke("agentRun:cancel", runId),
    retry: (runId) => import_electron59.ipcRenderer.invoke("agentRun:retry", runId),
    resolveFinding: (runId, findingIndex, status) => import_electron59.ipcRenderer.invoke("agentRun:resolveFinding", runId, findingIndex, status),
    merge: (runId) => import_electron59.ipcRenderer.invoke("agentRun:merge", runId),
    onUpdated: (listener) => {
      const handler = (_event, run) => listener(run);
      import_electron59.ipcRenderer.on("agentRun:updated", handler);
      return () => import_electron59.ipcRenderer.removeListener("agentRun:updated", handler);
    },
    onEventAppended: (listener) => {
      const handler = (_event, appended) => listener(appended);
      import_electron59.ipcRenderer.on("agentRun:eventAppended", handler);
      return () => import_electron59.ipcRenderer.removeListener("agentRun:eventAppended", handler);
    },
    campaigns: {
      list: (options) => import_electron59.ipcRenderer.invoke("campaign:list", options),
      record: (campaign) => import_electron59.ipcRenderer.invoke("campaign:record", campaign),
      show: (campaignId) => import_electron59.ipcRenderer.invoke("campaign:show", campaignId)
    }
  };
}

// src/main/preload/coworking.ts
var import_electron60 = require("electron");
function createCoworkingApi() {
  return {
    getInstallStatus: () => import_electron60.ipcRenderer.invoke("coworking:getInstallStatus"),
    install: (agentId) => import_electron60.ipcRenderer.invoke("coworking:install", agentId),
    uninstall: (agentId) => import_electron60.ipcRenderer.invoke("coworking:uninstall", agentId),
    installAll: () => import_electron60.ipcRenderer.invoke("coworking:installAll"),
    syncSessionTerminals: (sessionId, records) => import_electron60.ipcRenderer.invoke("coworking:syncSessionTerminals", sessionId, records),
    removeSession: (sessionId) => import_electron60.ipcRenderer.invoke("coworking:removeSession", sessionId),
    onRequestBuffer: (callback) => {
      const handler = (_, tabUuid, sessionId, responseChannel) => callback(tabUuid, sessionId, responseChannel);
      import_electron60.ipcRenderer.on("coworking:requestBuffer", handler);
      return () => import_electron60.ipcRenderer.removeListener("coworking:requestBuffer", handler);
    },
    sendBufferResponse: (responseChannel, content, ok) => {
      import_electron60.ipcRenderer.send(responseChannel, content, ok);
    },
    syncSessionBrowsers: (sessionId, inputs, interactionEnabled, agentType, confirmPolicy) => import_electron60.ipcRenderer.invoke(
      "coworking:syncSessionBrowsers",
      sessionId,
      inputs,
      interactionEnabled,
      agentType,
      confirmPolicy
    ),
    getBrowserId: (sessionId, tabUuid) => import_electron60.ipcRenderer.invoke("coworking:getBrowserId", sessionId, tabUuid),
    onRequestBrowserOp: (callback) => {
      const handler = (_, tabUuid, sessionId, op, responseChannel, needsConfirm) => callback(tabUuid, sessionId, op, responseChannel, needsConfirm);
      import_electron60.ipcRenderer.on("coworking:requestBrowserOp", handler);
      return () => import_electron60.ipcRenderer.removeListener("coworking:requestBrowserOp", handler);
    },
    sendBrowserOpResponse: (responseChannel, result) => {
      import_electron60.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/browserSession.ts
var import_electron61 = require("electron");
function createBrowserSessionApi() {
  return {
    clearSessionData: (partition) => import_electron61.ipcRenderer.invoke("browser:clearSessionData", partition)
  };
}

// src/main/preload/windows.ts
var import_electron62 = require("electron");
function createWindowsApi() {
  return {
    /**
     * Open a new secondary window.
     * @param sessionIds - Agent IDs the new window should own (default: none)
     * @param bounds - Optional initial bounds / maximize state
     * @returns The created window's info, or null if it could not be tracked
     */
    create: (sessionIds, bounds) => import_electron62.ipcRenderer.invoke("windows:create", sessionIds, bounds),
    /**
     * Close a window by ID. The primary window cannot be closed this way.
     * @param windowId - ID of the window to close
     */
    close: (windowId) => import_electron62.ipcRenderer.invoke("windows:close", windowId),
    /** List every open window. */
    list: () => import_electron62.ipcRenderer.invoke("windows:list"),
    /**
     * Find which window owns a given agent (session).
     * @param sessionId - Agent ID to look up
     * @returns The owning window's ID, or null if no window owns it
     */
    getForSession: (sessionId) => import_electron62.ipcRenderer.invoke("windows:getForSession", sessionId),
    /**
     * Move an agent from one window to another.
     * @param sessionId - Agent ID to move
     * @param fromWindowId - Source window ID
     * @param toWindowId - Destination window ID
     */
    moveSession: (sessionId, fromWindowId, toWindowId) => import_electron62.ipcRenderer.invoke("windows:moveSession", sessionId, fromWindowId, toWindowId),
    /**
     * Bring a window to the foreground.
     * @param windowId - ID of the window to focus
     */
    focusWindow: (windowId) => import_electron62.ipcRenderer.invoke("windows:focusWindow", windowId),
    /** The calling window's full state (bounds + owned agents + panel collapse). */
    getState: () => import_electron62.ipcRenderer.invoke("windows:getState"),
    /**
     * Claim a freshly-created agent for the CALLING window so it surfaces here
     * immediately and is never momentarily shown by the primary window's
     * catch-all (spawn flicker). Called at agent-creation time, before the
     * agent's process starts emitting output.
     * @param sessionId - The newly-created agent's ID
     */
    registerSession: (sessionId) => import_electron62.ipcRenderer.invoke("windows:registerSession", sessionId),
    /**
     * Persist the calling window's panel-collapse UI state. Per-window (keyed to
     * the calling window in the main process), not a global setting, so each
     * window remembers its own collapsed side panels. Only the provided fields
     * change (partial merge).
     * @param panel - Collapse flags to write (omit a field to leave it unchanged)
     */
    setPanelState: (panel) => import_electron62.ipcRenderer.invoke("windows:setPanelState", panel),
    /**
     * Set (or clear, via an empty string) a window's user-assigned name. Any
     * window may rename any window, so this takes an explicit windowId. The new
     * name persists and is broadcast to every window so labels refresh.
     * @param windowId - The window to (re)name
     * @param name - New name; empty/whitespace clears back to the generic label
     */
    setName: (windowId, name) => import_electron62.ipcRenderer.invoke("windows:setName", windowId, name),
    /**
     * On-screen bounds of a window. Defaults to the calling window.
     * @param windowId - Optional window ID to query a specific window
     */
    getBounds: (windowId) => import_electron62.ipcRenderer.invoke("windows:getBounds", windowId),
    /**
     * Find the window whose screen bounds contain a point.
     * @param screenX - Screen X coordinate
     * @param screenY - Screen Y coordinate
     * @returns The window's ID, or null if no window contains the point
     */
    findWindowAtPoint: (screenX, screenY) => import_electron62.ipcRenderer.invoke("windows:findWindowAtPoint", screenX, screenY),
    /**
     * Subscribe to `windows:sessionMoved` broadcasts. The main process emits one
     * to every window whenever session ownership changes (an agent moves between
     * windows or a window's owned set is replaced), so each renderer can refresh
     * which agents it surfaces and its cross-window badges.
     * @param callback - Invoked with the change payload on every broadcast
     * @returns An unsubscribe function
     */
    onSessionMoved: (callback) => {
      const handler = (_event, payload) => callback(payload);
      import_electron62.ipcRenderer.on("windows:sessionMoved", handler);
      return () => {
        import_electron62.ipcRenderer.removeListener("windows:sessionMoved", handler);
      };
    },
    /**
     * Toggle the drop-zone highlight on a target window's tab bar while a tab is
     * dragged over it from another window (Phase 3 tab drag-out feedback). Called
     * by the source window's drag-out tracking as the cursor enters/leaves a
     * candidate window.
     * @param windowId - The window whose tab bar should (un)highlight
     * @param active - True to light it up, false to clear it
     */
    highlightDropZone: (windowId, active) => import_electron62.ipcRenderer.invoke("windows:highlightDropZone", windowId, active),
    /**
     * Subscribe to `windows:highlightDropZone` pushes for THIS window. The main
     * process sends one only to the window being hovered as a drop target, so the
     * renderer can light up / clear its tab-bar drop zone.
     * @param callback - Invoked with `{ windowId, active }` on every push
     * @returns An unsubscribe function
     */
    onHighlightDropZone: (callback) => {
      const handler = (_event, payload) => callback(payload);
      import_electron62.ipcRenderer.on("windows:highlightDropZone", handler);
      return () => {
        import_electron62.ipcRenderer.removeListener("windows:highlightDropZone", handler);
      };
    },
    /**
     * Subscribe to a remote window verb (`maestro-cli window`). Main sends it
     * to the primary window only. A round trip: the caller is told where the
     * agents landed, or why they did not move.
     */
    onRemoteCommand: (callback) => {
      const handler = (_event, request, responseChannel) => callback(request, responseChannel);
      import_electron62.ipcRenderer.on("remote:windowCommand", handler);
      return () => import_electron62.ipcRenderer.removeListener("remote:windowCommand", handler);
    },
    sendRemoteCommandResponse: (responseChannel, result) => {
      import_electron62.ipcRenderer.send(responseChannel, result);
    }
  };
}

// src/main/preload/images.ts
var import_electron63 = require("electron");
function createImagesApi() {
  return {
    /**
     * Resolve a `maestro-image://` reference to a data URL. Passes through
     * values that are already data URLs. Resolves to null if the referenced
     * file is missing.
     */
    resolve: (ref) => import_electron63.ipcRenderer.invoke("images:resolve", ref)
  };
}

// src/main/preload/codexVisualization.ts
var import_electron64 = require("electron");
function createCodexVisualizationApi() {
  return {
    /** Build and register the isolated document for one visualization. */
    load: (request) => import_electron64.ipcRenderer.invoke("codexVisualization:load", request)
  };
}

// src/main/preload/security.ts
var import_electron66 = require("electron");
var providerSandboxConfirmer = null;
var PRELOAD_PROVIDER_SANDBOX_AGENTS = new Set(["claude-code", "codex", "deepseek-harness", "antigravity"]);
var PRELOAD_RECONFIRM_MODES = new Set(["standard", "readonly"]);
var PRELOAD_RECONFIRM_CONTEXT_KINDS = new Set([
  "desktop",
  "resume",
  "switch-provider",
  "cross-agent",
  "handoff",
  "group-chat",
  "cue",
  "maestro-cli"
]);
var PRELOAD_NOTICE_VERSION = "2026-c-v1";
var PRELOAD_RECONFIRM_TARGET_KEYS = new Set([
  "agentId",
  "mode",
  "workDir",
  "contextKind",
  "maestroSessionId",
  "agentSessionId",
  "effectiveModelId",
  "noticeVersion"
]);
var PRELOAD_RECONFIRM_REPLY_KEYS = new Set([
  "confirmed",
  "agentId",
  "mode",
  "workDir",
  "contextKind",
  "maestroSessionId",
  "agentSessionId",
  "effectiveModelId"
]);
function isValidPreloadLaunchString(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 512 &&
    value.trim() === value &&
    !/[\x00-\x1f\x7f]/.test(value);
}
function isValidPreloadAgentSessionId(value) {
  return value === null || (typeof value === "string" && /^[\w][\w.:-]{0,255}$/.test(value));
}
function hasOnlyPreloadKeys(obj, allowedKeys) {
  const keys = Object.keys(obj);
  return keys.length === allowedKeys.size && keys.every((key) => allowedKeys.has(key));
}
function hasValidPreloadInstance(obj) {
  if (!Object.hasOwn(obj, "maestroSessionId") || !isValidPreloadLaunchString(obj.maestroSessionId)) return false;
  if (!Object.hasOwn(obj, "agentSessionId") || !isValidPreloadAgentSessionId(obj.agentSessionId)) return false;
  if (!Object.hasOwn(obj, "effectiveModelId") || (obj.effectiveModelId !== null && !isValidPreloadLaunchString(obj.effectiveModelId))) {
    return false;
  }
  return true;
}
function extractValidReconfirmationTarget(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (payload.code !== "PROVIDER_SANDBOX_RECONFIRM_REQUIRED") return null;
  const target = payload.reconfirmationTarget;
  if (!target || typeof target !== "object" || Array.isArray(target)) return null;
  if (!hasOnlyPreloadKeys(target, PRELOAD_RECONFIRM_TARGET_KEYS)) return null;
  if (!PRELOAD_PROVIDER_SANDBOX_AGENTS.has(target.agentId)) return null;
  if (!PRELOAD_RECONFIRM_MODES.has(target.mode)) return null;
  if (target.agentId === "antigravity" && target.mode === "readonly") return null;
  if (typeof target.workDir !== "string" || !target.workDir.trim() || target.workDir.includes("\0")) return null;
  if (!PRELOAD_RECONFIRM_CONTEXT_KINDS.has(target.contextKind)) return null;
  if (target.noticeVersion !== PRELOAD_NOTICE_VERSION) return null;
  if (!hasValidPreloadInstance(target)) return null;
  return {
    agentId: target.agentId,
    mode: target.mode,
    workDir: target.workDir,
    contextKind: target.contextKind,
    maestroSessionId: target.maestroSessionId,
    agentSessionId: target.agentSessionId,
    effectiveModelId: target.effectiveModelId,
    noticeVersion: target.noticeVersion
  };
}
function validateReconfirmationReply(reply, target) {
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) return null;
  if (!hasOnlyPreloadKeys(reply, PRELOAD_RECONFIRM_REPLY_KEYS)) return null;
  if (!hasValidPreloadInstance(reply)) return null;
  if (
    reply.confirmed !== true ||
    reply.agentId !== target.agentId ||
    reply.mode !== target.mode ||
    reply.workDir !== target.workDir ||
    reply.contextKind !== target.contextKind ||
    reply.maestroSessionId !== target.maestroSessionId ||
    reply.agentSessionId !== target.agentSessionId ||
    reply.effectiveModelId !== target.effectiveModelId
  ) {
    return null;
  }
  return {
    confirmed: true,
    agentId: target.agentId,
    mode: target.mode,
    workDir: target.workDir,
    contextKind: target.contextKind,
    maestroSessionId: target.maestroSessionId,
    agentSessionId: target.agentSessionId,
    effectiveModelId: target.effectiveModelId
  };
}
function buildQueueItemWithLaunchRequest(item, launchRequest, reconfirmation) {
  if (!item || typeof item !== "object") return item;
  if (launchRequest === void 0 && !reconfirmation) return item;
  const baseLaunch = item.launchRequest && typeof item.launchRequest === "object"
    ? item.launchRequest
    : (launchRequest && typeof launchRequest === "object" ? launchRequest : {});
  return {
    ...item,
    launchRequest: {
      ...baseLaunch,
      ...(reconfirmation ? { reconfirmation } : {})
    }
  };
}
async function requestPreloadReconfirmation(target) {
  if (typeof providerSandboxConfirmer !== "function") return null;
  try {
    const reply = await providerSandboxConfirmer({ ...target });
    return validateReconfirmationReply(reply, target);
  } catch {
    return null;
  }
}
async function invokeWithProviderSandboxReconfirmation(invokeAttempt) {
  try {
    const firstResult = await invokeAttempt(null);
    const target = extractValidReconfirmationTarget(firstResult);
    if (!target || typeof providerSandboxConfirmer !== "function") {
      return firstResult;
    }
    const reconfirmation = await requestPreloadReconfirmation(target);
    if (!reconfirmation) {
      return firstResult;
    }
    return await invokeAttempt(reconfirmation);
  } catch (err) {
    const target = extractValidReconfirmationTarget(err);
    if (!target || typeof providerSandboxConfirmer !== "function") {
      throw err;
    }
    const reconfirmation = await requestPreloadReconfirmation(target);
    if (!reconfirmation) {
      throw err;
    }
    return await invokeAttempt(reconfirmation);
  }
}
function createSecurityApi() {
  return {
    getPolicy: () => import_electron66.ipcRenderer.invoke("security:getPolicy"),
    savePolicy: (patch) => import_electron66.ipcRenderer.invoke("security:savePolicy", patch),
    getAuditLog: (query) => import_electron66.ipcRenderer.invoke("security:getAuditLog", query),
    clearAuditLog: () => import_electron66.ipcRenderer.invoke("security:clearAuditLog"),
    listRules: () => import_electron66.ipcRenderer.invoke("security:listRules"),
    addRule: (rule) => import_electron66.ipcRenderer.invoke("security:addRule", rule),
    removeRule: (ruleId) => import_electron66.ipcRenderer.invoke("security:removeRule", ruleId),
    probeCodexSandbox: (options) => import_electron66.ipcRenderer.invoke("security:probeCodexSandbox", options),
    getStatus: () => import_electron66.ipcRenderer.invoke("security:getStatus"),
    getProviderSandboxState: () => import_electron66.ipcRenderer.invoke("security:getProviderSandboxState"),
    setProviderSandboxConsent: (payload) => import_electron66.ipcRenderer.invoke("security:setProviderSandboxConsent", payload),
    registerProviderSandboxConfirmer: (fn) => {
      if (typeof fn !== "function") {
        throw new TypeError("registerProviderSandboxConfirmer requires a function");
      }
      providerSandboxConfirmer = fn;
    }
  };
}

// src/shared/maestro-cli.ts
var MAESTRO_CLI_PATH_ARG_PREFIX = "--maestro-cli-path=";

// src/main/preload/index.ts
var resolvedMaestroCliPath = process.argv.find((a) => a.startsWith(MAESTRO_CLI_PATH_ARG_PREFIX))?.slice(MAESTRO_CLI_PATH_ARG_PREFIX.length) ?? null;
import_electron65.contextBridge.exposeInMainWorld("maestro", {
  sidebarQuota: {
    get: (provider, sessionId, cacheOnly = false) => import_electron65.ipcRenderer.invoke("sidebar-quota:get", provider, sessionId, cacheOnly === true),
    onChanged: (callback) => {
      const listener = (_event, provider, invalidated) => callback(provider, invalidated);
      import_electron65.ipcRenderer.on("sidebar-quota:changed", listener);
      return () => import_electron65.ipcRenderer.removeListener("sidebar-quota:changed", listener);
    }
  },
  // Settings API
  settings: createSettingsApi(),
  // Sessions persistence API
  sessions: createSessionsApi(),
  // Groups persistence API
  groups: createGroupsApi(),
  // Process/Session API
  process: createProcessApi(),
  feedback: createFeedbackApi(),
  // Agent Error Handling API
  agentError: createAgentErrorApi(),
  // Context Merge API
  context: createContextApi(),
  // Web interface API
  web: createWebApi(),
  // Git API
  git: createGitApi(),
  // File System API
  fs: createFsApi(),
  parquet: createParquetApi(),
  // Web Server API
  webserver: createWebserverApi(),
  // Live Session API
  live: createLiveApi(),
  // Web Login API (accounts for the web interface - desktop-only)
  webLogin: createWebLoginApi(),
  // Prompt Links API (maestro://run/<token> - desktop-only)
  promptLinks: createPromptLinksApi(),
  // Agent API
  agents: createAgentsApi(),
  // Dialog API
  dialog: createDialogApi(),
  engineering: process.platform === "win32" ? {
    keil: {
      detect: () => import_electron65.ipcRenderer.invoke("keil:detect"),
      choose: () => import_electron65.ipcRenderer.invoke("keil:choose"),
      open: (project) => import_electron65.ipcRenderer.invoke("keil:open", project),
      build: (project, target) => import_electron65.ipcRenderer.invoke("keil:build", project, target)
    },
    status: () => import_electron65.ipcRenderer.invoke("engineering:status"),
    launch: () => import_electron65.ipcRenderer.invoke("engineering:launch"),
    setupStatus: (options) => import_electron65.ipcRenderer.invoke("engineering:setupStatus", options),
    setupConfigure: (clientIds) => import_electron65.ipcRenderer.invoke("engineering:setupConfigure", clientIds),
    setupRemove: (clientIds) => import_electron65.ipcRenderer.invoke("engineering:setupRemove", clientIds),
    setupPrompt: (action) => import_electron65.ipcRenderer.invoke("engineering:setupPrompt", action),
    setupInstallPython: () => import_electron65.ipcRenderer.invoke("engineering:setupInstallPython"),
    onSetupProgress: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      import_electron65.ipcRenderer.on("engineering:setupProgress", wrapped);
      return () => import_electron65.ipcRenderer.removeListener("engineering:setupProgress", wrapped);
    },
    onSetupPromptRequest: (handler) => {
      const wrapped = (_event, payload) => handler(payload);
      import_electron65.ipcRenderer.on("engineering:setupPromptRequest", wrapped);
      return () => import_electron65.ipcRenderer.removeListener("engineering:setupPromptRequest", wrapped);
    }
  } : void 0,
  // Font API
  fonts: createFontsApi(),
  // Shells API (terminal shells)
  shells: createShellsApi(),
  // Shell API
  shell: createShellApi(),
  // Tunnel API (Cloudflare)
  tunnel: createTunnelApi(),
  // SSH Remote API
  sshRemote: createSshRemoteApi(),
  // Sync API
  sync: createSyncApi(),
  // DevTools API
  devtools: createDevtoolsApi(),
  // Power Management API
  power: createPowerApi(),
  // Updates API
  updates: createUpdatesApi(),
  // Logger API
  logger: createLoggerApi(),
  // Claude Code sessions API (DEPRECATED)
  claude: createClaudeApi(),
  // Agent Sessions API (preferred)
  agentSessions: createAgentSessionsApi(),
  // Temp file API
  tempfile: createTempfileApi(),
  // History API
  history: createHistoryApi(),
  // CLI activity API
  cli: createCliApi(),
  // Spec Kit API
  speckit: createSpeckitApi(),
  // OpenSpec API
  openspec: createOpenspecApi(),
  // BMAD API
  bmad: createBmadApi(),
  // Notification API
  notification: createNotificationApi(),
  // Attachments API
  attachments: createAttachmentsApi(),
  // Auto Run API
  autorun: createAutorunApi(),
  // Playbooks API
  playbooks: createPlaybooksApi(),
  // Marketplace API
  marketplace: createMarketplaceApi(),
  // Debug Package API
  debug: createDebugApi(),
  // Document Graph API
  documentGraph: createDocumentGraphApi(),
  // Group Chat API
  groupChat: createGroupChatApi(),
  // Cross-Agent Dispatch API (@mentions)
  crossAgent: createCrossAgentApi(),
  // App lifecycle API
  app: createAppApi(),
  // Synchronous platform string - process.platform never changes at runtime
  platform: process.platform,
  // Resolved on-disk maestro-cli.js path (dev vs packaged), or null. Used by
  // the shared template resolver for `{{MAESTRO_CLI_PATH}}`.
  maestroCliPath: resolvedMaestroCliPath,
  // Stats API
  stats: createStatsApi(),
  // Cue Stats API (Cue Dashboard aggregation query)
  cueStats: createCueStatsApi(),
  // Leaderboard API
  leaderboard: createLeaderboardApi(),
  // Symphony API (token donations / open source contributions)
  symphony: createSymphonyApi(),
  // Tab Naming API (automatic tab name generation)
  tabNaming: createTabNamingApi(),
  // Tab lifecycle API (renderer -> main tab-close notification)
  tabs: createTabsApi(),
  // AI Command API (plain-English request -> one shell command line)
  aiCommand: createAiCommandApi(),
  // Director's Notes API (unified history + synopsis)
  directorNotes: createDirectorNotesApi(),
  // Cue API (event-driven automation)
  cue: createCueApi(),
  // Cue Backup API (Cue modal Backup tab - snapshot/restore cue.yaml + prompts)
  cueBackup: createCueBackupApi(),
  // Pianola API (autonomous manager: rules + decision log)
  pianola: createPianolaApi(),
  // Plugins API (community plugin subsystem: list/toggle/install/uninstall)
  plugins: createPluginsApi(),
  // WakaTime API (CLI check, API key validation)
  wakatime: createWakatimeApi(),
  // Maestro CLI API (status + install/update)
  maestroCli: createMaestroCliApi(),
  // Core Prompts API (view, edit, reset system prompts)
  prompts: createPromptsApi(),
  // Agent memory API (Memory Viewer: Claude Code per project, Codex per account)
  memory: createMemoryApi(),
  // Context Timeline capture log (backfills the per-agent turn history)
  contextTimeline: createContextTimelineApi(),
  // AgentRun control-plane API (neutral run/campaign ledger)
  agentRun: createAgentRunApi(),
  // Coworking API (per-agent MCP installer + terminal registry sync)
  coworking: createCoworkingApi(),
  // Browser Session API (clear per-partition browsing data)
  browserSession: createBrowserSessionApi(),
  // Multi-window API (window.maestro.windows.* - enumerate/create/move windows)
  windows: createWindowsApi(),
  // Session Images API (resolve maestro-image:// refs back to data URLs)
  images: createImagesApi(),
  // Codex `visualize` content references rendered inline
  codexVisualization: createCodexVisualizationApi(),
  // Maestro Security boundary, auto-review, execpolicy, audit & sandbox probe API
  security: createSecurityApi()
});
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  createAgentErrorApi,
  createAgentRunApi,
  createAgentSessionsApi,
  createAgentsApi,
  createAppApi,
  createAttachmentsApi,
  createAutorunApi,
  createBmadApi,
  createBrowserSessionApi,
  createClaudeApi,
  createCliApi,
  createCodexVisualizationApi,
  createContextApi,
  createCoworkingApi,
  createCrossAgentApi,
  createCueApi,
  createCueBackupApi,
  createCueStatsApi,
  createDebugApi,
  createDevtoolsApi,
  createDialogApi,
  createDirectorNotesApi,
  createDocumentGraphApi,
  createFeedbackApi,
  createFontsApi,
  createFsApi,
  createGitApi,
  createGroupChatApi,
  createGroupsApi,
  createHistoryApi,
  createImagesApi,
  createLeaderboardApi,
  createLiveApi,
  createLoggerApi,
  createMaestroCliApi,
  createMarketplaceApi,
  createMemoryApi,
  createNotificationApi,
  createOpenspecApi,
  createParquetApi,
  createPianolaApi,
  createPlaybooksApi,
  createPluginsApi,
  createPowerApi,
  createProcessApi,
  createPromptLinksApi,
  createPromptsApi,
  createSessionsApi,
  createSettingsApi,
  createShellApi,
  createShellsApi,
  createSpeckitApi,
  createSshRemoteApi,
  createStatsApi,
  createSymphonyApi,
  createSyncApi,
  createTabNamingApi,
  createTempfileApi,
  createTunnelApi,
  createUpdatesApi,
  createWakatimeApi,
  createWebApi,
  createWebLoginApi,
  createWebserverApi,
  createWindowsApi
});
