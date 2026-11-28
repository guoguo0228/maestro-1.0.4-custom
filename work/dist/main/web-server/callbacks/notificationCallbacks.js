"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerNotificationCallbacks = registerNotificationCallbacks;
const remoteRequest_1 = require("./remoteRequest");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerNotificationCallbacks(server, deps) {
    const { getMainWindow } = deps;
    const remoteRequest = (0, remoteRequest_1.createRemoteRequest)(getMainWindow);
    server.setNotificationInboxCallback((request) => remoteRequest('notificationInbox', 'notificationInbox', { success: false, error: 'Notification inbox unavailable or timed out' }, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:notificationInbox', request, responseChannel)));
    server.setNotifyToastCallback(async (params) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for notifyToast', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for notifyToast', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:notifyToast', params);
        return true;
    });
    server.setNotifyCenterFlashCallback(async (params) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for notifyCenterFlash', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for notifyCenterFlash', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:notifyCenterFlash', params);
        return true;
    });
}
