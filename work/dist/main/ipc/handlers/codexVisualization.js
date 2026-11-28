"use strict";
/**
 * Codex visualization IPC: build and register the isolated document for one
 * `visualize` content reference. The renderer gets back an id and revision and
 * loads the document through the Concerto scheme (or the web route).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCodexVisualizationHandlers = registerCodexVisualizationHandlers;
const electron_1 = require("electron");
const codex_visualization_1 = require("../../codex-visualization");
function registerCodexVisualizationHandlers() {
    electron_1.ipcMain.handle('codexVisualization:load', async (_event, request) => (0, codex_visualization_1.loadCodexVisualization)(request));
}
