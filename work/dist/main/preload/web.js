"use strict";
/**
 * Preload API for web interface operations
 *
 * Provides the window.maestro.web, webserver, and live namespaces for:
 * - Broadcasting state to web clients
 * - Web server management
 * - Live session management
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWebApi = createWebApi;
exports.createWebserverApi = createWebserverApi;
exports.createLiveApi = createLiveApi;
const electron_1 = require("electron");
/**
 * Creates the web interface API object for preload exposure
 */
function createWebApi() {
    return {
        // Atomically reserve one agent before a renderer starts an Auto Run. Main
        // owns the claim so simultaneous desktop/browser starts cannot both win.
        claimAutoRunStart: (sessionId) => electron_1.ipcRenderer.invoke('web:claimAutoRunStart', sessionId),
        releaseAutoRunStartClaim: (sessionId) => electron_1.ipcRenderer.invoke('web:releaseAutoRunStartClaim', sessionId),
        // Create a tab in the Electron renderer, which owns canonical tab state.
        requestNewTab: (sessionId, background = false) => electron_1.ipcRenderer.invoke('web:requestNewTab', sessionId, background),
        requestCloseTab: (sessionId, tabId) => electron_1.ipcRenderer.invoke('web:requestCloseTab', sessionId, tabId),
        // Broadcast user input to web clients (for keeping web interface in sync)
        broadcastUserInput: (sessionId, command, inputMode) => electron_1.ipcRenderer.invoke('web:broadcastUserInput', sessionId, command, inputMode),
        // Broadcast AutoRun state to web clients (for showing task progress on mobile)
        broadcastAutoRunState: (sessionId, state) => electron_1.ipcRenderer.invoke('web:broadcastAutoRunState', sessionId, state),
        // Broadcast tab changes to web clients (for tab sync)
        broadcastTabsChange: (sessionId, aiTabs, activeTabId, activeTabChanged = false) => electron_1.ipcRenderer.invoke('web:broadcastTabsChange', sessionId, aiTabs, activeTabId, activeTabChanged),
        // Broadcast session state change to web clients (for real-time busy/idle updates)
        broadcastSessionState: (sessionId, state, additionalData) => electron_1.ipcRenderer.invoke('web:broadcastSessionState', sessionId, state, additionalData),
    };
}
/**
 * Creates the web server API object for preload exposure
 */
function createWebserverApi() {
    return {
        getUrl: () => electron_1.ipcRenderer.invoke('webserver:getUrl'),
        getConnectedClients: () => electron_1.ipcRenderer.invoke('webserver:getConnectedClients'),
    };
}
/**
 * Creates the live session API object for preload exposure
 */
function createLiveApi() {
    return {
        toggle: (sessionId, agentSessionId) => electron_1.ipcRenderer.invoke('live:toggle', sessionId, agentSessionId),
        getStatus: (sessionId) => electron_1.ipcRenderer.invoke('live:getStatus', sessionId),
        getDashboardUrl: () => electron_1.ipcRenderer.invoke('live:getDashboardUrl'),
        getLiveSessions: () => electron_1.ipcRenderer.invoke('live:getLiveSessions'),
        broadcastActiveSession: (sessionId) => electron_1.ipcRenderer.invoke('live:broadcastActiveSession', sessionId),
        disableAll: () => electron_1.ipcRenderer.invoke('live:disableAll'),
        startServer: () => electron_1.ipcRenderer.invoke('live:startServer'),
        stopServer: () => electron_1.ipcRenderer.invoke('live:stopServer'),
        persistCurrentToken: () => electron_1.ipcRenderer.invoke('live:persistCurrentToken'),
        // Fires when the machine moves between networks and the LAN address in
        // the URL/QR code goes stale. The server stays up; only the address to
        // display changed.
        onUrlChanged: (handler) => {
            const wrappedHandler = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('live:urlChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('live:urlChanged', wrappedHandler);
        },
        clearPersistentToken: () => electron_1.ipcRenderer.invoke('live:clearPersistentToken'),
        // Fires whenever main starts or stops the web interface or the tunnel,
        // whoever asked (the LIVE panel or `maestro-cli live`), so every window's
        // panel follows the real state.
        onStateChanged: (handler) => {
            const wrappedHandler = (_event, state) => handler(state);
            electron_1.ipcRenderer.on('live:stateChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('live:stateChanged', wrappedHandler);
        },
    };
}
