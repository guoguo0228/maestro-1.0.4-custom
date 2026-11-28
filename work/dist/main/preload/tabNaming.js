"use strict";
/**
 * Preload API for automatic tab naming
 *
 * Provides the window.maestro.tabNaming namespace for:
 * - Generating descriptive tab names from user's first message
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTabNamingApi = createTabNamingApi;
const electron_1 = require("electron");
/**
 * Create the tab naming API for exposure via contextBridge
 */
function createTabNamingApi() {
    return {
        generateTabName: (config) => electron_1.ipcRenderer.invoke('tabNaming:generateTabName', config),
    };
}
