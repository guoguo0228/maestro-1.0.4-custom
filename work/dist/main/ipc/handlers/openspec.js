"use strict";
/**
 * OpenSpec IPC Handlers
 *
 * Provides IPC handlers for managing OpenSpec commands:
 * - Get metadata (version, last refresh date)
 * - Get all commands with prompts
 * - Save user edits to prompts
 * - Reset prompts to bundled defaults
 * - Refresh prompts from GitHub
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerOpenSpecHandlers = registerOpenSpecHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const openspec_manager_1 = require("../../openspec-manager");
const LOG_CONTEXT = '[OpenSpec]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Register all OpenSpec IPC handlers.
 */
function registerOpenSpecHandlers() {
    // Get metadata (version info, last refresh date)
    electron_1.ipcMain.handle('openspec:getMetadata', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getMetadata', false), async () => {
        const metadata = await (0, openspec_manager_1.getOpenSpecMetadata)();
        return { metadata };
    }));
    // Get all openspec prompts
    electron_1.ipcMain.handle('openspec:getPrompts', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getPrompts', false), async () => {
        const commands = await (0, openspec_manager_1.getOpenSpecPrompts)();
        return { commands };
    }));
    // Get a single command by slash command string
    electron_1.ipcMain.handle('openspec:getCommand', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getCommand', false), async (slashCommand) => {
        const command = await (0, openspec_manager_1.getOpenSpecCommandBySlash)(slashCommand);
        return { command };
    }));
    // Save user's edit to a prompt
    electron_1.ipcMain.handle('openspec:savePrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('savePrompt'), async (id, content) => {
        await (0, openspec_manager_1.saveOpenSpecPrompt)(id, content);
        logger_1.logger.info(`Saved custom prompt for openspec.${id}`, LOG_CONTEXT);
        return {};
    }));
    // Reset a prompt to bundled default
    electron_1.ipcMain.handle('openspec:resetPrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('resetPrompt'), async (id) => {
        const prompt = await (0, openspec_manager_1.resetOpenSpecPrompt)(id);
        logger_1.logger.info(`Reset openspec.${id} to bundled default`, LOG_CONTEXT);
        return { prompt };
    }));
    // Refresh prompts from GitHub
    electron_1.ipcMain.handle('openspec:refresh', (0, ipcHandler_1.createIpcHandler)(handlerOpts('refresh'), async () => {
        const metadata = await (0, openspec_manager_1.refreshOpenSpecPrompts)();
        logger_1.logger.info(`Refreshed OpenSpec prompts to commit ${metadata.commitSha}`, LOG_CONTEXT);
        return { metadata };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} OpenSpec IPC handlers registered`);
}
