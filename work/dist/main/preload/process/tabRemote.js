"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTabRemoteApi = createTabRemoteApi;
const electron_1 = require("electron");
function createTabRemoteApi() {
    return {
        /**
         * Subscribe to remote tab selection from web interface
         */
        onRemoteSelectTab: (callback) => {
            const handler = (_, sessionId, tabId, aiTabs) => callback(sessionId, tabId, aiTabs);
            electron_1.ipcRenderer.on('remote:selectTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:selectTab', handler);
        },
        /**
         * Subscribe to remote new tab from web interface
         */
        onRemoteNewTab: (callback) => {
            const handler = (_, sessionId, responseChannel, background) => callback(sessionId, responseChannel, background === true);
            electron_1.ipcRenderer.on('remote:newTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:newTab', handler);
        },
        /**
         * Send response for remote new tab
         */
        sendRemoteNewTabResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote close tab from web interface
         */
        onRemoteCloseTab: (callback) => {
            const handler = (_, sessionId, tabId) => callback(sessionId, tabId);
            electron_1.ipcRenderer.on('remote:closeTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:closeTab', handler);
        },
        /**
         * Subscribe to remote rename tab from web interface
         */
        onRemoteRenameTab: (callback) => {
            const handler = (_, sessionId, tabId, newName, responseChannel) => callback(sessionId, tabId, newName, responseChannel);
            electron_1.ipcRenderer.on('remote:renameTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:renameTab', handler);
        },
        sendRemoteRenameTabResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote star tab from web interface
         */
        onRemoteStarTab: (callback) => {
            const handler = (_, sessionId, tabId, starred) => callback(sessionId, tabId, starred);
            electron_1.ipcRenderer.on('remote:starTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:starTab', handler);
        },
        /**
         * Subscribe to a remote Reopen Closed Tab (`maestro-cli tab reopen`). A
         * round trip: the answer names the tab that came back, or says the
         * agent's closed-tab history was empty.
         */
        onRemoteReopenClosedTab: (callback) => {
            const handler = (_, sessionId, background, responseChannel) => callback(sessionId, background, responseChannel);
            electron_1.ipcRenderer.on('remote:reopenClosedTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:reopenClosedTab', handler);
        },
        sendRemoteReopenClosedTabResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to a remote snooze verb (`maestro-cli snooze`).
         *
         * A round trip rather than a fire-and-forget send: every verb answers the
         * caller with what it parked, woke, or listed, so the response channel is
         * part of the contract rather than an optimization.
         */
        onRemoteSnoozeCommand: (callback) => {
            const handler = (_, request, responseChannel) => callback(request, responseChannel);
            electron_1.ipcRenderer.on('remote:snoozeCommand', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:snoozeCommand', handler);
        },
        sendRemoteSnoozeCommandResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to remote reorder tab from web interface
         */
        onRemoteReorderTab: (callback) => {
            const handler = (_, sessionId, fromIndex, toIndex) => callback(sessionId, fromIndex, toIndex);
            electron_1.ipcRenderer.on('remote:reorderTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:reorderTab', handler);
        },
        /**
         * Subscribe to remote bookmark toggle from web interface
         */
        onRemoteToggleBookmark: (callback) => {
            const handler = (_, sessionId) => callback(sessionId);
            electron_1.ipcRenderer.on('remote:toggleBookmark', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:toggleBookmark', handler);
        },
        /**
         * Subscribe to remote open file tab from web interface.
         *
         * `background: true` creates the preview tab without moving the view at all:
         * neither the active agent nor the active tab within any agent changes.
         * `switchToAgent: false` is the older, weaker `--no-switch` ask - stay on
         * the current agent, but still activate the tab inside the target one.
         * `mediaMode: 'queue'` adds audio/video to the player without playing it.
         */
        onRemoteOpenFileTab: (callback) => {
            const handler = (_, sessionId, filePath, options) => callback(sessionId, filePath, {
                background: options?.background === true,
                switchToAgent: options?.switchToAgent !== false,
                mediaMode: options?.mediaMode === 'queue' ? 'queue' : 'play',
            });
            electron_1.ipcRenderer.on('remote:openFileTab', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:openFileTab', handler);
        },
        /**
         * Subscribe to a remote request to render the Document Graph over an
         * explicit set of documents (from `maestro-cli open-graph`). Paths are
         * ABSOLUTE - the renderer relativizes them against the graph's own root,
         * which is not always the cwd the caller resolved against.
         */
        onRemoteOpenDocumentGraph: (callback) => {
            const handler = (_, params) => callback(params);
            electron_1.ipcRenderer.on('remote:openDocumentGraph', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:openDocumentGraph', handler);
        },
        /**
         * Subscribe to remote refresh file tree from web interface
         */
        onRemoteRefreshFileTree: (callback) => {
            const handler = (_, sessionId) => callback(sessionId);
            electron_1.ipcRenderer.on('remote:refreshFileTree', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:refreshFileTree', handler);
        },
        /**
         * Subscribe to a remote request to open one of the app's modals /
         * dashboards (from `maestro-cli open`). `surface` is a `UiSurface.id`
         * and `tab` (when present) has already been validated against it in
         * the main process.
         */
        onRemoteOpenModal: (callback) => {
            const handler = (_, params) => callback(params);
            electron_1.ipcRenderer.on('remote:openModal', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:openModal', handler);
        },
    };
}
