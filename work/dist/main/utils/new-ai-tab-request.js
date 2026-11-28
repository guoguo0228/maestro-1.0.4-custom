"use strict";
/**
 * Ask the desktop renderer to open a new AI tab on one agent and send a prompt
 * into it, and wait for its answer.
 *
 * The one main-process implementation of "new tab with prompt": the CLI's
 * `dispatch --new-tab` / `tab new --prompt` (through the web server's
 * `newAITabWithPrompt` callback) and a fired Prompt Link both come through
 * here, so they create the tab, run the turn, and report a refusal the same
 * way. The renderer side is `onRemoteNewAITabWithPrompt` in
 * `useRemoteIntegration`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NEW_AI_TAB_NO_WINDOW_ERROR = exports.NEW_AI_TAB_TIMEOUT_ERROR = exports.NEW_AI_TAB_REQUEST_TIMEOUT_MS = void 0;
exports.requestNewAITabWithPrompt = requestNewAITabWithPrompt;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("./logger");
const safe_send_1 = require("./safe-send");
/** How long the renderer has to answer before the request is reported as timed out. */
exports.NEW_AI_TAB_REQUEST_TIMEOUT_MS = 5000;
/**
 * The reason text for a renderer that never answered. A caller that must not
 * deliver twice (a Prompt Link) checks for it: the prompt MAY have run, so the
 * request is uncertain rather than refused.
 */
exports.NEW_AI_TAB_TIMEOUT_ERROR = 'Maestro desktop did not answer in time';
/** The reason text when there is no window to ask. Nothing was delivered. */
exports.NEW_AI_TAB_NO_WINDOW_ERROR = 'Maestro desktop window is not available';
function requestNewAITabWithPrompt(getMainWindow, sessionId, prompt, background) {
    const mainWindow = getMainWindow();
    if (!mainWindow) {
        logger_1.logger.warn('mainWindow is null for newAITabWithPrompt', 'WebServer');
        return Promise.resolve({ success: false, error: exports.NEW_AI_TAB_NO_WINDOW_ERROR });
    }
    return new Promise((resolve) => {
        const responseChannel = `remote:newAITabWithPrompt:response:${(0, crypto_1.randomUUID)()}`;
        let resolved = false;
        const handleResponse = (_event, result) => {
            if (resolved)
                return;
            resolved = true;
            clearTimeout(timeoutId);
            // Renderer was updated to ack with
            // `{ success, tabId?, queued?, error? }`. Older renderers that
            // still send a bare boolean stay supported via the
            // `result === true` fallback.
            if (typeof result === 'object' && result !== null) {
                const r = result;
                resolve({
                    success: r.success === true,
                    tabId: typeof r.tabId === 'string' ? r.tabId : undefined,
                    ...(r.queued === true ? { queued: true } : {}),
                    ...(typeof r.error === 'string' && r.error ? { error: r.error } : {}),
                });
            }
            else {
                resolve({ success: result === true });
            }
        };
        electron_1.ipcMain.once(responseChannel, handleResponse);
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for newAITabWithPrompt', 'WebServer');
            electron_1.ipcMain.removeListener(responseChannel, handleResponse);
            resolve({ success: false, error: exports.NEW_AI_TAB_NO_WINDOW_ERROR });
            return;
        }
        mainWindow.webContents.send('remote:newAITabWithPrompt', sessionId, prompt, responseChannel, background);
        const timeoutId = setTimeout(() => {
            if (resolved)
                return;
            resolved = true;
            electron_1.ipcMain.removeListener(responseChannel, handleResponse);
            logger_1.logger.warn(`newAITabWithPrompt callback timed out for session ${sessionId}`, 'WebServer');
            resolve({ success: false, error: exports.NEW_AI_TAB_TIMEOUT_ERROR });
        }, exports.NEW_AI_TAB_REQUEST_TIMEOUT_MS);
    });
}
