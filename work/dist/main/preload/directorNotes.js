"use strict";
/**
 * Preload API for Director's Notes operations
 *
 * Provides the window.maestro.directorNotes namespace for:
 * - Unified history aggregation across all sessions
 * - AI synopsis generation
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDirectorNotesApi = createDirectorNotesApi;
const electron_1 = require("electron");
/**
 * Creates the Director's Notes API object for preload exposure
 */
function createDirectorNotesApi() {
    return {
        // Get unified history across all sessions with pagination
        getUnifiedHistory: (options) => electron_1.ipcRenderer.invoke('director-notes:getUnifiedHistory', options),
        // Cached graph buckets aggregated across every session. The
        // lookback parameter controls the window - `null` for "all time",
        // or hours back from "now". Each (bucketCount, lookback) pair gets
        // its own cached aggregate keyed by composite source fingerprint.
        getGraphData: (bucketCount, lookbackHours) => electron_1.ipcRenderer.invoke('director-notes:getGraphData', bucketCount, lookbackHours),
        // Deterministic Rich Mode stats computed in the main process over history
        // entries: success/failure ratios, per-agent activity, timeline buckets,
        // time-spent. The single source of quantitative truth for Rich Mode.
        getRichOverviewStats: (options) => electron_1.ipcRenderer.invoke('director-notes:getRichOverviewStats', options),
        // Resolve the offset (newest-first sorted across all sessions) of
        // the first entry whose timestamp is <= the given timestamp. Powers
        // the activity graph's click-to-jump behavior in the unified view.
        getOffsetForTimestamp: (timestamp, options) => electron_1.ipcRenderer.invoke('director-notes:getOffsetForTimestamp', timestamp, options),
        // Generate AI synopsis
        generateSynopsis: (options) => electron_1.ipcRenderer.invoke('director-notes:generateSynopsis', options),
        /**
         * Subscribe to synopsis generation progress updates.
         * Returns a cleanup function to unsubscribe.
         */
        onSynopsisProgress: (callback) => {
            const handler = (_event, update) => {
                callback(update);
            };
            electron_1.ipcRenderer.on('director-notes:synopsisProgress', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('director-notes:synopsisProgress', handler);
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
            electron_1.ipcRenderer.on('history:entryAdded', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('history:entryAdded', handler);
            };
        },
    };
}
