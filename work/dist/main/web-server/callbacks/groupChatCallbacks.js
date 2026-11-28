"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerGroupChatCallbacks = registerGroupChatCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerGroupChatCallbacks(server, deps) {
    const { getMainWindow } = deps;
    // Get all group chats - uses IPC request-response pattern
    server.setGetGroupChatsCallback(async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for getGroupChats', 'WebServer');
            return [];
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:getGroupChats:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result || []);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for getGroupChats', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve([]);
                return;
            }
            mainWindow.webContents.send('remote:getGroupChats', responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`getGroupChats callback timed out`, 'WebServer');
                resolve([]);
            }, 10000);
        });
    });
    // Start a group chat - uses IPC request-response pattern
    server.setStartGroupChatCallback(async (topic, participantIds, options) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for startGroupChat', 'WebServer');
            return null;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:startGroupChat:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for startGroupChat', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(null);
                return;
            }
            mainWindow.webContents.send('remote:startGroupChat', topic, participantIds, responseChannel, options);
            // Longer than the other group chat calls: the renderer creates the chat,
            // spawns its moderator, auto-adds every @mentioned participant, and hands
            // the opening message over before it answers.
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`startGroupChat callback timed out`, 'WebServer');
                resolve(null);
            }, 60000);
        });
    });
    // Get group chat state - uses IPC request-response pattern
    server.setGetGroupChatStateCallback(async (chatId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for getGroupChatState', 'WebServer');
            return null;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:getGroupChatState:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for getGroupChatState', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(null);
                return;
            }
            mainWindow.webContents.send('remote:getGroupChatState', chatId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`getGroupChatState callback timed out for chat ${chatId}`, 'WebServer');
                resolve(null);
            }, 10000);
        });
    });
    // Stop group chat - uses IPC request-response pattern
    server.setStopGroupChatCallback(async (chatId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for stopGroupChat', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:stopGroupChat:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for stopGroupChat', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:stopGroupChat', chatId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`stopGroupChat callback timed out for chat ${chatId}`, 'WebServer');
                resolve(false);
            }, 10000);
        });
    });
    // Archive or restore a group chat - uses IPC request-response pattern, so
    // the renderer's store (the Left Bar list) changes with the file on disk.
    server.setArchiveGroupChatCallback(async (chatId, archived) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for archiveGroupChat', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:archiveGroupChat:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for archiveGroupChat', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:archiveGroupChat', chatId, archived, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`archiveGroupChat callback timed out for chat ${chatId}`, 'WebServer');
                resolve(false);
            }, 10000);
        });
    });
    // Send message to group chat - uses IPC request-response pattern
    server.setSendGroupChatMessageCallback(async (chatId, message) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for sendGroupChatMessage', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:sendGroupChatMessage:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for sendGroupChatMessage', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:sendGroupChatMessage', chatId, message, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`sendGroupChatMessage callback timed out for chat ${chatId}`, 'WebServer');
                resolve(false);
            }, 10000);
        });
    });
}
