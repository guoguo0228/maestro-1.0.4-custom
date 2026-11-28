"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createNotificationApi = createNotificationApi;
/**
 * Preload API for notifications
 *
 * Provides the window.maestro.notification namespace for:
 * - Showing OS notifications
 * - Custom notification commands (e.g., TTS, logging, etc.)
 * - Notification command completion events
 */
const electron_1 = require("electron");
/**
 * Creates the notification API object for preload exposure
 */
function createNotificationApi() {
    return {
        /** Apply a history mutation in the main process and wait for durable acknowledgement. */
        changeHistory: (change) => electron_1.ipcRenderer.invoke('notification:changeHistory', change),
        /** Observe the shared history after another window's committed mutation. */
        onHistoryChanged: (callback) => {
            const handler = (_event, snapshot) => callback(snapshot);
            electron_1.ipcRenderer.on('notification:historyChanged', handler);
            return () => electron_1.ipcRenderer.removeListener('notification:historyChanged', handler);
        },
        /** Focus the window and tab currently owning this source agent. */
        navigateToSource: (sessionId, tabId, action) => electron_1.ipcRenderer.invoke('notification:navigateToSource', sessionId, tabId, action),
        /** Run in the owning window and acknowledge whether its destination was available. */
        onActivateAction: (callback) => {
            const handler = async (_event, action, responseChannel) => {
                if (!responseChannel?.startsWith('notification:activateAction:response:'))
                    return;
                try {
                    electron_1.ipcRenderer.send(responseChannel, (await callback(action)) === true);
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, false);
                }
            };
            electron_1.ipcRenderer.on('notification:activateAction', handler);
            return () => electron_1.ipcRenderer.removeListener('notification:activateAction', handler);
        },
        /**
         * Show an OS notification
         * @param title - Notification title
         * @param body - Notification body text
         * @param sessionId - Optional session ID for click-to-navigate
         * @param tabId - Optional tab ID for click-to-navigate
         */
        show: (title, body, sessionId, tabId) => electron_1.ipcRenderer.invoke('notification:show', title, body, sessionId, tabId),
        /**
         * Execute a custom notification command (e.g., TTS, logging)
         * @param text - Text to pass to the command via stdin
         * @param command - Command to execute (default: 'say' on macOS)
         * @param vars - Optional Maestro context exposed to the command as
         *   MAESTRO_NOTIFY_* environment variables (agent, tab, group, task)
         */
        speak: (text, command, vars) => 
        // Only append `vars` when provided so the wire call stays 3-arg for
        // existing callers (and their tests) that don't pass context.
        vars === undefined
            ? electron_1.ipcRenderer.invoke('notification:speak', text, command)
            : electron_1.ipcRenderer.invoke('notification:speak', text, command, vars),
        /**
         * Stop a running notification command process
         * @param notificationId - ID of the notification process to stop
         */
        stopSpeak: (notificationId) => electron_1.ipcRenderer.invoke('notification:stopSpeak', notificationId),
        /**
         * Subscribe to notification command completion events
         * @param handler - Callback when a notification command completes
         * @returns Cleanup function to unsubscribe
         */
        onCommandCompleted: (handler) => {
            const wrappedHandler = (_event, notificationId) => handler(notificationId);
            electron_1.ipcRenderer.on('notification:commandCompleted', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('notification:commandCompleted', wrappedHandler);
        },
        /** @deprecated Use onCommandCompleted instead */
        onTtsCompleted: (handler) => {
            const wrappedHandler = (_event, notificationId) => handler(notificationId);
            electron_1.ipcRenderer.on('notification:commandCompleted', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('notification:commandCompleted', wrappedHandler);
        },
    };
}
