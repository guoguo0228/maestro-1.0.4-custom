"use strict";
/**
 * Preload API for attachments
 *
 * Provides the window.maestro.attachments namespace for:
 * - Per-session image storage for scratchpad
 * - Saving, loading, deleting attachments
 * - Listing attachments for a session
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAttachmentsApi = createAttachmentsApi;
const electron_1 = require("electron");
/**
 * Creates the attachments API object for preload exposure
 */
function createAttachmentsApi() {
    return {
        /**
         * Save an attachment for a session
         * @param sessionId - Session ID
         * @param base64Data - Base64 encoded file data
         * @param filename - Filename to save as
         */
        save: (sessionId, base64Data, filename) => electron_1.ipcRenderer.invoke('attachments:save', sessionId, base64Data, filename),
        /**
         * Load an attachment for a session
         * @param sessionId - Session ID
         * @param filename - Filename to load
         */
        load: (sessionId, filename) => electron_1.ipcRenderer.invoke('attachments:load', sessionId, filename),
        /**
         * Delete an attachment for a session
         * @param sessionId - Session ID
         * @param filename - Filename to delete
         */
        delete: (sessionId, filename) => electron_1.ipcRenderer.invoke('attachments:delete', sessionId, filename),
        /**
         * List all attachments for a session
         * @param sessionId - Session ID
         */
        list: (sessionId) => electron_1.ipcRenderer.invoke('attachments:list', sessionId),
        /**
         * Get the filesystem path for session attachments
         * @param sessionId - Session ID
         */
        getPath: (sessionId) => electron_1.ipcRenderer.invoke('attachments:getPath', sessionId),
    };
}
