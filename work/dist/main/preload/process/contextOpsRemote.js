"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createContextOpsRemoteApi = createContextOpsRemoteApi;
const electron_1 = require("electron");
function createContextOpsRemoteApi() {
    return {
        /**
         * Subscribe to remote merge context from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteMergeContext: (callback) => {
            const handler = (_, sourceSessionId, targetSessionId, responseChannel) => callback(sourceSessionId, targetSessionId, responseChannel);
            electron_1.ipcRenderer.on('remote:mergeContext', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:mergeContext', handler);
        },
        /**
         * Send response for remote merge context
         */
        sendRemoteMergeContextResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote transfer context from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteTransferContext: (callback) => {
            const handler = (_, sourceSessionId, targetSessionId, responseChannel) => callback(sourceSessionId, targetSessionId, responseChannel);
            electron_1.ipcRenderer.on('remote:transferContext', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:transferContext', handler);
        },
        /**
         * Send response for remote transfer context
         */
        sendRemoteTransferContextResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote summarize context from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteSummarizeContext: (callback) => {
            const handler = (_, sessionId, responseChannel) => callback(sessionId, responseChannel);
            electron_1.ipcRenderer.on('remote:summarizeContext', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:summarizeContext', handler);
        },
        /**
         * Send response for remote summarize context
         */
        sendRemoteSummarizeContextResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
