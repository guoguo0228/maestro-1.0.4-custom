"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestFromRenderer = requestFromRenderer;
exports.createRemoteRequest = createRemoteRequest;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
/**
 * Shared by the AutoRun control-flow and Playbooks callbacks - both bridge a
 * request to the renderer and wait for a single response on a per-call
 * channel. Extracted verbatim out of web-server-factory.ts (Phase 6
 * refactoring), where it lived inline and was used by both domains.
 */
/**
 * One request/reply round-trip with a renderer over IPC: mint a fresh response
 * channel, send it on `requestChannel`, and resolve with the renderer's reply
 * (mapped by `parse`) or `fallback` if it doesn't answer within `timeoutMs`.
 * Extracts the hand-rolled once-listener + timeout dance used by several
 * `remote:*` reads. Caller must have already confirmed the window's webContents.
 */
function requestFromRenderer(win, requestChannel, options) {
    const { fallback, parse = (raw) => raw, timeoutMs = 3000, args = [] } = options;
    return new Promise((resolve) => {
        const responseChannel = `${requestChannel}:response:${(0, crypto_1.randomUUID)()}`;
        let settled = false;
        const finish = (value) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timeoutId);
            electron_1.ipcMain.removeListener(responseChannel, onReply);
            resolve(value);
        };
        const onReply = (_event, raw) => finish(parse(raw));
        // Arm the timeout BEFORE listening/sending: a renderer that replies
        // synchronously to `webContents.send` would otherwise run `finish()`
        // while `timeoutId` is still in its temporal dead zone, and the
        // `clearTimeout(timeoutId)` inside it would throw a ReferenceError.
        const timeoutId = setTimeout(() => finish(fallback), timeoutMs);
        electron_1.ipcMain.once(responseChannel, onReply);
        win.webContents.send(requestChannel, ...args, responseChannel);
    });
}
function createRemoteRequest(getMainWindow) {
    return function remoteRequest(operation, channel, fallback, send, timeoutMs = 10000) {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn(`mainWindow is null for ${operation}`, 'WebServer');
            return Promise.resolve(fallback);
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:${channel}:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result === undefined ? fallback : result);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn(`webContents is not available for ${operation}`, 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(fallback);
                return;
            }
            send(mainWindow, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`${operation} callback timed out`, 'WebServer');
                resolve(fallback);
            }, timeoutMs);
        });
    };
}
