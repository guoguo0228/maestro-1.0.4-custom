"use strict";
/**
 * Preload API for the coworking subsystem.
 *
 * Exposes:
 *  - install / uninstall / install-status (Settings UI)
 *  - registry sync (renderer pushes terminal state to main)
 *  - buffer-request listener (main asks renderer for a tab's scrollback)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCoworkingApi = createCoworkingApi;
const electron_1 = require("electron");
function createCoworkingApi() {
    return {
        getInstallStatus: () => electron_1.ipcRenderer.invoke('coworking:getInstallStatus'),
        install: (agentId) => electron_1.ipcRenderer.invoke('coworking:install', agentId),
        uninstall: (agentId) => electron_1.ipcRenderer.invoke('coworking:uninstall', agentId),
        installAll: () => electron_1.ipcRenderer.invoke('coworking:installAll'),
        syncSessionTerminals: (sessionId, records) => electron_1.ipcRenderer.invoke('coworking:syncSessionTerminals', sessionId, records),
        removeSession: (sessionId) => electron_1.ipcRenderer.invoke('coworking:removeSession', sessionId),
        onRequestBuffer: (callback) => {
            const handler = (_, tabUuid, sessionId, responseChannel) => callback(tabUuid, sessionId, responseChannel);
            electron_1.ipcRenderer.on('coworking:requestBuffer', handler);
            return () => electron_1.ipcRenderer.removeListener('coworking:requestBuffer', handler);
        },
        sendBufferResponse: (responseChannel, content, ok) => {
            electron_1.ipcRenderer.send(responseChannel, content, ok);
        },
        syncSessionBrowsers: (sessionId, inputs, interactionEnabled, agentType, confirmPolicy) => electron_1.ipcRenderer.invoke('coworking:syncSessionBrowsers', sessionId, inputs, interactionEnabled, agentType, confirmPolicy),
        getBrowserId: (sessionId, tabUuid) => electron_1.ipcRenderer.invoke('coworking:getBrowserId', sessionId, tabUuid),
        onRequestBrowserOp: (callback) => {
            const handler = (_, tabUuid, sessionId, op, responseChannel, needsConfirm) => callback(tabUuid, sessionId, op, responseChannel, needsConfirm);
            electron_1.ipcRenderer.on('coworking:requestBrowserOp', handler);
            return () => electron_1.ipcRenderer.removeListener('coworking:requestBrowserOp', handler);
        },
        sendBrowserOpResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
