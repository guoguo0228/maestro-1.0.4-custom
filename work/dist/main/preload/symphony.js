"use strict";
/**
 * Preload API for Symphony operations
 *
 * Provides the window.maestro.symphony namespace for:
 * - Registry and issue fetching
 * - Contribution lifecycle management
 * - Real-time updates
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSymphonyApi = createSymphonyApi;
const electron_1 = require("electron");
/**
 * Creates the Symphony API object for preload exposure
 */
function createSymphonyApi() {
    return {
        // Registry operations
        getRegistry: (forceRefresh) => electron_1.ipcRenderer.invoke('symphony:getRegistry', forceRefresh),
        getIssues: (repoSlug, forceRefresh) => electron_1.ipcRenderer.invoke('symphony:getIssues', repoSlug, forceRefresh),
        getIssueCounts: (repoSlugs, forceRefresh) => electron_1.ipcRenderer.invoke('symphony:getIssueCounts', repoSlugs, forceRefresh),
        // State operations
        getState: () => electron_1.ipcRenderer.invoke('symphony:getState'),
        getActive: () => electron_1.ipcRenderer.invoke('symphony:getActive'),
        getCompleted: (limit) => electron_1.ipcRenderer.invoke('symphony:getCompleted', limit),
        getStats: () => electron_1.ipcRenderer.invoke('symphony:getStats'),
        // Contribution lifecycle
        start: (params) => electron_1.ipcRenderer.invoke('symphony:start', params),
        registerActive: (params) => electron_1.ipcRenderer.invoke('symphony:registerActive', params),
        updateStatus: (params) => electron_1.ipcRenderer.invoke('symphony:updateStatus', params),
        complete: (params) => electron_1.ipcRenderer.invoke('symphony:complete', params),
        cancel: (contributionId, cleanup) => electron_1.ipcRenderer.invoke('symphony:cancel', contributionId, cleanup),
        checkPRStatuses: () => electron_1.ipcRenderer.invoke('symphony:checkPRStatuses'),
        syncContribution: (contributionId) => electron_1.ipcRenderer.invoke('symphony:syncContribution', contributionId),
        // Cache operations
        clearCache: () => electron_1.ipcRenderer.invoke('symphony:clearCache'),
        // Clone and contribution start helpers
        cloneRepo: (params) => electron_1.ipcRenderer.invoke('symphony:cloneRepo', params),
        startContribution: (params) => electron_1.ipcRenderer.invoke('symphony:startContribution', params),
        createDraftPR: (params) => electron_1.ipcRenderer.invoke('symphony:createDraftPR', params),
        fetchDocumentContent: (url) => electron_1.ipcRenderer.invoke('symphony:fetchDocumentContent', { url }),
        manualCredit: (params) => electron_1.ipcRenderer.invoke('symphony:manualCredit', params),
        // Real-time updates
        onUpdated: (callback) => {
            const handler = () => callback();
            electron_1.ipcRenderer.on('symphony:updated', handler);
            return () => electron_1.ipcRenderer.removeListener('symphony:updated', handler);
        },
        onContributionStarted: (callback) => {
            const handler = (_event, data) => callback(data);
            electron_1.ipcRenderer.on('symphony:contributionStarted', handler);
            return () => electron_1.ipcRenderer.removeListener('symphony:contributionStarted', handler);
        },
        onPRCreated: (callback) => {
            const handler = (_event, data) => callback(data);
            electron_1.ipcRenderer.on('symphony:prCreated', handler);
            return () => electron_1.ipcRenderer.removeListener('symphony:prCreated', handler);
        },
    };
}
