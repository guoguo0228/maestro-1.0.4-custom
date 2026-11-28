"use strict";
/**
 * Preload API for Prompt Links (`window.maestro.promptLinks`).
 *
 * Mirrors the `promptLinks:*` channels registered in
 * `src/main/ipc/handlers/promptLinks.ts`. Desktop-only by construction: the
 * web-desktop bridge refuses every one of these channels, so this namespace
 * exists in a browser but answers nothing.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPromptLinksApi = createPromptLinksApi;
const electron_1 = require("electron");
/** Creates the Prompt Links API object for contextBridge exposure. */
function createPromptLinksApi() {
    return {
        list: () => electron_1.ipcRenderer.invoke('promptLinks:list'),
        create: (input) => electron_1.ipcRenderer.invoke('promptLinks:create', input),
        revoke: (id) => electron_1.ipcRenderer.invoke('promptLinks:revoke', id),
        rendererReady: () => electron_1.ipcRenderer.invoke('promptLinks:rendererReady'),
    };
}
