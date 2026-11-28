"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGitRemoteApi = createGitRemoteApi;
const electron_1 = require("electron");
function createGitRemoteApi() {
    return {
        /**
         * Subscribe to remote get git status from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteGetGitStatus: (callback) => {
            const handler = (_, sessionId, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, responseChannel)).catch(() => {
                        electron_1.ipcRenderer.send(responseChannel, { branch: '', files: [], ahead: 0, behind: 0 });
                    });
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, { branch: '', files: [], ahead: 0, behind: 0 });
                }
            };
            electron_1.ipcRenderer.on('remote:getGitStatus', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getGitStatus', handler);
        },
        /**
         * Send response for remote get git status
         */
        sendRemoteGetGitStatusResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote get git diff from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteGetGitDiff: (callback) => {
            const handler = (_, sessionId, filePath, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, filePath, responseChannel)).catch(() => {
                        electron_1.ipcRenderer.send(responseChannel, { diff: '', files: [] });
                    });
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, { diff: '', files: [] });
                }
            };
            electron_1.ipcRenderer.on('remote:getGitDiff', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getGitDiff', handler);
        },
        /**
         * Send response for remote get git diff
         */
        sendRemoteGetGitDiffResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
