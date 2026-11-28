"use strict";
/**
 * Preload API for tab lifecycle notifications (window.maestro.tabs).
 *
 * Renderer -> main only, and deliberately fire-and-forget: main keeps no tab
 * state of its own, it just retires tab-scoped promises (armed dispatch
 * callbacks) when a tab goes away.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTabsApi = createTabsApi;
const electron_1 = require("electron");
function createTabsApi() {
    return {
        notifyAiTabClosed: (agentId, tabId) => electron_1.ipcRenderer.send('tabs:aiTabClosed', agentId, tabId),
    };
}
