"use strict";
/**
 * BMAD IPC Handlers
 *
 * Provides IPC handlers for managing BMAD commands:
 * - Get metadata (version, last refresh date)
 * - Get all commands with prompts
 * - Save user edits to prompts
 * - Reset prompts to bundled defaults
 * - Refresh prompts from GitHub
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerBmadHandlers = registerBmadHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const bmad_manager_1 = require("../../bmad-manager");
const LOG_CONTEXT = '[BMAD]';
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Register all BMAD IPC handlers.
 */
function registerBmadHandlers() {
    electron_1.ipcMain.handle('bmad:getMetadata', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getMetadata', false), async () => {
        const metadata = await (0, bmad_manager_1.getBmadMetadata)();
        return { metadata };
    }));
    electron_1.ipcMain.handle('bmad:getPrompts', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getPrompts', false), async () => {
        const commands = await (0, bmad_manager_1.getBmadPrompts)();
        return { commands };
    }));
    electron_1.ipcMain.handle('bmad:getCommand', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getCommand', false), async (slashCommand) => {
        const command = await (0, bmad_manager_1.getBmadCommandBySlash)(slashCommand);
        return { command };
    }));
    electron_1.ipcMain.handle('bmad:savePrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('savePrompt'), async (id, content) => {
        await (0, bmad_manager_1.saveBmadPrompt)(id, content);
        logger_1.logger.info(`Saved custom prompt for bmad.${id}`, LOG_CONTEXT);
        return {};
    }));
    electron_1.ipcMain.handle('bmad:resetPrompt', (0, ipcHandler_1.createIpcHandler)(handlerOpts('resetPrompt'), async (id) => {
        const prompt = await (0, bmad_manager_1.resetBmadPrompt)(id);
        logger_1.logger.info(`Reset bmad.${id} to bundled default`, LOG_CONTEXT);
        return { prompt };
    }));
    electron_1.ipcMain.handle('bmad:refresh', (0, ipcHandler_1.createIpcHandler)(handlerOpts('refresh'), async () => {
        const metadata = await (0, bmad_manager_1.refreshBmadPrompts)();
        logger_1.logger.info(`Refreshed BMAD prompts to ${metadata.sourceVersion}`, LOG_CONTEXT);
        return { metadata };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} BMAD IPC handlers registered`);
}
