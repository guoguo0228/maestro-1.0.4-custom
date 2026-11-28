"use strict";
/**
 * Preload API for slash commands
 *
 * Provides the window.maestro.speckit, window.maestro.openspec, and
 * window.maestro.bmad namespaces for:
 * - Spec-Kit slash commands
 * - OpenSpec slash commands
 * - BMAD slash commands
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSpeckitApi = createSpeckitApi;
exports.createOpenspecApi = createOpenspecApi;
exports.createBmadApi = createBmadApi;
const electron_1 = require("electron");
/**
 * Creates the Spec-Kit API object for preload exposure
 */
function createSpeckitApi() {
    return {
        getMetadata: () => electron_1.ipcRenderer.invoke('speckit:getMetadata'),
        getPrompts: () => electron_1.ipcRenderer.invoke('speckit:getPrompts'),
        getCommand: (slashCommand) => electron_1.ipcRenderer.invoke('speckit:getCommand', slashCommand),
        savePrompt: (id, content) => electron_1.ipcRenderer.invoke('speckit:savePrompt', id, content),
        resetPrompt: (id) => electron_1.ipcRenderer.invoke('speckit:resetPrompt', id),
        refresh: () => electron_1.ipcRenderer.invoke('speckit:refresh'),
    };
}
/**
 * Creates the OpenSpec API object for preload exposure
 */
function createOpenspecApi() {
    return {
        getMetadata: () => electron_1.ipcRenderer.invoke('openspec:getMetadata'),
        getPrompts: () => electron_1.ipcRenderer.invoke('openspec:getPrompts'),
        getCommand: (slashCommand) => electron_1.ipcRenderer.invoke('openspec:getCommand', slashCommand),
        savePrompt: (id, content) => electron_1.ipcRenderer.invoke('openspec:savePrompt', id, content),
        resetPrompt: (id) => electron_1.ipcRenderer.invoke('openspec:resetPrompt', id),
        refresh: () => electron_1.ipcRenderer.invoke('openspec:refresh'),
    };
}
/**
 * Creates the BMAD API object for preload exposure
 */
function createBmadApi() {
    return {
        getMetadata: () => electron_1.ipcRenderer.invoke('bmad:getMetadata'),
        getPrompts: () => electron_1.ipcRenderer.invoke('bmad:getPrompts'),
        getCommand: (slashCommand) => electron_1.ipcRenderer.invoke('bmad:getCommand', slashCommand),
        savePrompt: (id, content) => electron_1.ipcRenderer.invoke('bmad:savePrompt', id, content),
        resetPrompt: (id) => electron_1.ipcRenderer.invoke('bmad:resetPrompt', id),
        refresh: () => electron_1.ipcRenderer.invoke('bmad:refresh'),
    };
}
