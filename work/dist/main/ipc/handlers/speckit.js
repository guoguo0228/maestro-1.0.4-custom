"use strict";
/**
 * Spec Kit IPC Handlers
 *
 * Provides IPC handlers for managing spec-kit commands:
 * - Get metadata (version, last refresh date)
 * - Get all commands with prompts
 * - Save user edits to prompts
 * - Reset prompts to bundled defaults
 * - Refresh prompts from GitHub
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSpeckitHandlers = registerSpeckitHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const speckit_manager_1 = require("../../speckit-manager");
const LOG_CONTEXT = '[SpecKit]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Register all Spec Kit IPC handlers.
 */
function registerSpeckitHandlers() {
    // Get metadata (version info, last refresh date)
    electron_1.ipcMain.handle('speckit:getMetadata', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getMetadata', false), async () => {
        const metadata = await (0, speckit_manager_1.getSpeckitMetadata)();
        return { metadata };
    }));
    // Get all spec-kit prompts
    electron_1.ipcMain.handle('speckit:getPrompts', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getPrompts', false), async () => {
        const commands = await (0, speckit_manager_1.getSpeckitPrompts)();
        return { commands };
    }));
    // Get a single command by slash command string
    electron_1.ipcMain.handle('speckit:getCommand', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getCommand', false), async (slashCommand) => {
        const command = await (0, speckit_manager_1.getSpeckitCommandBySlash)(slashCommand);
        return { command };
    }));
    // Save user's edit to a prompt
    electron_1.ipcMain.handle('speckit:savePrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('savePrompt'), async (id, content) => {
        await (0, speckit_manager_1.saveSpeckitPrompt)(id, content);
        logger_1.logger.info(`Saved custom prompt for speckit.${id}`, LOG_CONTEXT);
        return {};
    }));
    // Reset a prompt to bundled default
    electron_1.ipcMain.handle('speckit:resetPrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('resetPrompt'), async (id) => {
        const prompt = await (0, speckit_manager_1.resetSpeckitPrompt)(id);
        logger_1.logger.info(`Reset speckit.${id} to bundled default`, LOG_CONTEXT);
        return { prompt };
    }));
    // Refresh prompts from GitHub
    electron_1.ipcMain.handle('speckit:refresh', (0, ipcHandler_1.createIpcHandler)(handlerOpts('refresh'), async () => {
        const metadata = await (0, speckit_manager_1.refreshSpeckitPrompts)();
        logger_1.logger.info(`Refreshed spec-kit prompts to ${metadata.sourceVersion}`, LOG_CONTEXT);
        return { metadata };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} Spec Kit IPC handlers registered`);
}
