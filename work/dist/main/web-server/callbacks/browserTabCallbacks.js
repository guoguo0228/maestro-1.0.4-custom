"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pickBrowserElement = pickBrowserElement;
exports.registerBrowserTabCallbacks = registerBrowserTabCallbacks;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const coworking_registry_1 = require("../../coworking/coworking-registry");
const coworking_tools_1 = require("../../coworking/coworking-tools");
const new_ai_tab_request_1 = require("../../utils/new-ai-tab-request");
/** A Coworking public id (`browser:3`), as opposed to a renderer tab id. */
const COWORKING_BROWSER_ID = /^browser:\d+$/;
/**
 * Design Mode by selector (`maestro-cli browser-pick`). Resolves the tab the
 * caller named, then runs the host-only `pick` op through the Coworking
 * browser resolver, so the CLI reaches the same renderer code (handle
 * resolution, mounting a kept-alive tab, the composer delivery) as a click.
 *
 * `tab` is either the tab id `open-browser` returned, which the renderer checks
 * against `sessionId`, or a Coworking id, which only resolves while Coworking
 * is on and the tab is visible to agents (the same rule the agent tools obey).
 */
async function pickBrowserElement(request, deps = {}) {
    const registry = deps.registry ?? coworking_registry_1.coworkingRegistry;
    const run = deps.run ?? coworking_tools_1.runHostBrowserOp;
    const selector = request.selector.trim();
    if (!selector)
        return { success: false, error: 'Missing selector', screenshot: false };
    let tabId = request.tab.trim();
    if (COWORKING_BROWSER_ID.test(tabId)) {
        const uuid = registry.resolveBrowserTabUuidForSession(request.sessionId, tabId);
        if (!uuid) {
            return {
                success: false,
                error: `No browser tab ${tabId} in this agent. Coworking ids need Coworking on and the tab visible to agents; pass the tab id from open-browser instead.`,
                screenshot: false,
            };
        }
        tabId = uuid;
    }
    const op = {
        kind: 'pick',
        selector,
        ...(request.note ? { note: request.note } : {}),
        background: request.background === true,
    };
    // The resolver rejects with the renderer's message when the op fails
    // (tab not live, no element matches the selector, no AI tab to take it).
    let result;
    try {
        result = await run(request.sessionId, tabId, op);
    }
    catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
            tabId,
            screenshot: false,
        };
    }
    const browserId = registry.getBrowserIdForTab(request.sessionId, tabId) ?? undefined;
    return {
        success: result.ok,
        ...(result.ok ? {} : { error: result.content || 'Browser pick failed' }),
        tabId,
        ...(browserId ? { browserId } : {}),
        ...(result.ok && result.content ? { text: result.content } : {}),
        screenshot: !!result.dataUrl,
        ...(result.aiTabId ? { aiTabId: result.aiTabId } : {}),
    };
}
function registerBrowserTabCallbacks(server, deps) {
    const { getMainWindow } = deps;
    server.setOpenBrowserTabCallback(async (sessionId, url, options) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for openBrowserTab', 'WebServer');
            return { success: false };
        }
        // Request-response: wait for the renderer to confirm the tab was
        // actually created before telling the CLI the call succeeded.
        return new Promise((resolve) => {
            const responseChannel = `remote:openBrowserTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                // Renderer acks with `{ success, tabId? }`; older renderers that
                // still send a bare boolean stay supported.
                if (typeof result === 'object' && result !== null) {
                    const r = result;
                    resolve({
                        success: r.success === true,
                        tabId: typeof r.tabId === 'string' ? r.tabId : undefined,
                    });
                    return;
                }
                resolve({ success: result === true });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for openBrowserTab', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false });
                return;
            }
            mainWindow.webContents.send('remote:openBrowserTab', sessionId, url, responseChannel, {
                background: options?.background === true,
            });
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`openBrowserTab callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false });
            }, 5000);
        });
    });
    server.setCloseBrowserTabCallback(async (tabId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for closeBrowserTab', 'WebServer');
            return false;
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:closeBrowserTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(result === true);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for closeBrowserTab', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve(false);
                return;
            }
            mainWindow.webContents.send('remote:closeBrowserTab', tabId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`closeBrowserTab callback timed out for tab ${tabId}`, 'WebServer');
                resolve(false);
            }, 5000);
        });
    });
    server.setPickBrowserElementCallback((request) => pickBrowserElement(request));
    server.setOpenTerminalTabCallback(async (sessionId, config, options) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for openTerminalTab', 'WebServer');
            return { success: false };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:openTerminalTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                // Renderer acks with `{ success, tabId? }`; older renderers that
                // still send a bare boolean stay supported.
                if (typeof result === 'object' && result !== null) {
                    const r = result;
                    resolve({
                        success: r.success === true,
                        tabId: typeof r.tabId === 'string' ? r.tabId : undefined,
                    });
                    return;
                }
                resolve({ success: result === true });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for openTerminalTab', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false });
                return;
            }
            mainWindow.webContents.send('remote:openTerminalTab', sessionId, config, responseChannel, {
                background: options?.background === true,
            });
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`openTerminalTab callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false });
            }, 5000);
        });
    });
    server.setWriteTerminalTabCallback(async (sessionId, payload) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for writeTerminalTab', 'WebServer');
            return { success: false, error: 'Desktop window not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:writeTerminalTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                if (typeof result === 'object' && result !== null) {
                    const r = result;
                    resolve({
                        success: r.success === true,
                        error: typeof r.error === 'string' ? r.error : undefined,
                        tabId: typeof r.tabId === 'string' ? r.tabId : undefined,
                        tabName: typeof r.tabName === 'string' ? r.tabName : undefined,
                    });
                    return;
                }
                resolve({ success: result === true });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for writeTerminalTab', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop window not available' });
                return;
            }
            mainWindow.webContents.send('remote:writeTerminalTab', sessionId, payload, responseChannel);
            // Longer than the other remote channels: the renderer may spend up
            // to 4s waiting for a lazily-spawned PTY before it can write.
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`writeTerminalTab callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timed out waiting for the desktop app' });
            }, 8000);
        });
    });
    server.setReadTerminalTabCallback(async (sessionId, payload) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for readTerminalTab', 'WebServer');
            return { success: false, error: 'Desktop window not available' };
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:readTerminalTab:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                if (typeof result === 'object' && result !== null) {
                    const r = result;
                    resolve({
                        success: r.success === true,
                        error: typeof r.error === 'string' ? r.error : undefined,
                        tabId: typeof r.tabId === 'string' ? r.tabId : undefined,
                        tabName: typeof r.tabName === 'string' ? r.tabName : undefined,
                        cwd: typeof r.cwd === 'string' ? r.cwd : undefined,
                        state: typeof r.state === 'string' ? r.state : undefined,
                        content: typeof r.content === 'string' ? r.content : undefined,
                        totalLines: typeof r.totalLines === 'number' ? r.totalLines : undefined,
                    });
                    return;
                }
                resolve({ success: false, error: 'Malformed response from the desktop app' });
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for readTerminalTab', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve({ success: false, error: 'Desktop window not available' });
                return;
            }
            mainWindow.webContents.send('remote:readTerminalTab', sessionId, payload, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn(`readTerminalTab callback timed out for session ${sessionId}`, 'WebServer');
                resolve({ success: false, error: 'Timed out waiting for the desktop app' });
            }, 5000);
        });
    });
    server.setListTerminalTabsCallback(async (sessionId) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('mainWindow is null for listTerminalTabs', 'WebServer');
            return [];
        }
        return new Promise((resolve) => {
            const responseChannel = `remote:listTerminalTabs:response:${(0, crypto_1.randomUUID)()}`;
            let resolved = false;
            const handleResponse = (_event, result) => {
                if (resolved)
                    return;
                resolved = true;
                clearTimeout(timeoutId);
                resolve(Array.isArray(result) ? result : []);
            };
            electron_1.ipcMain.once(responseChannel, handleResponse);
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for listTerminalTabs', 'WebServer');
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                resolve([]);
                return;
            }
            mainWindow.webContents.send('remote:listTerminalTabs', sessionId, responseChannel);
            const timeoutId = setTimeout(() => {
                if (resolved)
                    return;
                resolved = true;
                electron_1.ipcMain.removeListener(responseChannel, handleResponse);
                logger_1.logger.warn('listTerminalTabs callback timed out', 'WebServer');
                resolve([]);
            }, 5000);
        });
    });
    // One implementation, shared with a fired Prompt Link: see
    // utils/new-ai-tab-request.ts.
    server.setNewAITabWithPromptCallback(async (sessionId, prompt, background) => (0, new_ai_tab_request_1.requestNewAITabWithPrompt)(getMainWindow, sessionId, prompt, background));
}
