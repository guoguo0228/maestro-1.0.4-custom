"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerTabCallbacks = registerTabCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const atomic_json_store_1 = require("../../utils/atomic-json-store");
const types_1 = require("../types");
const remoteRequest_1 = require("./remoteRequest");
const snoozeCommands_1 = require("../../../shared/snoozeCommands");
const reopenClosedTab_1 = require("../../../shared/reopenClosedTab");
/**
 * How long a single remote rename may hold its per-tab queue slot without the
 * renderer confirming it. Deliberately far past any plausible persistence: this
 * releases the slot when the renderer is never going to answer at all, it is not
 * a budget for how long a rename may legitimately take.
 */
const RENAME_CONFIRMATION_RELEASE_MS = 60000;
function registerTabCallbacks(server, deps) {
    const { getMainWindow, getWindowForSession } = deps;
    const resolveSessionWindow = (sessionId) => getWindowForSession?.(sessionId) ?? getMainWindow();
    // Renames for ONE tab run strictly one at a time. A rename is a round trip
    // through the renderer that persists the name to the provider's session
    // metadata and to every matching history entry before it answers, so two
    // overlapping renames race: the request that started FIRST can finish LAST
    // and leave the tab named after the older request in both the persisted
    // metadata and the UI. Serializing makes the LATEST rename authoritative,
    // and it also puts the results back on the wire in request order, so a
    // client applying them as they arrive cannot regress to an older name.
    // It lives here rather than in the renderer because this callback is the
    // single path every remote rename takes (CLI, web client, any future
    // caller). Different tabs still run concurrently: the key is per tab.
    const renameQueue = (0, atomic_json_store_1.createKeyedWriteQueue)();
    // Tab operation callbacks
    server.setSelectTabCallback(async (sessionId, tabId) => {
        logger_1.logger.info(`[Web→Desktop] Tab select callback invoked: session=${sessionId}, tab=${tabId}`, 'WebServer');
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for selectTab', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for selectTab', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:selectTab', sessionId, tabId);
        return true;
    });
    server.setNewTabCallback(async (sessionId, background) => {
        logger_1.logger.info(`[Web→Desktop] New tab callback invoked: session=${sessionId}, background=${background === true}`, 'WebServer');
        const targetWindow = resolveSessionWindow(sessionId);
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('No owning window is available for newTab', 'WebServer');
            return null;
        }
        // Use invoke for synchronous response with tab ID
        return new Promise((resolve) => {
            const responseChannel = `remote:newTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            targetWindow.webContents.send('remote:newTab', sessionId, responseChannel, background === true);
            // Timeout after 5 seconds - clean up the listener to prevent memory leak
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`newTab callback timed out for session ${sessionId}`, 'WebServer');
                resolve(null);
            }, 5000);
        });
    });
    server.setCloseTabCallback(async (sessionId, tabId) => {
        logger_1.logger.info(`[Web→Desktop] Close tab callback invoked: session=${sessionId}, tab=${tabId}`, 'WebServer');
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for closeTab', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for closeTab', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:closeTab', sessionId, tabId);
        return true;
    });
    server.setRenameTabCallback(async (sessionId, tabId, newName) => {
        logger_1.logger.info(`[Web→Desktop] Rename tab callback invoked: session=${sessionId}, tab=${tabId}, newName=${newName}`, 'WebServer');
        // The window is resolved INSIDE the queued unit, not before it: a rename
        // waiting behind another one can be handed a window that has since closed.
        return renameQueue.enqueue(`${sessionId}:${tabId}`, async () => {
            const targetWindow = resolveSessionWindow(sessionId);
            if (!targetWindow) {
                logger_1.logger.warn('No owning window is available for renameTab', 'WebServer');
                return { success: false, error: 'No owning window is available for renameTab' };
            }
            if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
                logger_1.logger.warn('webContents is not available for renameTab', 'WebServer');
                return { success: false, error: 'webContents is not available for renameTab' };
            }
            const { webContents } = targetWindow;
            return new Promise((resolve) => {
                const responseChannel = `remote:renameTab:response:${(0, crypto_1.randomUUID)()}`;
                let settled = false;
                // The renderer answers on EVERY path, including its own catch, so the
                // ordinary outcomes are its reply and the renderer going away.
                //
                // A five second deadline used to sit here and resolve a FAILURE on
                // expiry. Persisting the name walks every history file for the agent
                // session, which outruns any fixed budget on a large history, and the
                // renderer then finished the rename anyway: the caller was told the
                // rename failed while the desktop went on to persist it and repaint
                // the tab with the new name. So a failure is now only ever reported
                // when it is definitely true, which is when the renderer is gone: that
                // is also the only moment nothing can still mutate, so a reported
                // failure can never be contradicted afterwards.
                //
                // A wrong label on a remote client is not permanent either way: in
                // LIVE mode `useRemoteIntegration` rebroadcasts each agent's tab
                // inventory, `name` included, on a 500ms hash-diffed interval, so a
                // client reconciles to desktop truth shortly after. That backstop is
                // why a brief disagreement is survivable, and it is NOT a licence to
                // report an outcome we do not have: it does not run outside LIVE mode,
                // and it never reaches the caller blocked on this promise.
                function settle(result) {
                    if (settled)
                        return;
                    settled = true;
                    clearTimeout(releaseTimer);
                    electron_1.ipcMain.removeListener(responseChannel, onResponse);
                    // Touching a destroyed webContents throws, and its listeners die
                    // with it, so only detach while it is still alive.
                    if ((0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
                        webContents.removeListener('destroyed', onRendererGone);
                        webContents.removeListener('render-process-gone', onRendererGone);
                    }
                    resolve(result);
                }
                function onResponse(_event, result) {
                    settle((0, types_1.normalizeRenameTabResult)(result));
                }
                function onRendererGone() {
                    logger_1.logger.warn(`renameTab lost its renderer before confirmation for session ${sessionId}`, 'WebServer');
                    settle({
                        success: false,
                        error: 'The desktop renderer went away before the rename was confirmed',
                    });
                }
                electron_1.ipcMain.once(responseChannel, onResponse);
                webContents.once('destroyed', onRendererGone);
                webContents.once('render-process-gone', onRendererGone);
                webContents.send('remote:renameTab', sessionId, tabId, newName, responseChannel);
                // A rename delivered while the renderer is mid-reload has no listener
                // on the other end and no `destroyed` event to end the wait, so without
                // this every later rename for the tab would queue behind it forever.
                // The bound exists to RELEASE THE QUEUE SLOT and the listener, not to
                // answer the caller, so it sits far past any plausible persistence and
                // it reports only what it knows: the rename was not confirmed. It must
                // never claim the rename failed, because the renderer may still be
                // finishing one, and a claim of failure is exactly what the late
                // mutation would go on to contradict.
                const releaseTimer = setTimeout(() => {
                    logger_1.logger.warn(`renameTab was not confirmed within ${RENAME_CONFIRMATION_RELEASE_MS}ms for session ${sessionId}`, 'WebServer');
                    settle({
                        success: false,
                        error: 'The desktop did not confirm the rename; it may still be applying',
                        unconfirmed: true,
                    });
                }, RENAME_CONFIRMATION_RELEASE_MS);
            });
        });
    });
    server.setStarTabCallback(async (sessionId, tabId, starred) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for starTab', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for starTab', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:starTab', sessionId, tabId, starred);
        return true;
    });
    // Reopen is a round trip: the closed-tab history is renderer-only state, so
    // only the window holding the agent can say what came back.
    server.setReopenClosedTabCallback(async (sessionId, background) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow || !(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('No owning window is available for reopenClosedTab', 'WebServer');
            return { success: false, error: 'Maestro window is not available' };
        }
        return (0, remoteRequest_1.requestFromRenderer)(targetWindow, 'remote:reopenClosedTab', {
            fallback: { success: false, error: 'Maestro did not answer the reopen request' },
            parse: reopenClosedTab_1.normalizeReopenClosedTabResult,
            args: [sessionId, background],
        });
    });
    // Snooze verbs are a ROUND TRIP, not a fire-and-forget send: the CLI's caller
    // is waiting to be told what was parked, what came back, or what is on the
    // list. The window is resolved from the request's own agent so a snooze
    // driven at an agent living in a second window is applied by that window,
    // which is the one holding its tabs.
    server.setSnoozeCommandCallback(async (request) => {
        // `list` and `history` are app-wide reads with no agent of their own.
        const targetWindow = request.sessionId
            ? resolveSessionWindow(request.sessionId)
            : getMainWindow();
        if (!targetWindow || !(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('No window is available for snoozeCommand', 'WebServer');
            return { success: false, error: 'Maestro window is not available' };
        }
        return (0, remoteRequest_1.requestFromRenderer)(targetWindow, 'remote:snoozeCommand', {
            // A miss RESOLVES rather than rejecting: the caller is a CLI process
            // reporting to a human, and a thrown error there reads as a broken
            // command rather than as the renderer never answering.
            fallback: { success: false, error: 'Maestro did not answer the snooze request' },
            parse: snoozeCommands_1.normalizeSnoozeCommandResult,
            args: [request],
        });
    });
    server.setReorderTabCallback(async (sessionId, fromIndex, toIndex) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for reorderTab', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for reorderTab', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:reorderTab', sessionId, fromIndex, toIndex);
        return true;
    });
    server.setToggleBookmarkCallback(async (sessionId) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for toggleBookmark', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for toggleBookmark', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:toggleBookmark', sessionId);
        return true;
    });
    server.setOpenFileTabCallback(async (sessionId, filePath, options) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for openFileTab', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for openFileTab', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:openFileTab', sessionId, filePath, {
            background: options.background,
            switchToAgent: options.switchToAgent,
            mediaMode: options.mediaMode,
        });
        return true;
    });
    server.setOpenDocumentGraphCallback(async (params) => {
        const targetWindow = resolveSessionWindow(params.sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for openDocumentGraph', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for openDocumentGraph', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:openDocumentGraph', params);
        return true;
    });
    server.setRefreshFileTreeCallback(async (sessionId) => {
        const targetWindow = resolveSessionWindow(sessionId);
        if (!targetWindow) {
            logger_1.logger.warn('No owning window is available for refreshFileTree', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(targetWindow)) {
            logger_1.logger.warn('webContents is not available for refreshFileTree', 'WebServer');
            return false;
        }
        targetWindow.webContents.send('remote:refreshFileTree', sessionId);
        return true;
    });
    server.setOpenModalCallback(async (params) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for openModal', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for openModal', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:openModal', params);
        return true;
    });
}
