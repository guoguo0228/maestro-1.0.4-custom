"use strict";
/**
 * Preload API for Cue backup operations
 *
 * Exposes window.maestro.cueBackup.* - create, list, inspect, read file
 * (from zip or live disk), restore single file, restore everything, delete.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueBackupApi = createCueBackupApi;
const electron_1 = require("electron");
function createCueBackupApi() {
    return {
        create: () => electron_1.ipcRenderer.invoke('cueBackup:create'),
        list: () => electron_1.ipcRenderer.invoke('cueBackup:list'),
        inspect: (filePath) => electron_1.ipcRenderer.invoke('cueBackup:inspect', { filePath }),
        readFile: (filePath, workspaceId, relativePath) => electron_1.ipcRenderer.invoke('cueBackup:readFile', { filePath, workspaceId, relativePath }),
        readLive: (cwd, relativePath) => electron_1.ipcRenderer.invoke('cueBackup:readLive', { cwd, relativePath }),
        restoreFile: (filePath, workspaceId, relativePath) => electron_1.ipcRenderer.invoke('cueBackup:restoreFile', { filePath, workspaceId, relativePath }),
        restoreAll: (filePath) => electron_1.ipcRenderer.invoke('cueBackup:restoreAll', { filePath }),
        getDiffStatus: (filePath) => electron_1.ipcRenderer.invoke('cueBackup:getDiffStatus', { filePath }),
        delete: (filePath) => electron_1.ipcRenderer.invoke('cueBackup:delete', { filePath }),
    };
}
