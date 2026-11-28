"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPlaybookCallbacks = registerPlaybookCallbacks;
const remoteRequest_1 = require("./remoteRequest");
function registerPlaybookCallbacks(server, deps) {
    const remoteRequest = (0, remoteRequest_1.createRemoteRequest)(deps.getMainWindow);
    // Playbook CRUD callbacks - list / create / update / delete.
    // All forward to the renderer which calls window.maestro.playbooks.* IPC.
    server.setListPlaybooksCallback(async (sessionId) => remoteRequest('listPlaybooks', 'listPlaybooks', [], (mainWindow, responseChannel) => mainWindow.webContents.send('remote:listPlaybooks', sessionId, responseChannel)));
    server.setCreatePlaybookCallback(async (sessionId, playbook) => remoteRequest('createPlaybook', 'createPlaybook', null, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:createPlaybook', sessionId, playbook, responseChannel)));
    server.setUpdatePlaybookCallback(async (sessionId, playbookId, updates) => remoteRequest('updatePlaybook', 'updatePlaybook', null, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:updatePlaybook', sessionId, playbookId, updates, responseChannel)));
    server.setDeletePlaybookCallback(async (sessionId, playbookId) => remoteRequest('deletePlaybook', 'deletePlaybook', false, (mainWindow, responseChannel) => mainWindow.webContents.send('remote:deletePlaybook', sessionId, playbookId, responseChannel)));
}
