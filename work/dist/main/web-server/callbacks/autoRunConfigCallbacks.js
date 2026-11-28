"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAutoRunConfigCallbacks = registerAutoRunConfigCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const remoteRequest_1 = require("./remoteRequest");
function registerAutoRunConfigCallbacks(server, deps) {
    const { getMainWindow } = deps;
    server.setRefreshAutoRunDocsCallback(async (sessionId, background) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for refreshAutoRunDocs', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for refreshAutoRunDocs', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:refreshAutoRunDocs', sessionId, background);
        return true;
    });
    server.setConfigureAutoRunCallback(async (sessionId, config) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for configureAutoRun', 'WebServer');
            return { success: false, error: 'Main window not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:configureAutoRun:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result || { success: false, error: 'No response' });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for configureAutoRun', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Web contents not available' });
                return;
            }
            mainWindow.webContents.send('remote:configureAutoRun', sessionId, config, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`configureAutoRun callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timeout' });
            }, 10000);
        });
    });
    // Goal-Driven Auto Run launched from the CLI (`goal-run --visible`). Uses the
    // shared remoteRequest round-trip rather than the hand-rolled listener dance
    // above. The renderer only replies once the run has actually reached a
    // running state, so the timeout is generous: startGoalRun loads the
    // `autorun-goal` prompt and reads git status before dispatching START_BATCH.
    const remoteRequest = (0, remoteRequest_1.createRemoteRequest)(getMainWindow);
    server.setLaunchGoalRunCallback(async (sessionId, config) => remoteRequest('launchGoalRun', 'launchGoalRun', { success: false, code: 'LAUNCH_TIMEOUT', error: 'Timed out waiting for the desktop app' }, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:launchGoalRun', sessionId, config, responseChannel), 20000));
    // Set up callback for web server to update the Auto Run folder on a session.
    // Mirrors `configureAutoRun` IPC pattern: bridge to renderer via remote IPC,
    // renderer-side `handleAutoRunFolderSelected` reloads docs and persists the
    // choice through normal session storage.
    server.setSessionAutoRunFolderCallback(async (sessionId, folderPath) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for setSessionAutoRunFolder', 'WebServer');
            return { success: false, error: 'Main window not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:setAutoRunFolder:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result || { success: false, error: 'No response' });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for setSessionAutoRunFolder', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Web contents not available' });
                return;
            }
            mainWindow.webContents.send('remote:setAutoRunFolder', sessionId, folderPath, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`setSessionAutoRunFolder callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timeout' });
            }, 10000);
        });
    });
    // Set up callback for web server to fetch Auto Run documents list
    // Uses IPC request-response pattern with timeout
    server.setGetAutoRunDocsCallback(async (sessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for getAutoRunDocs', 'WebServer');
            return [];
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:getAutoRunDocs:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for getAutoRunDocs', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve([]);
                return;
            }
            mainWindow.webContents.send('remote:getAutoRunDocs', sessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`getAutoRunDocs callback timed out for session ${sessionId}`, 'WebServer');
                resolve([]);
            }, 10000);
        });
    });
    // Set up callback for web server to fetch Auto Run document content
    // Uses IPC request-response pattern with timeout
    server.setGetAutoRunDocContentCallback(async (sessionId, filename) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for getAutoRunDocContent', 'WebServer');
            return '';
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:getAutoRunDocContent:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? '');
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for getAutoRunDocContent', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve('');
                return;
            }
            mainWindow.webContents.send('remote:getAutoRunDocContent', sessionId, filename, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`getAutoRunDocContent callback timed out for session ${sessionId}`, 'WebServer');
                resolve('');
            }, 10000);
        });
    });
    // Set up callback for web server to save Auto Run document content
    // Uses IPC request-response pattern with timeout
    server.setSaveAutoRunDocCallback(async (sessionId, filename, content) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for saveAutoRunDoc', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:saveAutoRunDoc:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for saveAutoRunDoc', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:saveAutoRunDoc', sessionId, filename, content, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`saveAutoRunDoc callback timed out for session ${sessionId}`, 'WebServer');
                resolve(false);
            }, 10000);
        });
    });
}
