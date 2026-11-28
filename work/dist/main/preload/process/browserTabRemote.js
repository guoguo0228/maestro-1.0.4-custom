"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBrowserTabRemoteApi = createBrowserTabRemoteApi;
const electron_1 = require("electron");
function createBrowserTabRemoteApi() {
    return {
        /**
         * Subscribe to remote open browser tab from CLI/web interface.
         * Renderer must ack success via sendRemoteOpenBrowserTabResponse.
         * If the callback throws synchronously, ack false first so the CLI
         * doesn't wait for the 5s response timeout, then rethrow for Sentry.
         */
        onRemoteOpenBrowserTab: (callback) => {
            const handler = (_, sessionId, url, responseChannel, options) => {
                try {
                    callback(sessionId, url, responseChannel, options ?? {});
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:openBrowserTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:openBrowserTab', handler);
        },
        /**
         * Send response for remote open browser tab. The tab id lets the caller
         * close the tab again later (see `sendRemoteCloseBrowserTabResponse`).
         */
        sendRemoteOpenBrowserTabResponse: (responseChannel, success, tabId) => {
            electron_1.ipcRenderer.send(responseChannel, { success, tabId });
        },
        /**
         * Subscribe to remote close browser tab from CLI/web interface.
         * Renderer must ack via sendRemoteCloseBrowserTabResponse.
         */
        onRemoteCloseBrowserTab: (callback) => {
            const handler = (_, tabId, responseChannel) => {
                try {
                    callback(tabId, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, false);
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:closeBrowserTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:closeBrowserTab', handler);
        },
        /**
         * Send response for remote close browser tab
         */
        sendRemoteCloseBrowserTabResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
        /**
         * Subscribe to remote open terminal tab from CLI/web interface.
         * Renderer must ack success via sendRemoteOpenTerminalTabResponse.
         * Ack false before rethrowing synchronous callback errors so the CLI
         * doesn't wait for the 5s response timeout.
         */
        onRemoteOpenTerminalTab: (callback) => {
            const handler = (_, sessionId, config, responseChannel, options) => {
                try {
                    callback(sessionId, config, responseChannel, {
                        background: options?.background === true,
                    });
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, false);
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:openTerminalTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:openTerminalTab', handler);
        },
        /**
         * Send response for remote open terminal tab
         */
        sendRemoteOpenTerminalTabResponse: (responseChannel, success, tabId) => {
            electron_1.ipcRenderer.send(responseChannel, { success, tabId });
        },
        /**
         * Subscribe to remote writes into an existing terminal tab from CLI/web
         * interface. Renderer must ack via sendRemoteWriteTerminalTabResponse.
         */
        onRemoteWriteTerminalTab: (callback) => {
            const handler = (_, sessionId, payload, responseChannel) => {
                try {
                    callback(sessionId, payload, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false, error: 'Renderer error' });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:writeTerminalTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:writeTerminalTab', handler);
        },
        /**
         * Send response for a remote terminal write. The resolved tab is echoed
         * back so the CLI can report which terminal actually received the command.
         */
        sendRemoteWriteTerminalTabResponse: (responseChannel, success, result) => {
            electron_1.ipcRenderer.send(responseChannel, { success, ...result });
        },
        /**
         * Subscribe to remote terminal tab listing from CLI/web interface.
         */
        onRemoteListTerminalTabs: (callback) => {
            const handler = (_, sessionId, responseChannel) => {
                try {
                    callback(sessionId, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, []);
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:listTerminalTabs', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:listTerminalTabs', handler);
        },
        /**
         * Send response for a remote terminal tab listing.
         */
        sendRemoteListTerminalTabsResponse: (responseChannel, tabs) => {
            electron_1.ipcRenderer.send(responseChannel, tabs);
        },
        /**
         * Subscribe to remote terminal scrollback reads from CLI/web interface.
         * Renderer must ack via sendRemoteReadTerminalTabResponse.
         */
        onRemoteReadTerminalTab: (callback) => {
            const handler = (_, sessionId, payload, responseChannel) => {
                try {
                    callback(sessionId, payload, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, { success: false, error: 'Renderer error' });
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:readTerminalTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:readTerminalTab', handler);
        },
        /**
         * Send response for a remote terminal scrollback read. The resolved tab is
         * echoed back so the CLI can report which terminal it actually read.
         */
        sendRemoteReadTerminalTabResponse: (responseChannel, success, result) => {
            electron_1.ipcRenderer.send(responseChannel, { success, ...result });
        },
        /**
         * Subscribe to remote "new AI tab with prompt" from CLI/web interface.
         * Renderer must ack success via sendRemoteNewAITabWithPromptResponse.
         * Ack false before rethrowing synchronous callback errors so the CLI
         * doesn't wait for the 5s response timeout.
         */
        onRemoteNewAITabWithPrompt: (callback) => {
            const handler = (_, sessionId, prompt, responseChannel, background) => {
                try {
                    callback(sessionId, prompt, responseChannel, background);
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, false);
                    throw error;
                }
            };
            electron_1.ipcRenderer.on('remote:newAITabWithPrompt', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:newAITabWithPrompt', handler);
        },
        /**
         * Send response for remote "new AI tab with prompt".
         * `tabId` is the id of the freshly-created tab - surfaced so
         * `maestro-cli dispatch --new-tab` can return an addressable id to its
         * caller without owning a persistent channel. `queued` says the prompt is
         * waiting behind the agent's current turn rather than running now, and
         * `error` is the renderer's own reason for a refusal - without it the CLI
         * can only see a missing tab id and has to guess why.
         */
        sendRemoteNewAITabWithPromptResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
