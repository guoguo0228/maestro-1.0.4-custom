"use strict";
/**
 * Preload API for settings and persistence
 *
 * Provides the window.maestro.settings, sessions, and groups namespaces for:
 * - Application settings persistence
 * - Session list persistence
 * - Group list persistence
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSettingsApi = createSettingsApi;
exports.createSessionsApi = createSessionsApi;
exports.createGroupsApi = createGroupsApi;
exports.createAgentErrorApi = createAgentErrorApi;
const electron_1 = require("electron");
/**
 * Creates the settings API object for preload exposure
 */
function createSettingsApi() {
    return {
        get: (key) => electron_1.ipcRenderer.invoke('settings:get', key),
        set: (key, value) => electron_1.ipcRenderer.invoke('settings:set', key, value),
        getAll: () => electron_1.ipcRenderer.invoke('settings:getAll'),
        /** Listen for external settings file changes (e.g., from maestro-cli) */
        onExternalChange: (handler) => {
            const wrappedHandler = () => handler();
            electron_1.ipcRenderer.on('settings:externalChange', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('settings:externalChange', wrappedHandler);
        },
    };
}
/**
 * Creates the sessions persistence API object for preload exposure
 */
function createSessionsApi() {
    return {
        getAll: () => electron_1.ipcRenderer.invoke('sessions:getAll'),
        getBootstrap: () => electron_1.ipcRenderer.invoke('sessions:getBootstrap'),
        getDeferredContent: (sessionId, tabId, includeCommands) => electron_1.ipcRenderer.invoke('sessions:getDeferredContent', sessionId, tabId, includeCommands),
        setAll: (sessions) => electron_1.ipcRenderer.invoke('sessions:setAll', sessions),
        /**
         * Incremental persistence: merge `updates` into the stored sessions and
         * remove any whose id is in `removeIds`. Preferred over `setAll` for
         * debounced flushes - avoids cloning + serializing the entire sessions
         * tree on every change.
         */
        setMany: (updates, removeIds = []) => electron_1.ipcRenderer.invoke('sessions:setMany', updates, removeIds),
        getActiveSessionId: () => electron_1.ipcRenderer.invoke('sessions:getActiveSessionId'),
        setActiveSessionId: (id) => electron_1.ipcRenderer.invoke('sessions:setActiveSessionId', id),
        /**
         * Listen for main-side focus requests (plugin `sessions.focus` verb). The
         * main store write alone is invisible to the live renderer store, so the
         * renderer must apply the jump itself through the canonical helpers.
         */
        onFocusRequest: (handler) => {
            const wrappedHandler = (_, payload) => handler(payload);
            electron_1.ipcRenderer.on('sessions:focus-request', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('sessions:focus-request', wrappedHandler);
        },
        /**
         * Listen for agents another client added or closed. Desktop windows and
         * web-desktop clients each hold their own session tree and flush it to the
         * same store, so without this push a client only learns what the others did
         * by reloading - and its stale copy resurrects agents they closed.
         */
        onLifecycleSync: (handler) => {
            const wrappedHandler = (_, payload) => handler(payload);
            electron_1.ipcRenderer.on('sessions:lifecycleSync', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('sessions:lifecycleSync', wrappedHandler);
        },
    };
}
/**
 * Creates the groups persistence API object for preload exposure
 */
function createGroupsApi() {
    return {
        getAll: () => electron_1.ipcRenderer.invoke('groups:getAll'),
        setAll: (groups) => electron_1.ipcRenderer.invoke('groups:setAll', groups),
    };
}
/**
 * Creates the agent error handling API object for preload exposure
 */
function createAgentErrorApi() {
    return {
        clearError: (sessionId) => electron_1.ipcRenderer.invoke('agent:clearError', sessionId),
        retryAfterError: (sessionId, options) => electron_1.ipcRenderer.invoke('agent:retryAfterError', sessionId, options),
    };
}
