"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGistRemoteApi = createGistRemoteApi;
const electron_1 = require("electron");
function createGistRemoteApi() {
    return {
        /**
         * Subscribe to remote create-gist requests from the web/CLI interface.
         * Uses request-response pattern with a unique responseChannel. Ack a
         * structured failure before rethrowing synchronous callback errors so
         * the CLI doesn't wait for the 60s response timeout.
         */
        onRemoteCreateGist: (callback) => {
            const handler = (_, sessionId, description, isPublic, agentSessionId, responseChannel) => {
                try {
                    callback(sessionId, description, isPublic, agentSessionId, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, {
                        success: false,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:createGist', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:createGist', handler);
        },
        /**
         * Send response for remote create-gist
         */
        sendRemoteCreateGistResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
