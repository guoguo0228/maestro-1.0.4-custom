"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPlaybookRemoteApi = createPlaybookRemoteApi;
const electron_1 = require("electron");
/**
 * Subscribe to remote playbook CRUD from web interface (request-response).
 * Renderer forwards to window.maestro.playbooks.* IPC and replies on the channel.
 *
 * Failure handling: each handler acks the IPC channel with a neutral
 * fallback (`[]` / `null` / `false`) so the web client doesn't hang on a
 * regression, and rethrows the error so Sentry's global unhandled-rejection
 * hook still reports the cause. The web UI currently can't distinguish a
 * legitimate empty list from a transport failure with this shape - a
 * follow-up will move these to the structured `{ success, error }` payload
 * used by `onRemoteSetAutoRunFolder` (tracked in the AutoRun follow-up gist).
 */
function createPlaybookRemoteApi() {
    return {
        onRemoteListPlaybooks: (callback) => {
            const handler = (_, sessionId, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, responseChannel)).catch((err) => {
                        electron_1.ipcRenderer.send(responseChannel, []);
                        throw err;
                    });
                }
                catch (err) {
                    electron_1.ipcRenderer.send(responseChannel, []);
                    throw err;
                }
            };
            electron_1.ipcRenderer.on('remote:listPlaybooks', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:listPlaybooks', handler);
        },
        sendRemoteListPlaybooksResponse: (responseChannel, playbooks) => {
            electron_1.ipcRenderer.send(responseChannel, playbooks);
        },
        onRemoteCreatePlaybook: (callback) => {
            const handler = (_, sessionId, playbook, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, playbook, responseChannel)).catch((err) => {
                        electron_1.ipcRenderer.send(responseChannel, null);
                        throw err;
                    });
                }
                catch (err) {
                    electron_1.ipcRenderer.send(responseChannel, null);
                    throw err;
                }
            };
            electron_1.ipcRenderer.on('remote:createPlaybook', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:createPlaybook', handler);
        },
        sendRemoteCreatePlaybookResponse: (responseChannel, playbook) => {
            electron_1.ipcRenderer.send(responseChannel, playbook);
        },
        onRemoteUpdatePlaybook: (callback) => {
            const handler = (_, sessionId, playbookId, updates, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, playbookId, updates, responseChannel)).catch((err) => {
                        electron_1.ipcRenderer.send(responseChannel, null);
                        throw err;
                    });
                }
                catch (err) {
                    electron_1.ipcRenderer.send(responseChannel, null);
                    throw err;
                }
            };
            electron_1.ipcRenderer.on('remote:updatePlaybook', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:updatePlaybook', handler);
        },
        sendRemoteUpdatePlaybookResponse: (responseChannel, playbook) => {
            electron_1.ipcRenderer.send(responseChannel, playbook);
        },
        onRemoteDeletePlaybook: (callback) => {
            const handler = (_, sessionId, playbookId, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, playbookId, responseChannel)).catch((err) => {
                        electron_1.ipcRenderer.send(responseChannel, false);
                        throw err;
                    });
                }
                catch (err) {
                    electron_1.ipcRenderer.send(responseChannel, false);
                    throw err;
                }
            };
            electron_1.ipcRenderer.on('remote:deletePlaybook', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:deletePlaybook', handler);
        },
        sendRemoteDeletePlaybookResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
