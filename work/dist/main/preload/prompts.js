"use strict";
/**
 * Preload API for core prompts
 *
 * Provides the window.maestro.prompts namespace for:
 * - Getting individual prompts by ID
 * - Getting all prompts with metadata (for Settings UI)
 * - Saving user customizations
 * - Resetting prompts to bundled defaults
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPromptsApi = createPromptsApi;
const electron_1 = require("electron");
/**
 * Creates the Prompts API object for preload exposure
 */
function createPromptsApi() {
    return {
        // Get a single prompt by ID
        get: (id) => electron_1.ipcRenderer.invoke('prompts:get', id),
        // Get all prompts with metadata (for UI)
        getAll: () => electron_1.ipcRenderer.invoke('prompts:getAll'),
        // Get all prompt IDs
        getAllIds: () => electron_1.ipcRenderer.invoke('prompts:getAllIds'),
        // Save user's edit (immediate effect)
        save: (id, content) => electron_1.ipcRenderer.invoke('prompts:save', id, content),
        // Reset to bundled default (immediate effect)
        reset: (id) => electron_1.ipcRenderer.invoke('prompts:reset', id),
        // Fetch the current bundled (un-customized) content - used to surface the
        // shipped default after drift is detected.
        getBundledDefault: (id) => electron_1.ipcRenderer.invoke('prompts:getBundledDefault', id),
        // Get prompts directory path (for "Open Folder" button)
        getPath: () => electron_1.ipcRenderer.invoke('prompts:getPath'),
        // List all .md files in the prompts directory (includes user-added files)
        listFiles: () => electron_1.ipcRenderer.invoke('prompts:listFiles'),
    };
}
