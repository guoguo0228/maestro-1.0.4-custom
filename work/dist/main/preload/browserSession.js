"use strict";
/**
 * Preload API for Browser Session operations
 *
 * Provides the window.maestro.browserSession namespace for:
 * - Clearing per-partition browsing data (cookies, storage, cache) of
 *   embedded browser tabs
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBrowserSessionApi = createBrowserSessionApi;
const electron_1 = require("electron");
/**
 * Creates the Browser Session API object for preload exposure
 */
function createBrowserSessionApi() {
    return {
        clearSessionData: (partition) => electron_1.ipcRenderer.invoke('browser:clearSessionData', partition),
    };
}
