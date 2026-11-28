"use strict";
/**
 * Preload API for file operations
 *
 * Provides the window.maestro.tempfile, history, and cli namespaces for:
 * - Temporary file operations
 * - History persistence
 * - CLI activity monitoring
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTempfileApi = createTempfileApi;
exports.createHistoryApi = createHistoryApi;
exports.createCliApi = createCliApi;
const electron_1 = require("electron");
/**
 * Creates the tempfile API object for preload exposure
 */
function createTempfileApi() {
    return {
        write: (content, filename) => electron_1.ipcRenderer.invoke('tempfile:write', content, filename),
        read: (filePath) => electron_1.ipcRenderer.invoke('tempfile:read', filePath),
        delete: (filePath) => electron_1.ipcRenderer.invoke('tempfile:delete', filePath),
    };
}
/**
 * Creates the history API object for preload exposure
 */
function createHistoryApi() {
    return {
        getAll: (projectPath, sessionId, sharedContext) => electron_1.ipcRenderer.invoke('history:getAll', projectPath, sessionId, sharedContext),
        getAllPaginated: (options) => electron_1.ipcRenderer.invoke('history:getAllPaginated', options),
        /**
         * The individual runs behind one collapsed Cue row. `groupKey` is the
         * `cueGroup.key` the grouped read put on that row, and `lookbackHours`
         * must match the window it was counted over.
         */
        getCueGroupRuns: (options) => electron_1.ipcRenderer.invoke('history:getCueGroupRuns', options),
        add: (entry, sharedContext) => electron_1.ipcRenderer.invoke('history:add', entry, sharedContext),
        clear: (projectPath) => electron_1.ipcRenderer.invoke('history:clear', projectPath),
        delete: (entryId, sessionId) => electron_1.ipcRenderer.invoke('history:delete', entryId, sessionId),
        update: (entryId, updates, sessionId) => electron_1.ipcRenderer.invoke('history:update', entryId, updates, sessionId),
        updateSessionName: (agentSessionId, sessionName) => electron_1.ipcRenderer.invoke('history:updateSessionName', agentSessionId, sessionName),
        getFilePath: (sessionId) => electron_1.ipcRenderer.invoke('history:getFilePath', sessionId),
        listSessions: () => electron_1.ipcRenderer.invoke('history:listSessions'),
        // Cached graph buckets for a single session. The lookback parameter
        // controls the window - `null` for "all time", or hours back from
        // "now". Each (bucketCount, lookback) pair gets its own cached
        // aggregate keyed by source-file fingerprint.
        getGraphData: (sessionId, bucketCount, lookbackHours, sharedContext, projectPath) => electron_1.ipcRenderer.invoke('history:getGraphData', sessionId, bucketCount, lookbackHours, sharedContext, projectPath),
        // Resolve the offset (newest-first sorted, with the same lookback
        // filter applied to the paginated list) of the first entry whose
        // timestamp is <= the given timestamp. Powers the activity-graph's
        // click-to-jump behavior.
        getOffsetForTimestamp: (sessionId, timestamp, lookbackHours, types) => electron_1.ipcRenderer.invoke('history:getOffsetForTimestamp', sessionId, timestamp, lookbackHours, types),
        onExternalChange: (handler) => {
            const wrappedHandler = () => handler();
            electron_1.ipcRenderer.on('history:externalChange', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('history:externalChange', wrappedHandler);
        },
        reload: () => electron_1.ipcRenderer.invoke('history:reload'),
    };
}
/**
 * Creates the CLI activity API object for preload exposure
 */
function createCliApi() {
    return {
        getActivity: () => electron_1.ipcRenderer.invoke('cli:getActivity'),
        onActivityChange: (handler) => {
            const wrappedHandler = () => handler();
            electron_1.ipcRenderer.on('cli:activityChange', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('cli:activityChange', wrappedHandler);
        },
    };
}
