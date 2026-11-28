"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAutoRunConfigRemoteApi = createAutoRunConfigRemoteApi;
const electron_1 = require("electron");
function createAutoRunConfigRemoteApi() {
    return {
        /**
         * Subscribe to remote refresh auto-run docs from web interface
         */
        onRemoteRefreshAutoRunDocs: (callback) => {
            const handler = (_, sessionId, background) => callback(sessionId, background);
            electron_1.ipcRenderer.on('remote:refreshAutoRunDocs', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:refreshAutoRunDocs', handler);
        },
        /**
         * Subscribe to remote configure auto-run from CLI/web interface
         */
        onRemoteConfigureAutoRun: (callback) => {
            const handler = (_, sessionId, config, responseChannel) => {
                try {
                    // callback may return a promise even though typed as void
                    Promise.resolve(callback(sessionId, config, responseChannel)).catch((error) => {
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
            electron_1.ipcRenderer.on('remote:configureAutoRun', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:configureAutoRun', handler);
        },
        /**
         * Send response for remote configure auto-run
         */
        sendRemoteConfigureAutoRunResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to a remote Goal-Driven Auto Run launch (`goal-run --visible`).
         * Mirrors `onRemoteConfigureAutoRun`, but carries the goal config instead
         * of a document list.
         */
        onRemoteLaunchGoalRun: (callback) => {
            const handler = (_, sessionId, config, responseChannel) => {
                // Ack with a failure so the CLI never hangs on a renderer regression,
                // then rethrow so Sentry still sees the bug (same shape as
                // `onRemoteSetAutoRunFolder`).
                try {
                    Promise.resolve(callback(sessionId, config, responseChannel)).catch((error) => {
                        electron_1.ipcRenderer.send(responseChannel, {
                            success: false,
                            code: 'LAUNCH_FAILED',
                            error: error instanceof Error ? error.message : String(error),
                        });
                        throw error;
                    });
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, {
                        success: false,
                        code: 'LAUNCH_FAILED',
                        error: error instanceof Error ? error.message : String(error),
                    });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:launchGoalRun', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:launchGoalRun', handler);
        },
        /**
         * Send response for a remote Goal-Driven Auto Run launch
         */
        sendRemoteLaunchGoalRunResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote set Auto Run folder from web interface
         * (request-response). Web clients use this to repoint a session at a
         * different `.maestro/` folder, mirroring desktop's `dialog.selectFolder`
         * + `handleAutoRunFolderSelected` flow.
         */
        onRemoteSetAutoRunFolder: (callback) => {
            const handler = (_, sessionId, folderPath, responseChannel) => {
                // Ack the response with a fallback so the web client doesn't hang on
                // a regression, then rethrow so Sentry actually sees the bug instead
                // of silently degrading. Mirrors `onRemoteOpenBrowserTab`'s pattern.
                try {
                    Promise.resolve(callback(sessionId, folderPath, responseChannel)).catch((error) => {
                        electron_1.ipcRenderer.send(responseChannel, {
                            success: false,
                            error: error instanceof Error ? error.message : String(error),
                        });
                        throw error;
                    });
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, {
                        success: false,
                        error: error instanceof Error ? error.message : String(error),
                    });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:setAutoRunFolder', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:setAutoRunFolder', handler);
        },
        /**
         * Send response for remote set Auto Run folder
         */
        sendRemoteSetAutoRunFolderResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote get auto-run docs from web interface (request-response)
         */
        onRemoteGetAutoRunDocs: (callback) => {
            const handler = (_, sessionId, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, responseChannel)).catch(() => {
                        electron_1.ipcRenderer.send(responseChannel, []);
                    });
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, []);
                }
            };
            electron_1.ipcRenderer.on('remote:getAutoRunDocs', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getAutoRunDocs', handler);
        },
        /**
         * Send response for remote get auto-run docs
         */
        sendRemoteGetAutoRunDocsResponse: (responseChannel, documents) => {
            electron_1.ipcRenderer.send(responseChannel, documents);
        },
        /**
         * Subscribe to remote get auto-run doc content from web interface (request-response)
         */
        onRemoteGetAutoRunDocContent: (callback) => {
            const handler = (_, sessionId, filename, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, filename, responseChannel)).catch(() => {
                        electron_1.ipcRenderer.send(responseChannel, '');
                    });
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, '');
                }
            };
            electron_1.ipcRenderer.on('remote:getAutoRunDocContent', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getAutoRunDocContent', handler);
        },
        /**
         * Send response for remote get auto-run doc content
         */
        sendRemoteGetAutoRunDocContentResponse: (responseChannel, content) => {
            electron_1.ipcRenderer.send(responseChannel, content);
        },
        /**
         * Subscribe to remote save auto-run doc from web interface (request-response)
         */
        onRemoteSaveAutoRunDoc: (callback) => {
            const handler = (_, sessionId, filename, content, responseChannel) => {
                try {
                    Promise.resolve(callback(sessionId, filename, content, responseChannel)).catch(() => {
                        electron_1.ipcRenderer.send(responseChannel, false);
                    });
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, false);
                }
            };
            electron_1.ipcRenderer.on('remote:saveAutoRunDoc', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:saveAutoRunDoc', handler);
        },
        /**
         * Send response for remote save auto-run doc
         */
        sendRemoteSaveAutoRunDocResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
