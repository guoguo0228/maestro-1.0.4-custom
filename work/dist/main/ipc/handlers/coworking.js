"use strict";
/**
 * Coworking IPC handlers.
 *
 * Bridges the renderer (Settings UI + tab event source) to the main-process
 * coworking subsystem (registry, tools, bridge, installers).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCoworkingHandlers = registerCoworkingHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const coworking_registry_1 = require("../../coworking/coworking-registry");
const coworking_tools_1 = require("../../coworking/coworking-tools");
const coworking_installer_1 = require("../../coworking/coworking-installer");
const coworking_audit_1 = require("../../coworking/coworking-audit");
const coworkingBrowser_1 = require("../../../shared/coworkingBrowser");
const LOG_CTX = '[Coworking][IPC]';
const handlerOpts = (operation) => ({
    context: LOG_CTX,
    operation,
});
function registerCoworkingHandlers(deps) {
    // Wire the browser-tool audit sink (system log line + JSONL under userData).
    (0, coworking_audit_1.setBrowserAuditSink)((0, coworking_audit_1.createDefaultBrowserAuditSink)());
    // ---- Settings panel ----
    electron_1.ipcMain.handle('coworking:getInstallStatus', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getInstallStatus'), async () => (0, coworking_installer_1.getInstallStatus)()));
    electron_1.ipcMain.handle('coworking:install', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('install'), async (agentId) => {
        await (0, coworking_installer_1.installFor)(agentId);
    }));
    electron_1.ipcMain.handle('coworking:uninstall', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('uninstall'), async (agentId) => {
        await (0, coworking_installer_1.uninstallFor)(agentId);
    }));
    electron_1.ipcMain.handle('coworking:installAll', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('installAll'), async () => (0, coworking_installer_1.installForAll)()));
    // ---- Registry sync (renderer → main) ----
    //
    // There is no `setActiveSession` here. The registry holds *every* session's
    // terminals concurrently and the bridge-bound sessionId scopes tool calls.
    // See coworking-bridge.ts for how that binding is established at handshake.
    electron_1.ipcMain.handle('coworking:syncSessionTerminals', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('syncSessionTerminals'), async (sessionId, records) => {
        coworking_registry_1.coworkingRegistry.syncSessionTerminals(sessionId, records);
    }));
    electron_1.ipcMain.handle('coworking:removeSession', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('removeSession'), async (sessionId) => {
        coworking_registry_1.coworkingRegistry.removeSession(sessionId);
    }));
    electron_1.ipcMain.handle('coworking:syncSessionBrowsers', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('syncSessionBrowsers'), async (sessionId, inputs, interactionEnabled, agentType, confirmPolicy) => {
        coworking_registry_1.coworkingRegistry.syncSessionBrowsers(sessionId, inputs, interactionEnabled, agentType, confirmPolicy);
    }));
    // The renderer names a browser tab by its Coworking id in a Design Mode pick,
    // so the agent can address the same tab with read_browser / browser_screenshot.
    electron_1.ipcMain.handle('coworking:getBrowserId', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getBrowserId'), async (sessionId, tabUuid) => coworking_registry_1.coworkingRegistry.getBrowserIdForTab(sessionId, tabUuid)));
    // ---- Buffer-request resolver (main → renderer → main) ----
    //
    // The MCP server bridge calls into `readTerminal(sessionId, ...)`, which calls this
    // resolver with the bridge-bound sessionId + the renderer-side tabUuid. We
    // webContents.send a request with a unique responseChannel + that sessionId (so the
    // renderer picks the correct TerminalView from its per-session ref map); the renderer
    // answers via ipcRenderer.send(responseChannel, content).
    let nextRequestId = 1;
    const BUFFER_REQUEST_TIMEOUT_MS = 5000;
    // Browser ops can involve a page-text extraction or a webview activation, so
    // give them more headroom than terminal reads. Kept under the MCP server's
    // 10s per-RPC timeout so the main side fails first with a clean message
    // instead of leaking a listener past the agent-facing timeout.
    const BROWSER_OP_TIMEOUT_MS = 8000;
    // Interaction ops can block on a human approval dialog; they use the shared
    // BROWSER_INTERACT_TIMEOUT_MS (from shared/coworkingBrowser) so the renderer
    // approval auto-decline stays in lockstep with this cap.
    (0, coworking_tools_1.setTerminalBufferResolver)(async (sessionId, tabUuid) => {
        const win = deps.getMainWindow();
        if (!win || win.isDestroyed()) {
            throw new Error('Coworking: main window is not available to read terminal buffer');
        }
        const responseChannel = `coworking:bufferResponse:${nextRequestId++}`;
        const expectedSenderId = win.webContents.id;
        const { promise, resolve, reject } = Promise.withResolvers();
        const handler = (_event, content, ok) => {
            // Drop responses originating from any renderer other than our main window
            // - defense-in-depth against a malicious or misconfigured renderer.
            if (_event.sender.id !== expectedSenderId)
                return;
            clearTimeout(timer);
            electron_1.ipcMain.removeListener(responseChannel, handler);
            // The renderer signals a non-live terminal (its TerminalView ref isn't
            // mounted) via ok:false, mirroring the browser channel's ok:false path,
            // so readTerminal rejects with a clear error instead of resolving a
            // false, successful empty read.
            if (ok === false) {
                reject(new Error('Coworking: terminal is not live in the renderer (its view is not mounted)'));
                return;
            }
            resolve(typeof content === 'string' ? content : '');
        };
        const timer = setTimeout(() => {
            electron_1.ipcMain.removeListener(responseChannel, handler);
            reject(new Error('Coworking: timed out waiting for terminal buffer from renderer'));
        }, BUFFER_REQUEST_TIMEOUT_MS);
        electron_1.ipcMain.on(responseChannel, handler);
        try {
            win.webContents.send('coworking:requestBuffer', tabUuid, sessionId, responseChannel);
        }
        catch (err) {
            // If `send` throws (e.g. window destroyed between the guard and now),
            // surface it immediately instead of waiting out the 5s timeout while
            // the listener leaks.
            clearTimeout(timer);
            electron_1.ipcMain.removeListener(responseChannel, handler);
            reject(err instanceof Error ? err : new Error(String(err)));
        }
        return promise;
    });
    // ---- Browser-op resolver (main -> renderer -> main) ----
    //
    // Same shape as the terminal buffer resolver: the bridge calls into the
    // browser tools with the bridge-bound sessionId + the renderer-side tabUuid
    // and a BrowserOp; we forward it to the renderer (which prefers an already
    // mounted hidden webview and only activates the tab as a fallback) and await
    // the BrowserOpResult on a unique, sender-validated responseChannel.
    (0, coworking_tools_1.setBrowserResolver)(async (sessionId, tabUuid, op) => {
        const win = deps.getMainWindow();
        if (!win || win.isDestroyed()) {
            throw new Error('Coworking: main window is not available to drive browser tab');
        }
        const responseChannel = `coworking:browserOpResponse:${nextRequestId++}`;
        const expectedSenderId = win.webContents.id;
        const { promise, resolve, reject } = Promise.withResolvers();
        const handler = (_event, result) => {
            if (_event.sender.id !== expectedSenderId)
                return;
            clearTimeout(timer);
            electron_1.ipcMain.removeListener(responseChannel, handler);
            // The renderer reports op failures (tab not live, selector miss, eval
            // throw) via ok:false + a message in content, so the agent gets a clean
            // JSON-RPC error instead of a silent empty result.
            if (result && result.ok === false) {
                reject(new Error(result.content || 'Coworking: browser op failed'));
                return;
            }
            resolve(result);
        };
        const timer = setTimeout(() => {
            electron_1.ipcMain.removeListener(responseChannel, handler);
            reject(new Error('Coworking: timed out waiting for browser op from renderer'));
        }, op.kind === 'read'
            ? BROWSER_OP_TIMEOUT_MS
            : op.kind === 'pick'
                ? coworkingBrowser_1.BROWSER_PICK_TIMEOUT_MS
                : coworkingBrowser_1.BROWSER_INTERACT_TIMEOUT_MS);
        electron_1.ipcMain.on(responseChannel, handler);
        // Main computes the per-call approval requirement from its own mirrored
        // policy and sends it with the request, so the renderer's approval gate
        // holds even if the renderer's local settings read is stale. The renderer
        // ORs this with its own computation (defense in depth, never weakening).
        const needsConfirm = (0, coworkingBrowser_1.browserOpNeedsConfirm)(coworking_registry_1.coworkingRegistry.getBrowserConfirmPolicy(sessionId), op.kind);
        try {
            win.webContents.send('coworking:requestBrowserOp', tabUuid, sessionId, op, responseChannel, needsConfirm);
        }
        catch (err) {
            clearTimeout(timer);
            electron_1.ipcMain.removeListener(responseChannel, handler);
            reject(err instanceof Error ? err : new Error(String(err)));
        }
        return promise;
    });
}
