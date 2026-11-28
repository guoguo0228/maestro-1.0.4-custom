"use strict";
/**
 * Preload API for WakaTime operations
 *
 * Provides the window.maestro.wakatime namespace for:
 * - CLI availability checking
 * - API key validation
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWakatimeApi = createWakatimeApi;
const electron_1 = require("electron");
/**
 * Creates the WakaTime API object for preload exposure
 */
function createWakatimeApi() {
    return {
        checkCli: () => electron_1.ipcRenderer.invoke('wakatime:checkCli'),
        validateApiKey: (key) => electron_1.ipcRenderer.invoke('wakatime:validateApiKey', key),
    };
}
