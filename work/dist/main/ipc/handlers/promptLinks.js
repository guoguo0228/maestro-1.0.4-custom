"use strict";
/**
 * Prompt Links IPC (`promptLinks:*`).
 *
 * DESKTOP-ONLY by construction: the web-desktop bridge refuses every
 * `promptLinks:*` channel (`BRIDGE_DENIED_CHANNELS`). A browser on the LAN or
 * the tunnel can already send a prompt while it is connected; minting a link
 * would let it keep that power after it disconnects, or after its Web Login
 * account is disabled. `maestro-cli prompt-link` reaches the same service
 * through the CLI-only `prompt_link_command` WebSocket message.
 *
 * Every verb is a thin pass-through to the service in `src/main/prompt-links/`,
 * which validates and throws with a user-facing sentence.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPromptLinkHandlers = registerPromptLinkHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const prompt_links_1 = require("../../prompt-links");
const LOG_CONTEXT = '[PromptLinks]';
function handlerOpts(operation) {
    return { context: LOG_CONTEXT, operation };
}
/** Register the `promptLinks:*` channels. */
function registerPromptLinkHandlers() {
    electron_1.ipcMain.handle('promptLinks:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list'), async () => {
        return (0, prompt_links_1.listPromptLinks)();
    }));
    electron_1.ipcMain.handle('promptLinks:create', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('create'), async (input) => {
        return (0, prompt_links_1.createPromptLink)(input);
    }));
    electron_1.ipcMain.handle('promptLinks:revoke', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('revoke'), async (id) => {
        return (0, prompt_links_1.revokePromptLink)(id);
    }));
    // The renderer has restored its agents: a link clicked while Maestro was
    // closed may now open its tab.
    electron_1.ipcMain.handle('promptLinks:rendererReady', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('rendererReady'), async () => {
        (0, prompt_links_1.markPromptLinksRendererReady)();
    }));
}
