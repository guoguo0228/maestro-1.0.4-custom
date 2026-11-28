"use strict";
/**
 * IPC handlers for agent memory (Claude Code per project, Codex per account).
 *
 * Surface consumed by the renderer Memory Viewer. Every channel takes a
 * `MemoryTarget` first; `resolveMemoryLayout` turns it into the store the
 * agent actually reads.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerMemoryHandlers = registerMemoryHandlers;
const electron_1 = require("electron");
const memory_manager_1 = require("../../memory-manager");
const memory_location_1 = require("../../memory-location");
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = '[IPC:Memory]';
function registerMemoryHandlers() {
    electron_1.ipcMain.handle('memory:list', async (_event, target) => {
        try {
            const result = await (0, memory_manager_1.listMemoryEntries)((0, memory_location_1.resolveMemoryLayout)(target));
            return { success: true, ...result };
        }
        catch (error) {
            logger_1.logger.error(`Failed to list memory entries: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:read', async (_event, target, filename) => {
        try {
            const content = await (0, memory_manager_1.readMemoryEntry)((0, memory_location_1.resolveMemoryLayout)(target), filename);
            return { success: true, content };
        }
        catch (error) {
            logger_1.logger.error(`Failed to read memory ${filename}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:write', async (_event, target, filename, content) => {
        try {
            await (0, memory_manager_1.writeMemoryEntry)((0, memory_location_1.resolveMemoryLayout)(target), filename, content);
            return { success: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to write memory ${filename}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:create', async (_event, target, filename, content) => {
        try {
            await (0, memory_manager_1.createMemoryEntry)((0, memory_location_1.resolveMemoryLayout)(target), filename, content);
            return { success: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to create memory ${filename}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:delete', async (_event, target, filename) => {
        try {
            await (0, memory_manager_1.deleteMemoryEntry)((0, memory_location_1.resolveMemoryLayout)(target), filename);
            return { success: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to delete memory ${filename}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:search', async (_event, target, query) => {
        try {
            const matches = await (0, memory_manager_1.searchMemoryEntries)((0, memory_location_1.resolveMemoryLayout)(target), query);
            return { success: true, matches };
        }
        catch (error) {
            logger_1.logger.error(`Failed to search memory: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:orphans', async (_event, target) => {
        try {
            const report = await (0, memory_manager_1.findOrphanMemories)((0, memory_location_1.resolveMemoryLayout)(target));
            return { success: true, ...report };
        }
        catch (error) {
            logger_1.logger.error(`Failed to find orphan memories: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('memory:getPath', async (_event, target) => {
        try {
            return { success: true, path: (0, memory_location_1.resolveMemoryLayout)(target).directoryPath };
        }
        catch (error) {
            logger_1.logger.error(`Failed to resolve memory path: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    logger_1.logger.info('Memory IPC handlers registered', LOG_CONTEXT);
}
