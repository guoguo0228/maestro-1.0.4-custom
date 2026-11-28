"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDevAutoUpdaterStubs = registerDevAutoUpdaterStubs;
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
// Track if stub handlers have been registered (module-level to persist across createWindow calls)
let devStubsRegistered = false;
/**
 * Registers stub IPC handlers for auto-updater in development mode.
 * These provide helpful error messages instead of silent failures.
 * Uses a module-level flag to ensure handlers are only registered once.
 */
function registerDevAutoUpdaterStubs() {
    // Only register once - prevents duplicate handler errors if createWindow is called multiple times
    if (devStubsRegistered) {
        logger_1.logger.debug('Auto-updater stub handlers already registered, skipping', 'Window');
        return;
    }
    electron_1.ipcMain.handle('updates:download', async () => {
        return {
            success: false,
            error: 'Auto-update is disabled in development mode. Please check update first.',
        };
    });
    electron_1.ipcMain.handle('updates:install', async () => {
        logger_1.logger.warn('Auto-update install called in development mode', 'AutoUpdater');
    });
    electron_1.ipcMain.handle('updates:getStatus', async () => {
        return { status: 'idle' };
    });
    electron_1.ipcMain.handle('updates:checkAutoUpdater', async () => {
        return { success: false, error: 'Auto-update is disabled in development mode' };
    });
    devStubsRegistered = true;
}
