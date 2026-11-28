"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerGistCallbacks = registerGistCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerGistCallbacks(server, deps) {
    const { getMainWindow } = deps;
    // Create gist - uses IPC request-response pattern. The renderer holds
    // the AI-tab transcripts in memory, so we forward to it and let it
    // build the payload + call the existing `git:createGist` handler.
    server.setCreateGistCallback(async (sessionId, description, isPublic, agentSessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for createGist', 'WebServer');
            return { success: false, error: 'Desktop app window is not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:createGist:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? { success: false, error: 'Empty response' });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for createGist', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop webContents not available' });
                return;
            }
            mainWindow.webContents.send('remote:createGist', sessionId, description, isPublic, agentSessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`createGist callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timed out waiting for gist creation' });
            }, 60000);
        });
    });
}
