"use strict";
/**
 * Preload API for Codex `visualize` content references.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCodexVisualizationApi = createCodexVisualizationApi;
const electron_1 = require("electron");
function createCodexVisualizationApi() {
    return {
        /** Build and register the isolated document for one visualization. */
        load: (request) => electron_1.ipcRenderer.invoke('codexVisualization:load', request),
    };
}
