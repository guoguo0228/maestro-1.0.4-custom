"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerWindowCommandCallbacks = registerWindowCommandCallbacks;
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const remoteRequest_1 = require("./remoteRequest");
const windowCommands_1 = require("../../../shared/windowCommands");
/**
 * `maestro-cli window` is a ROUND TRIP to the PRIMARY window. Only the primary
 * subscribes, and it can move any agent because WindowContext's move methods
 * resolve each agent's true owner from the registry rather than assuming the
 * initiating window holds it.
 */
function registerWindowCommandCallbacks(server, deps) {
    const { getMainWindow } = deps;
    server.setWindowCommandCallback(async (request) => {
        const mainWindow = getMainWindow();
        if (!mainWindow || !(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('No main window is available for windowCommand', 'WebServer');
            return { success: false, error: 'Maestro window is not available' };
        }
        return (0, remoteRequest_1.requestFromRenderer)(mainWindow, 'remote:windowCommand', {
            // A move creates a window and serializes one registry transfer per
            // agent, so a large group needs more than the 3s default.
            timeoutMs: 15000,
            fallback: { success: false, error: 'Maestro did not answer the window request' },
            parse: windowCommands_1.normalizeWindowCommandResult,
            args: [request],
        });
    });
}
