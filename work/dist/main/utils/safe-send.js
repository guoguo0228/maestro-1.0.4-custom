"use strict";
/**
 * Safe IPC message sending utility.
 * Handles cases where the renderer has been disposed.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSafeSend = createSafeSend;
exports.sendToInvoker = sendToInvoker;
exports.isWebContentsAvailable = isWebContentsAvailable;
const logger_1 = require("./logger");
const bridgeHandlers_1 = require("../web-server/handlers/bridgeHandlers");
/**
 * Creates a safeSend function with the provided window enumerator.
 * This allows dependency injection of the window references.
 *
 * @param getWindows - Function that returns every window the broadcast should reach
 * @returns A function that safely sends IPC messages to every renderer
 */
function createSafeSend(getWindows) {
    /**
     * Safely send an IPC message to every renderer.
     * Handles cases where a renderer has been disposed (e.g., GPU crash, window closing).
     * This prevents "Render frame was disposed before WebFrameMain could be accessed" errors.
     *
     * MULTI-WINDOW INVARIANT - do NOT "optimize" this into per-window targeting.
     * Every `process:*` event (data, exit, status, ...) and every other
     * main→renderer push is BROADCAST to all open windows; each renderer then
     * filters agent-scoped events to the agents it owns via
     * `WindowContext.sessionIds` (see `useOwnedSessionGate` in the renderer).
     * Resolving the single owning window here and sending only to it would
     * couple the main process to the renderer's ownership map, break the
     * web-desktop bridge (which has no window), and complicate moving an agent
     * between windows. Broadcasting to all + filtering in the renderer keeps the
     * architecture simple and uniform with the bridge below.
     *
     * Always fans out to web-desktop bridge clients first (no-op when the Encore
     * Feature is off or no clients are connected). The bridge broadcast runs
     * independently of the Electron renderers' liveness so web-desktop users
     * receive events even when every desktop window is closed, destroyed, or
     * mid-launch - without that, every main→renderer push would silently
     * skip the bridge whenever no window was immediately available.
     */
    return function safeSend(channel, ...args) {
        (0, bridgeHandlers_1.broadcastBridgeEvent)(channel, args);
        // Accept either a single window (or null/undefined) or a list of them,
        // normalizing to a list so the send loop is uniform.
        const target = getWindows();
        const windows = Array.isArray(target)
            ? target
            : [target];
        for (const win of windows) {
            try {
                if (isWebContentsAvailable(win)) {
                    win.webContents.send(channel, ...args);
                }
            }
            catch (error) {
                // Silently ignore - this renderer is not available
                // This fires on every clean app shutdown, GPU crash, or mid-window-close;
                // reporting it to Sentry would generate high-volume noise, not signal.
                // Keep iterating so a single dead window never blocks the others.
                logger_1.logger.debug(`Failed to send IPC message to renderer: ${channel}`, 'IPC', {
                    error: String(error),
                });
            }
        }
    };
}
/**
 * Push a progress message back to whoever invoked an `ipcMain.handle` channel.
 *
 * A desktop window gets it on its own WebContents, so two windows never see each
 * other's progress. A web-desktop browser client has no WebContents - the bridge
 * invokes the handler with a synthetic event - so the push goes out as a
 * `bridge.event` instead, the same route `safeSend` uses for every other push.
 *
 * Reading `event.sender.isDestroyed()` directly is what threw
 * `Cannot read properties of undefined (reading 'isDestroyed')` from inside a git
 * child's stdout handler for every pull or push started from a browser
 * (MAESTRO-14Y): an uncaught exception in the main process, and a live console
 * that never showed a line of output.
 */
function sendToInvoker(event, channel, ...args) {
    const sender = event.sender;
    if (!sender) {
        (0, bridgeHandlers_1.broadcastBridgeEvent)(channel, args);
        return;
    }
    if (sender.isDestroyed())
        return;
    sender.send(channel, ...args);
}
/**
 * Check if a BrowserWindow's webContents is available for IPC.
 * This is useful for inline checks when safeSend cannot be used.
 *
 * @param win - The BrowserWindow to check (can be null or undefined)
 * @returns true if the window and webContents are available for sending messages
 */
function isWebContentsAvailable(win) {
    return !!(win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed());
}
