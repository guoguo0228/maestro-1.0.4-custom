"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createQueueRemoteApi = createQueueRemoteApi;
const electron_1 = require("electron");
function createQueueRemoteApi() {
    return {
        /**
         * Subscribe to remote "enqueue command" from the CLI (`dispatch --queue`).
         * The renderer decides queue-vs-dispatch and must ack via
         * sendRemoteEnqueueCommandResponse. Ack failure before rethrowing
         * synchronous callback errors so the CLI doesn't wait for the timeout.
         */
        onRemoteEnqueueCommand: (callback) => {
            const handler = (_, sessionId, command, responseChannel, inputMode, tabId, images, background) => {
                try {
                    callback(sessionId, command, responseChannel, inputMode, tabId, images, background);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:enqueueCommand', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:enqueueCommand', handler);
        },
        /**
         * Send response for remote "enqueue command". Carries the queue outcome
         * (queued vs dispatched now, position, item id) so `maestro-cli dispatch
         * --queue` can report status to its caller.
         */
        sendRemoteEnqueueCommandResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote "list queue" from the CLI (`queue list`). Renderer
         * replies via sendRemoteListQueueResponse.
         */
        onRemoteListQueue: (callback) => {
            const handler = (_, sessionId, responseChannel) => {
                try {
                    callback(sessionId, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false, queues: [] });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:listQueue', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:listQueue', handler);
        },
        sendRemoteListQueueResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote "remove queue item" from the CLI (`queue remove`).
         * Renderer replies via sendRemoteRemoveQueueItemResponse.
         */
        onRemoteRemoveQueueItem: (callback) => {
            const handler = (_, sessionId, itemId, responseChannel) => {
                try {
                    callback(sessionId, itemId, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false, removed: false });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:removeQueueItem', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:removeQueueItem', handler);
        },
        sendRemoteRemoveQueueItemResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
