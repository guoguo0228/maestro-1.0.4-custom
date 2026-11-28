"use strict";
/**
 * Preload API for agent sessions
 *
 * Provides the window.maestro.claude and window.maestro.agentSessions namespaces for:
 * - Claude Code session storage (deprecated)
 * - Generic multi-agent session storage
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createClaudeApi = createClaudeApi;
exports.createAgentSessionsApi = createAgentSessionsApi;
const electron_1 = require("electron");
// Helper to log deprecation warnings
const logDeprecationWarning = (method, replacement) => {
    const message = replacement
        ? `[Deprecation Warning] window.maestro.claude.${method}() is deprecated. Use window.maestro.agentSessions.${replacement}() instead.`
        : `[Deprecation Warning] window.maestro.claude.${method}() is deprecated. Use the agentSessions API instead.`;
    console.warn(message);
};
/**
 * Creates the Claude Code sessions API object (DEPRECATED)
 */
function createClaudeApi() {
    return {
        listSessions: (projectPath) => {
            logDeprecationWarning('listSessions', 'list');
            return electron_1.ipcRenderer.invoke('claude:listSessions', projectPath);
        },
        listSessionsPaginated: (projectPath, options) => {
            logDeprecationWarning('listSessionsPaginated', 'listPaginated');
            return electron_1.ipcRenderer.invoke('claude:listSessionsPaginated', projectPath, options);
        },
        getProjectStats: (projectPath, ownerAgentId) => {
            logDeprecationWarning('getProjectStats');
            return electron_1.ipcRenderer.invoke('claude:getProjectStats', projectPath, ownerAgentId);
        },
        getSessionTimestamps: (projectPath) => {
            logDeprecationWarning('getSessionTimestamps');
            return electron_1.ipcRenderer.invoke('claude:getSessionTimestamps', projectPath);
        },
        onProjectStatsUpdate: (callback) => {
            logDeprecationWarning('onProjectStatsUpdate');
            const handler = (_, stats) => callback(stats);
            electron_1.ipcRenderer.on('claude:projectStatsUpdate', handler);
            return () => electron_1.ipcRenderer.removeListener('claude:projectStatsUpdate', handler);
        },
        getGlobalStats: () => {
            logDeprecationWarning('getGlobalStats');
            return electron_1.ipcRenderer.invoke('claude:getGlobalStats');
        },
        onGlobalStatsUpdate: (callback) => {
            logDeprecationWarning('onGlobalStatsUpdate');
            const handler = (_, stats) => callback(stats);
            electron_1.ipcRenderer.on('claude:globalStatsUpdate', handler);
            return () => electron_1.ipcRenderer.removeListener('claude:globalStatsUpdate', handler);
        },
        readSessionMessages: (projectPath, sessionId, options) => {
            logDeprecationWarning('readSessionMessages', 'read');
            return electron_1.ipcRenderer.invoke('claude:readSessionMessages', projectPath, sessionId, options);
        },
        searchSessions: (projectPath, query, searchMode) => {
            logDeprecationWarning('searchSessions', 'search');
            return electron_1.ipcRenderer.invoke('claude:searchSessions', projectPath, query, searchMode);
        },
        getCommands: (projectPath) => {
            logDeprecationWarning('getCommands');
            return electron_1.ipcRenderer.invoke('claude:getCommands', projectPath);
        },
        getSkills: (projectPath) => {
            logDeprecationWarning('getSkills');
            return electron_1.ipcRenderer.invoke('claude:getSkills', projectPath);
        },
        registerSessionOrigin: (projectPath, agentSessionId, origin, sessionName) => {
            logDeprecationWarning('registerSessionOrigin');
            return electron_1.ipcRenderer.invoke('claude:registerSessionOrigin', projectPath, agentSessionId, origin, sessionName);
        },
        updateSessionName: (projectPath, agentSessionId, sessionName) => {
            logDeprecationWarning('updateSessionName');
            return electron_1.ipcRenderer.invoke('claude:updateSessionName', projectPath, agentSessionId, sessionName);
        },
        updateSessionStarred: (projectPath, agentSessionId, starred) => {
            logDeprecationWarning('updateSessionStarred');
            return electron_1.ipcRenderer.invoke('claude:updateSessionStarred', projectPath, agentSessionId, starred);
        },
        updateSessionContextUsage: (projectPath, agentSessionId, contextUsage) => {
            return electron_1.ipcRenderer.invoke('claude:updateSessionContextUsage', projectPath, agentSessionId, contextUsage);
        },
        getSessionOrigins: (projectPath) => {
            logDeprecationWarning('getSessionOrigins');
            return electron_1.ipcRenderer.invoke('claude:getSessionOrigins', projectPath);
        },
        getAllNamedSessions: () => {
            logDeprecationWarning('getAllNamedSessions');
            return electron_1.ipcRenderer.invoke('claude:getAllNamedSessions');
        },
        deleteMessagePair: (projectPath, sessionId, userMessageUuid, fallbackContent) => {
            logDeprecationWarning('deleteMessagePair', 'deleteMessagePair');
            return electron_1.ipcRenderer.invoke('claude:deleteMessagePair', projectPath, sessionId, userMessageUuid, fallbackContent);
        },
    };
}
/**
 * Creates the agent sessions API object (preferred API)
 */
function createAgentSessionsApi() {
    return {
        list: (agentId, projectPath, sshRemoteId) => electron_1.ipcRenderer.invoke('agentSessions:list', agentId, projectPath, sshRemoteId),
        listPaginated: (agentId, projectPath, 
        /** `ownerAgentId` is the Maestro agent browsing; its account's pool is listed. */
        options, sshRemoteId) => electron_1.ipcRenderer.invoke('agentSessions:listPaginated', agentId, projectPath, options, sshRemoteId),
        read: (agentId, projectPath, sessionId, options, sshRemoteId) => electron_1.ipcRenderer.invoke('agentSessions:read', agentId, projectPath, sessionId, options, sshRemoteId),
        search: (agentId, projectPath, query, searchMode, sshRemoteId) => electron_1.ipcRenderer.invoke('agentSessions:search', agentId, projectPath, query, searchMode, sshRemoteId),
        getPath: (agentId, projectPath, sessionId, sshRemoteId) => electron_1.ipcRenderer.invoke('agentSessions:getPath', agentId, projectPath, sessionId, sshRemoteId),
        deleteMessagePair: (agentId, projectPath, sessionId, userMessageUuid, fallbackContent) => electron_1.ipcRenderer.invoke('agentSessions:deleteMessagePair', agentId, projectPath, sessionId, userMessageUuid, fallbackContent),
        hasStorage: (agentId) => electron_1.ipcRenderer.invoke('agentSessions:hasStorage', agentId),
        getAvailableStorages: () => electron_1.ipcRenderer.invoke('agentSessions:getAvailableStorages'),
        getGlobalStats: () => electron_1.ipcRenderer.invoke('agentSessions:getGlobalStats'),
        getAllNamedSessions: () => electron_1.ipcRenderer.invoke('agentSessions:getAllNamedSessions'),
        onGlobalStatsUpdate: (callback) => {
            const handler = (_, stats) => callback(stats);
            electron_1.ipcRenderer.on('agentSessions:globalStatsUpdate', handler);
            return () => electron_1.ipcRenderer.removeListener('agentSessions:globalStatsUpdate', handler);
        },
        registerSessionOrigin: (projectPath, agentSessionId, origin, sessionName) => electron_1.ipcRenderer.invoke('claude:registerSessionOrigin', projectPath, agentSessionId, origin, sessionName),
        updateSessionName: (projectPath, agentSessionId, sessionName) => electron_1.ipcRenderer.invoke('claude:updateSessionName', projectPath, agentSessionId, sessionName),
        getOrigins: (agentId, projectPath) => electron_1.ipcRenderer.invoke('agentSessions:getOrigins', agentId, projectPath),
        setSessionName: (agentId, projectPath, sessionId, sessionName) => electron_1.ipcRenderer.invoke('agentSessions:setSessionName', agentId, projectPath, sessionId, sessionName),
        setSessionStarred: (agentId, projectPath, sessionId, starred) => electron_1.ipcRenderer.invoke('agentSessions:setSessionStarred', agentId, projectPath, sessionId, starred),
        /**
         * Mirror a session's transcript so it survives provider-side deletion.
         * `reason` records why the copy is kept ('starred' by default, 'snoozed'
         * for a tab put away until later); a mirror lives until every reason is
         * released.
         */
        snapshotStarredTranscript: (agentId, projectPath, sessionId, sessionName, reason) => electron_1.ipcRenderer.invoke('agentSessions:snapshotStarredTranscript', agentId, projectPath, sessionId, sessionName, reason),
        /**
         * Release a snooze's hold on a mirrored transcript (on wake or dismiss).
         * Rehydrates the provider file first, so letting go of the snooze can never
         * be what loses the conversation.
         */
        releaseSnoozedTranscript: (agentId, projectPath, sessionId) => electron_1.ipcRenderer.invoke('agentSessions:releaseSnoozedTranscript', agentId, projectPath, sessionId),
    };
}
