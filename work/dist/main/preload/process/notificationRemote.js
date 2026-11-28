"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createNotificationRemoteApi = createNotificationRemoteApi;
const electron_1 = require("electron");
function createNotificationRemoteApi() {
    return {
        /** Subscribe to inbox operations and acknowledge the resulting live-store snapshot. */
        onRemoteNotificationInbox: (callback) => {
            const handler = async (_, request, responseChannel) => {
                try {
                    electron_1.ipcRenderer.send(responseChannel, await callback(request));
                }
                catch (error) {
                    electron_1.ipcRenderer.send(responseChannel, {
                        success: false,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            };
            electron_1.ipcRenderer.on('remote:notificationInbox', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:notificationInbox', handler);
        },
        /**
         * Subscribe to remote toast notifications from CLI/web interface.
         * Color is one of the 5 canonical Toast/Center Flash colors.
         * `dismissible: true` makes the toast sticky (no auto-dismiss, click-to-close).
         */
        onRemoteNotifyToast: (callback) => {
            const handler = (_, params) => callback(params);
            electron_1.ipcRenderer.on('remote:notifyToast', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:notifyToast', handler);
        },
        /**
         * Subscribe to remote center-flash notifications from CLI/web interface.
         * Color is one of the 5 canonical Center Flash colors.
         */
        onRemoteNotifyCenterFlash: (callback) => {
            const handler = (_, params) => callback(params);
            electron_1.ipcRenderer.on('remote:notifyCenterFlash', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:notifyCenterFlash', handler);
        },
    };
}
