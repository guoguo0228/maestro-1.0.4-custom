"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSettingsRemoteApi = createSettingsRemoteApi;
const electron_1 = require("electron");
function createSettingsRemoteApi() {
    return {
        /**
         * Subscribe to remote set setting from web interface
         * Uses request-response pattern with a unique responseChannel
         */
        onRemoteSetSetting: (callback) => {
            const handler = (_, key, value, responseChannel) => callback(key, value, responseChannel);
            electron_1.ipcRenderer.on('remote:setSetting', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:setSetting', handler);
        },
        /**
         * Send response for remote set setting
         */
        sendRemoteSetSettingResponse: (responseChannel, success) => {
            electron_1.ipcRenderer.send(responseChannel, success);
        },
    };
}
