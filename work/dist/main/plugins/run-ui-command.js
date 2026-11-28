"use strict";
/**
 * runUiCommand - the host side of the `ui.runCommand` brokered capability.
 *
 * A plugin can only ever reach a command that the renderer registered into its
 * shared command registry (the SAME registry the command palette is built
 * from); it cannot fabricate a channel or invoke a privileged internal IPC/WS
 * verb. The flow is a main->renderer request/response round-trip modeled on the
 * web-server-factory callbacks: mint a unique responseChannel, send the command
 * id to the renderer, and resolve the boolean ack (true = a registered command
 * ran; false = unknown command, renderer gone, or timeout).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRunUiCommand = createRunUiCommand;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const safe_send_1 = require("../utils/safe-send");
const logger_1 = require("../utils/logger");
/** How long to wait for the renderer to ack a ui.runCommand round-trip. */
const RUN_UI_COMMAND_TIMEOUT_MS = 5000;
/**
 * Build the `runUiCommand` host dep. `getMainWindow` is read fresh per call so
 * a recreated window is always honored.
 */
function createRunUiCommand(getMainWindow, timeoutMs = RUN_UI_COMMAND_TIMEOUT_MS) {
    return (commandId, args) => new Promise((resolve) => {
        const mainWindow = getMainWindow();
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('mainWindow unavailable for ui.runCommand', '[Plugins]');
            resolve(false);
            return;
        }
        const responseChannel = `plugins:run-ui-command:response:${(0, crypto_1.randomUUID)()}`;
        let resolved = false;
        const handleResponse = (_event, ok) => {
            if (resolved)
                return;
            resolved = true;
            clearTimeout(timeoutId);
            resolve(ok === true);
        };
        electron_1.ipcMain.once(responseChannel, handleResponse);
        mainWindow.webContents.send('plugins:run-ui-command', commandId, args, responseChannel);
        const timeoutId = setTimeout(() => {
            if (resolved)
                return;
            resolved = true;
            electron_1.ipcMain.removeListener(responseChannel, handleResponse);
            logger_1.logger.warn(`ui.runCommand "${commandId}" timed out`, '[Plugins]');
            resolve(false);
        }, timeoutMs);
    });
}
