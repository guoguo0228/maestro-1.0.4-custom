"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerContextOpsCallbacks = registerContextOpsCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerContextOpsCallbacks(server, deps) {
    const { getMainWindow } = deps;
    // Merge context - uses IPC request-response pattern
    server.setMergeContextCallback(async (sourceSessionId, targetSessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for mergeContext', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:mergeContext:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? false);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for mergeContext', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:mergeContext', sourceSessionId, targetSessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`mergeContext callback timed out for sessions ${sourceSessionId} → ${targetSessionId}`, 'WebServer');
                resolve(false);
            }, 30000);
        });
    });
    // Transfer context - uses IPC request-response pattern
    server.setTransferContextCallback(async (sourceSessionId, targetSessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for transferContext', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:transferContext:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? false);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for transferContext', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:transferContext', sourceSessionId, targetSessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`transferContext callback timed out for sessions ${sourceSessionId} → ${targetSessionId}`, 'WebServer');
                resolve(false);
            }, 30000);
        });
    });
    // Summarize context - uses IPC request-response pattern
    server.setSummarizeContextCallback(async (sessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for summarizeContext', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:summarizeContext:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? false);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for summarizeContext', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:summarizeContext', sessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`summarizeContext callback timed out for session ${sessionId}`, 'WebServer');
                resolve(false);
            }, 60000);
        });
    });
}
