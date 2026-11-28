"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSessionCrudCallbacks = registerSessionCrudCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerSessionCrudCallbacks(server, deps) {
    const { getMainWindow } = deps;
    // Set up callback for web server to create a session
    // Uses IPC request-response pattern - renderer creates the session and responds with sessionId
    //
    // `background` has to reach the renderer for `create-agent --background` to
    // mean anything: the renderer's gate reads it off the event detail, so an
    // argument dropped here is indistinguishable from a foreground create and
    // the new agent takes the window from whoever is working (issue #1496).
    server.setCreateSessionCallback(async (name, toolType, cwd, groupId, config, background) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for createSession', 'WebServer');
            return null;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:createSession:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for createSession', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(null);
                return;
            }
            mainWindow.webContents.send('remote:createSession', name, toolType, cwd, groupId, config, responseChannel, background === true);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`createSession callback timed out`, 'WebServer');
                resolve(null);
            }, 10000);
        });
    });
    // Set up callback for web server to create a worktree agent off a parent.
    // Mirrors the createSession bridge: hand off to the renderer (which owns
    // the worktree-spawn helper) and resolve with the new agent's session id.
    server.setCreateWorktreeSessionCallback(async (parentSessionId, config, background) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for createWorktreeSession', 'WebServer');
            return { success: false, error: 'Main window not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:createWorktreeSession:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for createWorktreeSession', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Web contents not available' });
                return;
            }
            mainWindow.webContents.send('remote:createWorktreeSession', parentSessionId, config, responseChannel, background === true);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`createWorktreeSession callback timed out for parent ${parentSessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timeout' });
            }, 30000);
        });
    });
    // Set up callback for web server to delete a session
    // Fire-and-forget pattern
    server.setDeleteSessionCallback(async (sessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for deleteSession', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for deleteSession', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:deleteSession', sessionId);
        return true;
    });
    // Set up callback for web server to rename a session
    // Uses IPC request-response pattern
    server.setRenameSessionCallback(async (sessionId, newName) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for renameSession', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:renameSession:response:${(0, crypto_1.randomUUID)()}`;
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
                logger_1.logger.warn('webContents is not available for renameSession', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:renameSession', sessionId, newName, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`renameSession callback timed out for session ${sessionId}`, 'WebServer');
                resolve(false);
            }, 5000);
        });
    });
    // Set up callback for web server to update a session's working directory.
    // Mirrors renameSession's IPC request-response shape but returns a
    // structured result so the renderer can refuse mid-flight updates (e.g.
    // while the agent process is alive) without losing the reason.
    server.setUpdateSessionCwdCallback(async (sessionId, newCwd) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for updateSessionCwd', 'WebServer');
            return { success: false, error: 'Desktop window unavailable' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:updateSessionCwd:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve({
                    success: Boolean(result?.success),
                    error: result?.error,
                });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for updateSessionCwd', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop renderer unavailable' });
                return;
            }
            mainWindow.webContents.send('remote:updateSessionCwd', sessionId, newCwd, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`updateSessionCwd callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Renderer did not respond in time' });
            }, 5000);
        });
    });
    // Set up callback for web server to update a session's SSH execution
    // config. Mirrors updateSessionCwd's IPC request-response shape; the
    // renderer merges the partial patch and refuses while the agent process
    // is alive (the spawn target is fixed at launch time).
    server.setUpdateSessionSshCallback(async (sessionId, sshPatch) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for updateSessionSsh', 'WebServer');
            return { success: false, error: 'Desktop window unavailable' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:updateSessionSsh:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve({
                    success: Boolean(result?.success),
                    error: result?.error,
                });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for updateSessionSsh', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop renderer unavailable' });
                return;
            }
            mainWindow.webContents.send('remote:updateSessionSsh', sessionId, sshPatch, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`updateSessionSsh callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Renderer did not respond in time' });
            }, 5000);
        });
    });
    // Set up callback for web server to update an agent's editable per-session
    // config (nudge/new-session message, custom path/args/env, model, effort,
    // context window, Claude token source). Same IPC request-response shape as
    // updateSessionSsh; the renderer merges the partial patch and flushes to
    // disk. Applied even while the agent runs (these are spawn-time settings).
    server.setUpdateSessionConfigCallback(async (sessionId, configPatch) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for updateSessionConfig', 'WebServer');
            return { success: false, error: 'Desktop window unavailable' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:updateSessionConfig:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve({
                    success: Boolean(result?.success),
                    error: result?.error,
                });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for updateSessionConfig', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop renderer unavailable' });
                return;
            }
            mainWindow.webContents.send('remote:updateSessionConfig', sessionId, configPatch, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`updateSessionConfig callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Renderer did not respond in time' });
            }, 5000);
        });
    });
}
