"use strict";
/**
 * Preload API for logging operations
 *
 * Provides the window.maestro.logger namespace for:
 * - Application logging
 * - Log level management
 * - Real-time log subscriptions
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createLoggerApi = createLoggerApi;
const electron_1 = require("electron");
/**
 * Creates the logger API object for preload exposure
 */
function createLoggerApi() {
    return {
        log: (level, message, context, data) => electron_1.ipcRenderer.invoke('logger:log', level, message, context, data),
        getLogs: (filter) => electron_1.ipcRenderer.invoke('logger:getLogs', filter),
        clearLogs: () => electron_1.ipcRenderer.invoke('logger:clearLogs'),
        setLogLevel: (level) => electron_1.ipcRenderer.invoke('logger:setLogLevel', level),
        getLogLevel: () => electron_1.ipcRenderer.invoke('logger:getLogLevel'),
        setMaxLogBuffer: (max) => electron_1.ipcRenderer.invoke('logger:setMaxLogBuffer', max),
        getMaxLogBuffer: () => electron_1.ipcRenderer.invoke('logger:getMaxLogBuffer'),
        // Convenience method for logging toast notifications
        toast: (title, data) => electron_1.ipcRenderer.invoke('logger:log', 'toast', title, 'Toast', data),
        // Convenience method for Auto Run workflow logging (cannot be turned off)
        autorun: (message, context, data) => electron_1.ipcRenderer.invoke('logger:log', 'autorun', message, context || 'AutoRun', data),
        // Subscribe to new log entries in real-time.
        // Main forwards entries in batches via `logger:newLogBatch` to amortize
        // IPC overhead - we fan them out here so consumers keep a per-entry API.
        onNewLog: (callback) => {
            const batchHandler = (_, batch) => {
                for (const log of batch)
                    callback(log);
            };
            electron_1.ipcRenderer.on('logger:newLogBatch', batchHandler);
            return () => electron_1.ipcRenderer.removeListener('logger:newLogBatch', batchHandler);
        },
        // File logging (enabled by default on Windows for debugging)
        getLogFilePath: () => electron_1.ipcRenderer.invoke('logger:getLogFilePath'),
        isFileLoggingEnabled: () => electron_1.ipcRenderer.invoke('logger:isFileLoggingEnabled'),
        enableFileLogging: () => electron_1.ipcRenderer.invoke('logger:enableFileLogging'),
    };
}
