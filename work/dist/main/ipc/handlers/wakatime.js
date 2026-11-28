"use strict";
/**
 * WakaTime IPC Handlers
 *
 * Provides IPC handlers for WakaTime CLI availability checks
 * and API key validation from the renderer process.
 *
 * Uses the WakaTimeManager instance to leverage auto-install
 * and version checking capabilities.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerWakatimeHandlers = registerWakatimeHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const execFile_1 = require("../../utils/execFile");
const LOG_CONTEXT = '[WakaTime]';
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Register all WakaTime-related IPC handlers.
 *
 * Handlers:
 * - wakatime:checkCli - Check if wakatime-cli is installed (auto-installs if needed) and return version
 * - wakatime:validateApiKey - Validate an API key against the WakaTime API
 */
function registerWakatimeHandlers(wakatimeManager) {
    // Check if wakatime-cli is available (auto-installs if needed)
    electron_1.ipcMain.handle('wakatime:checkCli', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('checkCli'), async () => {
        const installed = await wakatimeManager.ensureCliInstalled();
        if (!installed)
            return { available: false };
        const cliPath = wakatimeManager.getCliPath();
        if (!cliPath)
            return { available: false };
        const result = await (0, execFile_1.execFileNoThrow)(cliPath, ['--version']);
        if (result.exitCode === 0) {
            return { available: true, version: result.stdout.trim() };
        }
        return { available: false };
    }));
    // Validate a WakaTime API key by running a quick status check
    electron_1.ipcMain.handle('wakatime:validateApiKey', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('validateApiKey'), async (key) => {
        if (!key)
            return { valid: false };
        // Ensure CLI is available (auto-installs if needed)
        const installed = await wakatimeManager.ensureCliInstalled();
        if (!installed)
            return { valid: false };
        const cliPath = wakatimeManager.getCliPath();
        if (!cliPath)
            return { valid: false };
        // Use --today with the key to verify it works
        const result = await (0, execFile_1.execFileNoThrow)(cliPath, ['--key', key, '--today']);
        return { valid: result.exitCode === 0 };
    }));
}
