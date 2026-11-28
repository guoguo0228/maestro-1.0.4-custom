"use strict";
/**
 * Tab lifecycle IPC handlers.
 *
 * Main has no positive tab-close signal of its own: even a web/CLI `close_tab`
 * is forwarded to the renderer for execution (`remote:closeTab`), so tab state
 * only ever lives in the renderer. This is the one channel that reports it back,
 * so main-process subsystems holding a tab-scoped promise can retire it.
 *
 * Today the only consumer is the dispatch-callback registry: a callback armed
 * against a tab that the user then closes would otherwise sit armed until its
 * timeout and wake the caller with a bogus `timeout` up to an hour later (W1).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerTabsHandlers = registerTabsHandlers;
const electron_1 = require("electron");
const dispatch_callbacks_1 = require("../../dispatch-callbacks");
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = '[IPC:Tabs]';
function registerTabsHandlers() {
    // Fire-and-forget: the renderer has already removed the tab, and nothing it
    // does next depends on the answer.
    electron_1.ipcMain.on('tabs:aiTabClosed', (_event, agentId, tabId) => {
        if (typeof agentId !== 'string' || typeof tabId !== 'string' || !agentId || !tabId) {
            logger_1.logger.warn(`Ignoring malformed tabs:aiTabClosed notification`, LOG_CONTEXT);
            return;
        }
        const cancelled = (0, dispatch_callbacks_1.getDispatchCallbackRegistry)()?.cancelForTab(agentId, tabId) ?? 0;
        if (cancelled > 0) {
            logger_1.logger.info(`Tab ${tabId} closed - cancelled ${cancelled} armed dispatch callback(s)`, LOG_CONTEXT);
        }
    });
    logger_1.logger.info('Tabs IPC handlers registered', LOG_CONTEXT);
}
