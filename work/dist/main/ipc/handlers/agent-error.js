"use strict";
/**
 * Agent Error Handling IPC Handlers
 *
 * Handles agent error state management:
 * - Clearing error states after recovery
 * - Retrying operations after errors
 *
 * Note: The actual error state is managed in the renderer. These handlers
 * provide logging and potential future main process coordination.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAgentErrorHandlers = registerAgentErrorHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
// ==========================================================================
// Handler Registration
// ==========================================================================
/**
 * Register all agent error-related IPC handlers
 */
function registerAgentErrorHandlers() {
    // Clear an error state for a session (called after recovery action)
    electron_1.ipcMain.handle('agent:clearError', async (_event, sessionId) => {
        logger_1.logger.debug('Clearing agent error for session', 'AgentError', { sessionId });
        // Note: The actual error state is managed in the renderer.
        // This handler is used to log the clear action and potentially
        // perform any main process cleanup needed.
        return { success: true };
    });
    // Retry the last operation after an error (optionally with modified parameters)
    electron_1.ipcMain.handle('agent:retryAfterError', async (_event, sessionId, options) => {
        logger_1.logger.info('Retrying after agent error', 'AgentError', {
            sessionId,
            hasPrompt: !!options?.prompt,
            newSession: options?.newSession || false,
        });
        // Note: The actual retry logic is handled in the renderer, which will:
        // 1. Clear the error state
        // 2. Optionally start a new session
        // 3. Re-send the last command or the provided prompt
        // This handler exists for logging and potential future main process coordination.
        return { success: true };
    });
}
