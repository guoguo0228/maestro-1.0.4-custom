"use strict";
/**
 * IPC handlers for core prompts
 *
 * Provides full CRUD for the Maestro Prompts UI tab.
 * Changes are saved to customizations file AND applied immediately in memory.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPromptsHandlers = registerPromptsHandlers;
const electron_1 = require("electron");
const prompt_manager_1 = require("../../prompt-manager");
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = '[IPC:Prompts]';
function registerPromptsHandlers() {
    // Get a single prompt by ID
    electron_1.ipcMain.handle('prompts:get', async (_, id) => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            const content = (0, prompt_manager_1.getPrompt)(id);
            return { success: true, content };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get prompt ${id}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Get all prompts with metadata (for UI)
    electron_1.ipcMain.handle('prompts:getAll', async () => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            const prompts = (0, prompt_manager_1.getAllPrompts)();
            return { success: true, prompts };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get all prompts: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Get all prompt IDs (for reference)
    electron_1.ipcMain.handle('prompts:getAllIds', async () => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            const ids = (0, prompt_manager_1.getAllPromptIds)();
            return { success: true, ids };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get prompt IDs: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Save user's edit to a prompt (immediate effect)
    electron_1.ipcMain.handle('prompts:save', async (_, id, content) => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            await (0, prompt_manager_1.savePrompt)(id, content);
            return { success: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to save prompt ${id}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Reset a prompt to bundled default (immediate effect)
    electron_1.ipcMain.handle('prompts:reset', async (_, id) => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            const content = await (0, prompt_manager_1.resetPrompt)(id);
            return { success: true, content };
        }
        catch (error) {
            logger_1.logger.error(`Failed to reset prompt ${id}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Get the prompts directory path (for "Open Folder" button)
    electron_1.ipcMain.handle('prompts:getPath', async () => {
        try {
            return { success: true, path: (0, prompt_manager_1.getPromptsPath)() };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get prompts path: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // Get the current bundled (un-customized) content for a prompt - used by the
    // drift-detection "View current default" affordance.
    electron_1.ipcMain.handle('prompts:getBundledDefault', async (_, id) => {
        try {
            if (!(0, prompt_manager_1.arePromptsInitialized)()) {
                return { success: false, error: 'Prompts not yet initialized' };
            }
            const content = await (0, prompt_manager_1.getBundledDefault)(id);
            return { success: true, content };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get bundled default for ${id}: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    // List all .md files in prompts directory (includes user-added files)
    electron_1.ipcMain.handle('prompts:listFiles', async () => {
        try {
            const files = await (0, prompt_manager_1.listPromptFiles)();
            return { success: true, files };
        }
        catch (error) {
            logger_1.logger.error(`Failed to list prompt files: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    logger_1.logger.info('Prompts IPC handlers registered', LOG_CONTEXT);
}
