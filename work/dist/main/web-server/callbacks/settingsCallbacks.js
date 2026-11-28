"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSettingsCallbacks = registerSettingsCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const web_settings_snapshot_1 = require("../web-settings-snapshot");
function registerSettingsCallbacks(server, deps) {
    const { settingsStore, getMainWindow, groupsStore, sessionsStore } = deps;
    // Set up callback for web server to read settings
    // Shares the exact field mapping the broadcast path uses below, so the two
    // can't silently drift out of sync.
    server.setGetSettingsCallback(() => (0, web_settings_snapshot_1.buildWebSettingsSnapshot)(settingsStore));
    // Set up callback for web server to modify settings
    // Uses IPC request-response pattern - forwards to renderer which applies via existing settings infrastructure
    // After a successful set, re-reads all settings and broadcasts the change to all web clients
    //
    // Note: unlike every other callback in this file, this one calls back into
    // the WebServer instance (`server.broadcastSettingsChanged`) at runtime,
    // not just at registration time - it relies on the closure over `server`.
    server.setSetSettingCallback(async (key, value) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for setSetting', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:setSetting:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                const success = result ?? false;
                // After successful setting change, broadcast updated settings to all web clients
                if (success) {
                    server.broadcastSettingsChanged((0, web_settings_snapshot_1.buildWebSettingsSnapshot)(settingsStore));
                }
                resolve(success);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for setSetting', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:setSetting', key, value, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`setSetting callback timed out for key ${key}`, 'WebServer');
                resolve(false);
            }, 5000);
        });
    });
    // Set up callback for web server to read groups
    // Direct read from groupsStore, derive sessionIds from sessions
    server.setGetGroupsCallback(() => {
        const groups = groupsStore.get('groups', []);
        const sessions = sessionsStore.get('sessions', []);
        return groups.map((g) => ({
            id: g.id,
            name: g.name,
            emoji: g.emoji || null,
            parentGroupId: g.parentGroupId,
            sessionIds: sessions.filter((s) => s.groupId === g.id).map((s) => s.id),
        }));
    });
}
