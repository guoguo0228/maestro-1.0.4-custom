"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGroupCrudRemoteApi = createGroupCrudRemoteApi;
const electron_1 = require("electron");
function createGroupCrudRemoteApi() {
    return {
        /**
         * Subscribe to remote create group from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteCreateGroup: (callback) => {
            const handler = (_, name, emoji, parentGroupId, appearance, responseChannel) => {
                callback(name, emoji, parentGroupId, appearance ?? {}, responseChannel);
            };
            electron_1.ipcRenderer.on('remote:createGroup', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:createGroup', handler);
        },
        /**
         * Send response for remote create group
         */
        sendRemoteCreateGroupResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote rename group from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteRenameGroup: (callback) => {
            const handler = (_, groupId, name, responseChannel) => callback(groupId, name, responseChannel);
            electron_1.ipcRenderer.on('remote:renameGroup', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:renameGroup', handler);
        },
        /**
         * Send response for remote rename group
         */
        sendRemoteRenameGroupResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote group updates (name / appearance / parent).
         * Uses request-response pattern with a unique responseChannel.
         */
        onRemoteUpdateGroup: (callback) => {
            const handler = (_, groupId, update, responseChannel) => callback(groupId, update, responseChannel);
            electron_1.ipcRenderer.on('remote:updateGroup', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:updateGroup', handler);
        },
        /**
         * Send response for remote update group
         */
        sendRemoteUpdateGroupResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote delete group from web interface (fire-and-forget)
         */
        onRemoteDeleteGroup: (callback) => {
            const handler = (_, groupId) => callback(groupId);
            electron_1.ipcRenderer.on('remote:deleteGroup', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:deleteGroup', handler);
        },
        /**
         * Subscribe to remote move session to group from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteMoveSessionToGroup: (callback) => {
            const handler = (_, sessionId, groupId, responseChannel) => callback(sessionId, groupId, responseChannel);
            electron_1.ipcRenderer.on('remote:moveSessionToGroup', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:moveSessionToGroup', handler);
        },
        /**
         * Send response for remote move session to group
         */
        sendRemoteMoveSessionToGroupResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
