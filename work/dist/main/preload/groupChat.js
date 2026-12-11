"use strict";
/**
 * Preload API for group chat operations
 *
 * Provides the window.maestro.groupChat namespace for:
 * - Group chat creation and management
 * - Moderator and participant control
 * - Chat history and messages
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGroupChatApi = createGroupChatApi;
const electron_1 = require("electron");
/**
 * Creates the Group Chat API object for preload exposure
 */
function createGroupChatApi() {
    return {
        // Storage
        create: (name, moderatorAgentId, moderatorConfig, requireIdleParticipants) => electron_1.ipcRenderer.invoke('groupChat:create', name, moderatorAgentId, moderatorConfig, requireIdleParticipants),
        list: () => electron_1.ipcRenderer.invoke('groupChat:list'),
        load: (id) => electron_1.ipcRenderer.invoke('groupChat:load', id),
        delete: (id) => electron_1.ipcRenderer.invoke('groupChat:delete', id),
        rename: (id, name) => electron_1.ipcRenderer.invoke('groupChat:rename', id, name),
        update: (id, updates) => electron_1.ipcRenderer.invoke('groupChat:update', id, updates),
        archive: (id, archived) => electron_1.ipcRenderer.invoke('groupChat:archive', id, archived),
        // Chat log
        appendMessage: (id, from, content) => electron_1.ipcRenderer.invoke('groupChat:appendMessage', id, from, content),
        getMessages: (id) => electron_1.ipcRenderer.invoke('groupChat:getMessages', id),
        saveImage: (id, imageData, filename) => electron_1.ipcRenderer.invoke('groupChat:saveImage', id, imageData, filename),
        // Moderator
        startModerator: (id) => electron_1.ipcRenderer.invoke('groupChat:startModerator', id),
        sendToModerator: (id, message, images, readOnly) => electron_1.ipcRenderer.invoke('groupChat:sendToModerator', id, message, images, readOnly),
        // Execution queue. The queue lives in MAIN, so every one of these returns
        // the whole state and main also broadcasts it on `groupChat:queueState` -
        // a client renders what it is told rather than its own private copy, which
        // is what made a phone's queue invisible to the desktop.
        submitMessage: (id, item) => electron_1.ipcRenderer.invoke('groupChat:submitMessage', id, item),
        getQueue: (id) => electron_1.ipcRenderer.invoke('groupChat:getQueue', id),
        queueAdd: (id, item) => electron_1.ipcRenderer.invoke('groupChat:queueAdd', id, item),
        queueRemove: (id, itemId) => electron_1.ipcRenderer.invoke('groupChat:queueRemove', id, itemId),
        queueReorder: (id, itemId, toIndex) => electron_1.ipcRenderer.invoke('groupChat:queueReorder', id, itemId, toIndex),
        queueResume: (id) => electron_1.ipcRenderer.invoke('groupChat:queueResume', id),
        onQueueState: (callback) => {
            const handler = (_e, groupChatId, state) => callback(groupChatId, state);
            electron_1.ipcRenderer.on('groupChat:queueState', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:queueState', handler);
        },
        stopModerator: (id) => electron_1.ipcRenderer.invoke('groupChat:stopModerator', id),
        stopAll: (id) => electron_1.ipcRenderer.invoke('groupChat:stopAll', id),
        reportAutoRunComplete: (groupChatId, participantName, summary) => electron_1.ipcRenderer.invoke('groupChat:reportAutoRunComplete', groupChatId, participantName, summary),
        getModeratorSessionId: (id) => electron_1.ipcRenderer.invoke('groupChat:getModeratorSessionId', id),
        // Participants
        addParticipant: (id, name, agentId, cwd) => electron_1.ipcRenderer.invoke('groupChat:addParticipant', id, name, agentId, cwd),
        sendToParticipant: (id, name, message, images) => electron_1.ipcRenderer.invoke('groupChat:sendToParticipant', id, name, message, images),
        setParticipantModelSettings: (id, name, sessionId, model, effort, serviceTier) => electron_1.ipcRenderer.invoke('groupChat:setParticipantModelSettings', id, name, sessionId, model, effort, ...(serviceTier === undefined ? [] : [serviceTier])),
        removeParticipant: (id, name) => electron_1.ipcRenderer.invoke('groupChat:removeParticipant', id, name),
        compactContext: id => electron_1.ipcRenderer.invoke('groupChat:compactContext', id),
        resetParticipantContext: (id, name, cwd) => electron_1.ipcRenderer.invoke('groupChat:resetParticipantContext', id, name, cwd),
        // History
        getHistory: (id) => electron_1.ipcRenderer.invoke('groupChat:getHistory', id),
        addHistoryEntry: (id, entry) => electron_1.ipcRenderer.invoke('groupChat:addHistoryEntry', id, entry),
        deleteHistoryEntry: (groupChatId, entryId) => electron_1.ipcRenderer.invoke('groupChat:deleteHistoryEntry', groupChatId, entryId),
        clearHistory: (id) => electron_1.ipcRenderer.invoke('groupChat:clearHistory', id),
        getHistoryFilePath: (id) => electron_1.ipcRenderer.invoke('groupChat:getHistoryFilePath', id),
        // Export
        getImages: (id) => electron_1.ipcRenderer.invoke('groupChat:getImages', id),
        // Events
        onMessage: (callback) => {
            const handler = (_, groupChatId, message) => callback(groupChatId, message);
            electron_1.ipcRenderer.on('groupChat:message', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:message', handler);
        },
        onMessageTime: (callback) => {
          const handler = (_, groupChatId, timestamp) => callback(groupChatId, timestamp);
          electron_1.ipcRenderer.on('groupChat:messageTime', handler);
          return () => electron_1.ipcRenderer.removeListener('groupChat:messageTime', handler);
        },
        onStateChange: (callback) => {
            const handler = (_, groupChatId, state) => callback(groupChatId, state);
            electron_1.ipcRenderer.on('groupChat:stateChange', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:stateChange', handler);
        },
        onParticipantsChanged: (callback) => {
            const handler = (_, groupChatId, participants) => callback(groupChatId, participants);
            electron_1.ipcRenderer.on('groupChat:participantsChanged', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:participantsChanged', handler);
        },
        onModeratorUsage: (callback) => {
            const handler = (_, groupChatId, usage) => callback(groupChatId, usage);
            electron_1.ipcRenderer.on('groupChat:moderatorUsage', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:moderatorUsage', handler);
        },
        onHistoryEntry: (callback) => {
            const handler = (_, groupChatId, entry) => callback(groupChatId, entry);
            electron_1.ipcRenderer.on('groupChat:historyEntry', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:historyEntry', handler);
        },
        onParticipantState: (callback) => {
            const handler = (_, groupChatId, participantName, state) => callback(groupChatId, participantName, state);
            electron_1.ipcRenderer.on('groupChat:participantState', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:participantState', handler);
        },
        onParticipantLiveOutput: (callback) => {
            const handler = (_, groupChatId, participantName, chunk) => callback(groupChatId, participantName, chunk);
            electron_1.ipcRenderer.on('groupChat:participantLiveOutput', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:participantLiveOutput', handler);
        },
        onAutoRunTriggered: (callback) => {
            const handler = (_, groupChatId, participantName, filename) => callback(groupChatId, participantName, filename);
            electron_1.ipcRenderer.on('groupChat:autoRunTriggered', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:autoRunTriggered', handler);
        },
        onAutoRunBatchComplete: (callback) => {
            const handler = (_, groupChatId, participantName) => callback(groupChatId, participantName);
            electron_1.ipcRenderer.on('groupChat:autoRunBatchComplete', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:autoRunBatchComplete', handler);
        },
        onModeratorSessionIdChanged: (callback) => {
            const handler = (_, groupChatId, sessionId) => callback(groupChatId, sessionId);
            electron_1.ipcRenderer.on('groupChat:moderatorSessionIdChanged', handler);
            return () => electron_1.ipcRenderer.removeListener('groupChat:moderatorSessionIdChanged', handler);
        },
    };
}
