"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerGroupCrudCallbacks = registerGroupCrudCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const remoteRequest_1 = require("./remoteRequest");
function registerGroupCrudCallbacks(server, deps) {
    const { getMainWindow } = deps;
    const remoteRequest = (0, remoteRequest_1.createRemoteRequest)(getMainWindow);
    // Set up callback for web server to create a group
    // Uses IPC request-response pattern
    server.setCreateGroupCallback(async (name, emoji, parentGroupId, appearance) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for createGroup', 'WebServer');
            return null;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:createGroup:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result || null);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for createGroup', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(null);
                return;
            }
            mainWindow.webContents.send('remote:createGroup', name, emoji, parentGroupId, appearance ?? {}, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`createGroup callback timed out`, 'WebServer');
                resolve(null);
            }, 5000);
        });
    });
    // Set up callback for web server to update a group's name, appearance, or
    // parent. Uses the shared IPC request-response helper; the renderer answers
    // `false` when the group is gone or the reparent is illegal.
    server.setUpdateGroupCallback(async (groupId, update) => remoteRequest('updateGroup', 'updateGroup', false, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:updateGroup', groupId, update, responseChannel)));
    // Set up callback for web server to rename a group
    // Uses IPC request-response pattern
    server.setRenameGroupCallback(async (groupId, name) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for renameGroup', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:renameGroup:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for renameGroup', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:renameGroup', groupId, name, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`renameGroup callback timed out for group ${groupId}`, 'WebServer');
                resolve(false);
            }, 5000);
        });
    });
    // Set up callback for web server to delete a group
    // Fire-and-forget pattern
    server.setDeleteGroupCallback(async (groupId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for deleteGroup', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for deleteGroup', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:deleteGroup', groupId);
        return true;
    });
    // Set up callback for web server to move a session to a group
    // Uses IPC request-response pattern
    server.setMoveSessionToGroupCallback(async (sessionId, groupId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for moveSessionToGroup', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:moveSessionToGroup:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for moveSessionToGroup', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:moveSessionToGroup', sessionId, groupId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`moveSessionToGroup callback timed out for session ${sessionId}`, 'WebServer');
                resolve(false);
            }, 5000);
        });
    });
}
