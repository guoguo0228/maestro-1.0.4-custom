"use strict";
/**
 * Cue → renderer notify bridge.
 *
 * The CLI's `notify_toast` WebSocket message and the renderer already share an
 * end-to-end toast pipeline: main process emits `remote:notifyToast`, the
 * preload exposes `onRemoteNotifyToast`, and `useRemoteIntegration` dispatches
 * `notifyToast(...)` on the renderer side. Cue's `action: notify` runs entirely
 * inside the main process, so this thin helper lets the executor reuse that
 * existing channel without going through the WebSocket loopback.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitCueNotifyToast = emitCueNotifyToast;
const safe_send_1 = require("../utils/safe-send");
const logger_1 = require("../utils/logger");
/**
 * Send a Cue-originated toast notification to the renderer.
 *
 * Routes through `safeSend`, so the toast always fans out to web-desktop bridge
 * clients (when the Encore Feature is on and clients are connected) in addition
 * to the Electron renderer whenever the desktop window is alive. Web/mobile
 * users therefore see Cue notify toasts even when the desktop window is closed,
 * destroyed, or mid-launch.
 *
 * Returns `true` when the desktop renderer was reachable, `false` when it wasn't
 * (window destroyed, webContents gone, headless boot) or when the send threw.
 * The bridge fan-out is fire-and-forget with no delivery signal, so a `false`
 * return does not mean web clients missed the toast. Failure is logged but not
 * thrown; toasts are advisory, not load-bearing.
 */
function emitCueNotifyToast(mainWindow, params) {
    const clickAction = params.clickAction ?? {
        kind: 'jump-session',
        sessionId: params.agentId,
    };
    const safeSend = (0, safe_send_1.createSafeSend)(() => mainWindow);
    const desktopReachable = (0, safe_send_1.isWebContentsAvailable)(mainWindow);
    // safeSend swallows the renderer dispose / shutdown race internally, but wrap
    // it anyway so any unexpected throw still honors the documented "logged but
    // not thrown" contract and keeps `executeCueNotify()`'s never-throws behavior
    // intact.
    try {
        safeSend('remote:notifyToast', {
            title: params.title,
            message: params.message,
            color: params.color ?? 'theme',
            dismissible: params.sticky === true,
            sessionId: params.agentId,
            clickAction,
        });
    }
    catch (err) {
        logger_1.logger.warn('Failed to send Cue notify toast to renderer', 'Cue', err);
        return false;
    }
    return desktopReachable;
}
