"use strict";
/**
 * Preload API for Web Login account management (`window.maestro.webLogin`).
 *
 * Mirrors the six `webLogin:*` channels registered in
 * `src/main/ipc/handlers/webLogin.ts`. Desktop-only by construction: the
 * web-desktop bridge refuses every one of these channels, so this namespace
 * exists but answers nothing in a browser.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWebLoginApi = createWebLoginApi;
const electron_1 = require("electron");
/** Creates the Web Login API object for contextBridge exposure. */
function createWebLoginApi() {
    return {
        listUsers: () => electron_1.ipcRenderer.invoke('webLogin:listUsers'),
        createUser: (input) => electron_1.ipcRenderer.invoke('webLogin:createUser', input),
        setPassword: (id, password) => electron_1.ipcRenderer.invoke('webLogin:setPassword', id, password),
        setDisplayName: (id, displayName) => electron_1.ipcRenderer.invoke('webLogin:setDisplayName', id, displayName),
        setDisabled: (id, disabled) => electron_1.ipcRenderer.invoke('webLogin:setDisabled', id, disabled),
        deleteUser: (id) => electron_1.ipcRenderer.invoke('webLogin:deleteUser', id),
    };
}
