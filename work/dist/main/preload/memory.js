"use strict";
/**
 * Preload API for agent memory (Claude Code per project, Codex per account).
 *
 * Exposes the window.maestro.memory namespace. Backed by IPC handlers
 * registered in src/main/ipc/handlers/memory.ts.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMemoryApi = createMemoryApi;
const electron_1 = require("electron");
function createMemoryApi() {
    return {
        list: (target) => electron_1.ipcRenderer.invoke('memory:list', target),
        read: (target, filename) => electron_1.ipcRenderer.invoke('memory:read', target, filename),
        write: (target, filename, content) => electron_1.ipcRenderer.invoke('memory:write', target, filename, content),
        create: (target, filename, content) => electron_1.ipcRenderer.invoke('memory:create', target, filename, content),
        delete: (target, filename) => electron_1.ipcRenderer.invoke('memory:delete', target, filename),
        search: (target, query) => electron_1.ipcRenderer.invoke('memory:search', target, query),
        orphans: (target) => electron_1.ipcRenderer.invoke('memory:orphans', target),
        getPath: (target) => electron_1.ipcRenderer.invoke('memory:getPath', target),
    };
}
