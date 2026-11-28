"use strict";
/**
 * Preload API for Auto Run operations
 *
 * Provides the window.maestro.autorun, playbooks, and marketplace namespaces for:
 * - Auto Run document management
 * - Playbook CRUD operations
 * - Marketplace playbook browsing and importing
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAutorunApi = createAutorunApi;
exports.createPlaybooksApi = createPlaybooksApi;
exports.createMarketplaceApi = createMarketplaceApi;
const electron_1 = require("electron");
/**
 * Creates the Auto Run API object for preload exposure
 */
function createAutorunApi() {
    return {
        listDocs: (folderPath, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:listDocs', folderPath, sshRemoteId),
        hasDocuments: (folderPath) => electron_1.ipcRenderer.invoke('autorun:hasDocuments', folderPath),
        readDoc: (folderPath, filename, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:readDoc', folderPath, filename, sshRemoteId),
        writeDoc: (folderPath, filename, content, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:writeDoc', folderPath, filename, content, sshRemoteId),
        saveImage: (folderPath, docName, base64Data, extension, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:saveImage', folderPath, docName, base64Data, extension, sshRemoteId),
        deleteImage: (folderPath, relativePath, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:deleteImage', folderPath, relativePath, sshRemoteId),
        replaceImage: (folderPath, relativePath, base64Data, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:replaceImage', folderPath, relativePath, base64Data, sshRemoteId),
        listImages: (folderPath, docName, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:listImages', folderPath, docName, sshRemoteId),
        deleteFolder: (projectPath) => electron_1.ipcRenderer.invoke('autorun:deleteFolder', projectPath),
        watchFolder: (folderPath, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:watchFolder', folderPath, sshRemoteId),
        unwatchFolder: (folderPath) => electron_1.ipcRenderer.invoke('autorun:unwatchFolder', folderPath),
        onFileChanged: (handler) => {
            const wrappedHandler = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('autorun:fileChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('autorun:fileChanged', wrappedHandler);
        },
        createBackup: (folderPath, filename, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:createBackup', folderPath, filename, sshRemoteId),
        restoreBackup: (folderPath, filename, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:restoreBackup', folderPath, filename, sshRemoteId),
        deleteBackups: (folderPath, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:deleteBackups', folderPath, sshRemoteId),
        createWorkingCopy: (folderPath, filename, loopNumber, sshRemoteId) => electron_1.ipcRenderer.invoke('autorun:createWorkingCopy', folderPath, filename, loopNumber, sshRemoteId),
        // Watch .maestro/STATUS.json for live playbook progress. Returns the
        // current status (if the file already exists) so the panel can populate
        // immediately; subsequent updates arrive via onStatusChanged.
        watchStatus: (projectPath, subscriberId, isRemote) => electron_1.ipcRenderer.invoke('autorun:watchStatus', projectPath, subscriberId, isRemote),
        unwatchStatus: (projectPath, subscriberId) => electron_1.ipcRenderer.invoke('autorun:unwatchStatus', projectPath, subscriberId),
        onStatusChanged: (handler) => {
            const wrappedHandler = (_event, data) => handler(data);
            electron_1.ipcRenderer.on('autorun:statusChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('autorun:statusChanged', wrappedHandler);
        },
    };
}
/**
 * Creates the Playbooks API object for preload exposure
 */
function createPlaybooksApi() {
    return {
        list: (sessionId) => electron_1.ipcRenderer.invoke('playbooks:list', sessionId),
        create: (sessionId, playbook) => electron_1.ipcRenderer.invoke('playbooks:create', sessionId, playbook),
        update: (sessionId, playbookId, updates) => electron_1.ipcRenderer.invoke('playbooks:update', sessionId, playbookId, updates),
        delete: (sessionId, playbookId) => electron_1.ipcRenderer.invoke('playbooks:delete', sessionId, playbookId),
        deleteAll: (sessionId) => electron_1.ipcRenderer.invoke('playbooks:deleteAll', sessionId),
        export: (sessionId, playbookId, autoRunFolderPath) => electron_1.ipcRenderer.invoke('playbooks:export', sessionId, playbookId, autoRunFolderPath),
        import: (sessionId, autoRunFolderPath) => electron_1.ipcRenderer.invoke('playbooks:import', sessionId, autoRunFolderPath),
    };
}
/**
 * Creates the Marketplace API object for preload exposure
 */
function createMarketplaceApi() {
    return {
        getManifest: () => electron_1.ipcRenderer.invoke('marketplace:getManifest'),
        refreshManifest: () => electron_1.ipcRenderer.invoke('marketplace:refreshManifest'),
        getDocument: (playbookPath, filename) => electron_1.ipcRenderer.invoke('marketplace:getDocument', playbookPath, filename),
        getReadme: (playbookPath) => electron_1.ipcRenderer.invoke('marketplace:getReadme', playbookPath),
        importPlaybook: (playbookId, targetFolderName, autoRunFolderPath, sessionId, sshRemoteId) => electron_1.ipcRenderer.invoke('marketplace:importPlaybook', playbookId, targetFolderName, autoRunFolderPath, sessionId, sshRemoteId),
        onManifestChanged: (handler) => {
            const wrappedHandler = () => handler();
            electron_1.ipcRenderer.on('marketplace:manifestChanged', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('marketplace:manifestChanged', wrappedHandler);
        },
    };
}
