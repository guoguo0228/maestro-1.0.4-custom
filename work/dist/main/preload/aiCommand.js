"use strict";
/**
 * Preload API for AI command mode
 *
 * Provides the window.maestro.aiCommand namespace for turning a plain-English
 * request into one shell command line. This is only the suggestion round trip -
 * running the accepted command still goes through window.maestro.process, so a
 * suggested command and a typed `!` command execute through the same path.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAiCommandApi = createAiCommandApi;
const electron_1 = require("electron");
function createAiCommandApi() {
    return {
        suggest: (config) => electron_1.ipcRenderer.invoke('aiCommand:suggest', config),
    };
}
