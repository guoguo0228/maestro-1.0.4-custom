"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSessionCrudRemoteApi = createSessionCrudRemoteApi;
const electron_1 = require("electron");
function createSessionCrudRemoteApi() {
    return {
        /**
         * Subscribe to remote create-worktree-agent from the CLI. Creates a new
         * agent in a git worktree branched off a parent agent, without Auto Run.
         */
        onRemoteCreateWorktreeSession: (callback) => {
            const handler = (_, parentSessionId, config, responseChannel, background) => {
                try {
                    // callback may return a promise even though typed as void
                    Promise.resolve(callback(parentSessionId, config, responseChannel, background === true)).catch((error) => {
                        electron_1.ipcRenderer.send(responseChannel, {
                            success: false,
                            error: error instanceof Error ? error.message : String(error),
                        });
                    });
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, {
                        success: false,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            };
            electron_1.ipcRenderer.on('remote:createWorktreeSession', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:createWorktreeSession', handler);
        },
        /**
         * Send response for remote create-worktree-agent
         */
        sendRemoteCreateWorktreeSessionResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote create session from web interface
         * Uses request-response pattern with a unique responseChannel
         *
         * `background` is the last argument and must be forwarded: the renderer
         * gates its Left Bar switch on it, and a handler that stops at
         * `responseChannel` silently turns every `create-agent --background` back
         * into a foreground create (issue #1496).
         */
        onRemoteCreateSession: (callback) => {
            const handler = (_, name, toolType, cwd, groupId, config, responseChannel, background) => callback(name, toolType, cwd, groupId, config, responseChannel, background);
            electron_1.ipcRenderer.on('remote:createSession', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:createSession', handler);
        },
        /**
         * Send response for remote create session
         */
        sendRemoteCreateSessionResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote delete session from web interface (fire-and-forget)
         */
        onRemoteDeleteSession: (callback) => {
            const handler = (_, sessionId) => callback(sessionId);
            electron_1.ipcRenderer.on('remote:deleteSession', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:deleteSession', handler);
        },
        /**
         * Subscribe to remote rename session from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteRenameSession: (callback) => {
            const handler = (_, sessionId, newName, responseChannel) => callback(sessionId, newName, responseChannel);
            electron_1.ipcRenderer.on('remote:renameSession', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:renameSession', handler);
        },
        /**
         * Send response for remote rename session
         */
        sendRemoteRenameSessionResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote update session cwd from CLI/web.
         * Uses request-response pattern with a unique responseChannel; the
         * renderer responds with { success, error? } so the caller can surface
         * the reason a cwd change was refused (e.g. agent still running).
         */
        onRemoteUpdateSessionCwd: (callback) => {
            const handler = (_, sessionId, newCwd, responseChannel) => callback(sessionId, newCwd, responseChannel);
            electron_1.ipcRenderer.on('remote:updateSessionCwd', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:updateSessionCwd', handler);
        },
        /**
         * Send response for remote update session cwd
         */
        sendRemoteUpdateSessionCwdResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote requests to update an agent's SSH execution config.
         * The renderer merges the partial patch and responds with { success, error? }
         * so the caller can surface why an update was refused (e.g. agent running).
         */
        onRemoteUpdateSessionSsh: (callback) => {
            const handler = (_, sessionId, sshPatch, responseChannel) => callback(sessionId, sshPatch, responseChannel);
            electron_1.ipcRenderer.on('remote:updateSessionSsh', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:updateSessionSsh', handler);
        },
        /**
         * Send response for remote update session SSH config
         */
        sendRemoteUpdateSessionSshResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote requests to update an agent's editable per-session
         * config (nudge/new-session message, custom path/args/env vars, model,
         * effort, context window, Claude token source). The renderer merges the
         * partial patch and responds with { success, error? }.
         */
        onRemoteUpdateSessionConfig: (callback) => {
            const handler = (_, sessionId, configPatch, responseChannel) => callback(sessionId, configPatch, responseChannel);
            electron_1.ipcRenderer.on('remote:updateSessionConfig', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:updateSessionConfig', handler);
        },
        /**
         * Send response for remote update session config
         */
        sendRemoteUpdateSessionConfigResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
