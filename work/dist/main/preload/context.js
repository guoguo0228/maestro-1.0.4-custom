"use strict";
/**
 * Preload API for context operations
 *
 * Provides the window.maestro.context namespace for:
 * - Session context transfer and grooming
 * - Context retrieval from stored sessions
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createContextApi = createContextApi;
const electron_1 = require("electron");
/**
 * Creates the context API object for preload exposure
 */
function createContextApi() {
    return {
        // Get context from a stored agent session
        getStoredSession: (agentId, projectRoot, sessionId) => electron_1.ipcRenderer.invoke('context:getStoredSession', agentId, projectRoot, sessionId),
        // Single-call grooming (recommended) - spawns batch process and returns response
        groomContext: (projectRoot, agentType, prompt, options) => electron_1.ipcRenderer.invoke('context:groomContext', projectRoot, agentType, prompt, options),
        // Cancel all active grooming sessions
        cancelGrooming: () => electron_1.ipcRenderer.invoke('context:cancelGrooming'),
    };
}
