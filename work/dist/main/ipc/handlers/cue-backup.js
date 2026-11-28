"use strict";
/**
 * Cue Backup IPC Handlers
 *
 * Thin transport layer over `cue-backup-manager` - every handler is a
 * one-line delegation. Reads and writes to the user-data `cue-backups/`
 * directory. Used by the Cue modal's Backup tab.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCueBackupHandlers = registerCueBackupHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const cue_backup_manager_1 = require("../../cue/backup/cue-backup-manager");
const LOG_CONTEXT = '[CueBackup]';
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
function registerCueBackupHandlers(deps) {
    const { sessionsStore } = deps;
    electron_1.ipcMain.handle('cueBackup:create', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('create'), async () => {
        const sessions = sessionsStore.get('sessions', []);
        return (0, cue_backup_manager_1.createCueBackup)(sessions);
    }));
    electron_1.ipcMain.handle('cueBackup:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list'), async () => {
        return (0, cue_backup_manager_1.listCueBackups)();
    }));
    electron_1.ipcMain.handle('cueBackup:inspect', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('inspect'), async (args) => {
        return (0, cue_backup_manager_1.inspectCueBackup)(args.filePath);
    }));
    electron_1.ipcMain.handle('cueBackup:readFile', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('readFile'), async (args) => {
        return (0, cue_backup_manager_1.readCueBackupFile)(args.filePath, args.workspaceId, args.relativePath);
    }));
    electron_1.ipcMain.handle('cueBackup:readLive', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('readLive'), async (args) => {
        return (0, cue_backup_manager_1.readLiveCueFile)(args.cwd, args.relativePath);
    }));
    electron_1.ipcMain.handle('cueBackup:restoreFile', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('restoreFile'), async (args) => {
        (0, cue_backup_manager_1.restoreCueBackupFile)(args.filePath, args.workspaceId, args.relativePath);
    }));
    electron_1.ipcMain.handle('cueBackup:restoreAll', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('restoreAll'), async (args) => {
        return (0, cue_backup_manager_1.restoreCueBackupAll)(args.filePath);
    }));
    electron_1.ipcMain.handle('cueBackup:getDiffStatus', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getDiffStatus'), async (args) => {
        return (0, cue_backup_manager_1.getCueBackupDiffStatus)(args.filePath);
    }));
    electron_1.ipcMain.handle('cueBackup:delete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('delete'), async (args) => {
        (0, cue_backup_manager_1.deleteCueBackup)(args.filePath);
    }));
}
