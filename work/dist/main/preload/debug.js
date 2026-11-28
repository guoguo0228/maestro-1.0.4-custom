"use strict";
/**
 * Preload API for debug and document graph operations
 *
 * Provides the window.maestro.debug and window.maestro.documentGraph namespaces for:
 * - Debug package generation
 * - Document graph file watching
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDebugApi = createDebugApi;
exports.createDocumentGraphApi = createDocumentGraphApi;
const electron_1 = require("electron");
/**
 * Creates the Debug API object for preload exposure
 */
function createDebugApi() {
    return {
        createPackage: (options) => electron_1.ipcRenderer.invoke('debug:createPackage', options),
        previewPackage: () => electron_1.ipcRenderer.invoke('debug:previewPackage'),
        getAppStats: () => electron_1.ipcRenderer.invoke('debug:getAppStats'),
        // Performance profiling (Chromium contentTracing). Off by default with no
        // steady-state cost; see src/main/profiling.
        getProfilingStatus: () => electron_1.ipcRenderer.invoke('debug:getProfilingStatus'),
        startProfiling: () => electron_1.ipcRenderer.invoke('debug:startProfiling'),
        stopProfiling: () => electron_1.ipcRenderer.invoke('debug:stopProfiling'),
        // The user dismissed the progress modal mid-stop: skip the save dialog and
        // write to the default location instead.
        profilingRunInBackground: () => electron_1.ipcRenderer.invoke('debug:profilingRunInBackground'),
        // Stop the recording and bundle it to a temp .zip without a save dialog,
        // for attaching a trace to in-app feedback.
        stopProfilingToFile: () => electron_1.ipcRenderer.invoke('debug:stopProfilingToFile'),
        // Delete an abandoned temp trace zip produced by stopProfilingToFile.
        discardTrace: (filePath) => electron_1.ipcRenderer.invoke('debug:discardTrace', filePath),
        /**
         * Fire a synthetic provider credential failure through the real event
         * channel, so the whole re-authentication flow can be exercised without
         * waiting for a token to actually expire.
         */
        simulateAuthExpiry: (payload) => electron_1.ipcRenderer.invoke('debug:simulateAuthExpiry', payload),
        // Subscribe to capture progress (stopping -> compressing -> done). Returns
        // an unsubscribe function. Mirrors the documentGraph:filesChanged pattern.
        onProfilingProgress: (handler) => {
            const wrapped = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('debug:profilingProgress', wrapped);
            return () => electron_1.ipcRenderer.removeListener('debug:profilingProgress', wrapped);
        },
        /**
         * Subscribe to the buffer watchdog ending a recording. Returns an
         * unsubscribe function.
         */
        onProfilingAutoStopped: (handler) => {
            const wrapped = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('debug:profilingAutoStopped', wrapped);
            return () => electron_1.ipcRenderer.removeListener('debug:profilingAutoStopped', wrapped);
        },
    };
}
/**
 * Creates the Document Graph API object for preload exposure
 */
function createDocumentGraphApi() {
    return {
        watchFolder: (rootPath) => electron_1.ipcRenderer.invoke('documentGraph:watchFolder', rootPath),
        unwatchFolder: (rootPath) => electron_1.ipcRenderer.invoke('documentGraph:unwatchFolder', rootPath),
        onFilesChanged: (handler) => {
            const wrappedHandler = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('documentGraph:filesChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('documentGraph:filesChanged', wrappedHandler);
        },
    };
}
