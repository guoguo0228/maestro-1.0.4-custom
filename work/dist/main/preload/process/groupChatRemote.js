"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGroupChatRemoteApi = createGroupChatRemoteApi;
const electron_1 = require("electron");
function createGroupChatRemoteApi() {
    return {
        /**
         * Subscribe to remote get group chats from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteGetGroupChats: (callback) => {
            const handler = (_, responseChannel) => callback(responseChannel);
            electron_1.ipcRenderer.on('remote:getGroupChats', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getGroupChats', handler);
        },
        /**
         * Send response for remote get group chats
         */
        sendRemoteGetGroupChatsResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote start group chat from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteStartGroupChat: (callback) => {
            const handler = (_, topic, participantIds, responseChannel, options) => callback(topic, participantIds, responseChannel, options);
            electron_1.ipcRenderer.on('remote:startGroupChat', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:startGroupChat', handler);
        },
        /**
         * Send response for remote start group chat
         */
        sendRemoteStartGroupChatResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote get group chat state from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteGetGroupChatState: (callback) => {
            const handler = (_, chatId, responseChannel) => callback(chatId, responseChannel);
            electron_1.ipcRenderer.on('remote:getGroupChatState', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getGroupChatState', handler);
        },
        /**
         * Send response for remote get group chat state
         */
        sendRemoteGetGroupChatStateResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote stop group chat from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteStopGroupChat: (callback) => {
            const handler = (_, chatId, responseChannel) => callback(chatId, responseChannel);
            electron_1.ipcRenderer.on('remote:stopGroupChat', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:stopGroupChat', handler);
        },
        /**
         * Send response for remote stop group chat
         */
        sendRemoteStopGroupChatResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote archive/unarchive group chat (maestro-cli group-chat archive)
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteArchiveGroupChat: (callback) => {
            const handler = (_, chatId, archived, responseChannel) => callback(chatId, archived, responseChannel);
            electron_1.ipcRenderer.on('remote:archiveGroupChat', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:archiveGroupChat', handler);
        },
        /**
         * Send response for remote archive group chat
         */
        sendRemoteArchiveGroupChatResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote send group chat message from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteSendGroupChatMessage: (callback) => {
            const handler = (_, chatId, message, responseChannel) => callback(chatId, message, responseChannel);
            electron_1.ipcRenderer.on('remote:sendGroupChatMessage', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:sendGroupChatMessage', handler);
        },
        /**
         * Send response for remote send group chat message
         */
        sendRemoteSendGroupChatMessageResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
