"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerUsageAchievementsCallbacks = registerUsageAchievementsCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
function registerUsageAchievementsCallbacks(server, deps) {
    const { getMainWindow } = deps;
    // No usage dashboard callback: the old `get_usage_dashboard` message asked
    // the renderer over `remote:getUsageDashboard`, which no renderer ever
    // answered (it timed out after 15s). Clients read the dashboard through
    // `maestro-cli stats` and the web-desktop bridge instead.
    // Get achievements data - aggregates from settings store via IPC
    server.setGetAchievementsCallback(async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for getAchievements', 'WebServer');
            return [];
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:getAchievements:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result ?? []);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for getAchievements', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve([]);
                return;
            }
            mainWindow.webContents.send('remote:getAchievements', responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn('getAchievements callback timed out', 'WebServer');
                resolve([]);
            }, 10000);
        });
    });
}
