"use strict";
/**
 * IPC handlers for the Context Timeline capture log (finding S1).
 *
 * Main keeps the RAW per-turn usage captures (see
 * `src/main/process-listeners/context-timeline-log.ts`); the renderer fetches
 * them when it opens the Context Timeline for an agent whose buffer is empty
 * and replays them through its own guard code. That is what makes a
 * web-desktop client, a reloaded window, and a second desktop window show the
 * history that already happened instead of an empty panel.
 *
 * Deliberately reads nothing off the IPC `event`: the web-desktop bridge
 * dispatches invokes with a synthetic event that has no `sender`, so any handler
 * touching it would crash for browser clients.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerContextTimelineHandlers = registerContextTimelineHandlers;
const electron_1 = require("electron");
const context_timeline_log_1 = require("../../process-listeners/context-timeline-log");
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = '[IPC:ContextTimeline]';
function registerContextTimelineHandlers() {
    electron_1.ipcMain.handle('contextTimeline:getCaptures', async (_event, sessionId) => {
        try {
            if (!sessionId)
                return { success: true, captures: [], trimmed: false };
            const { captures, trimmed } = (0, context_timeline_log_1.getUsageCaptures)(sessionId);
            return { success: true, captures, trimmed };
        }
        catch (error) {
            logger_1.logger.error(`Failed to read context timeline captures: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    electron_1.ipcMain.handle('contextTimeline:clearCaptures', async (_event, sessionId) => {
        try {
            if (sessionId)
                (0, context_timeline_log_1.removeSessionCaptures)(sessionId);
            return { success: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to clear context timeline captures: ${error}`, LOG_CONTEXT);
            return { success: false, error: String(error) };
        }
    });
    logger_1.logger.info('Context Timeline IPC handlers registered', LOG_CONTEXT);
}
