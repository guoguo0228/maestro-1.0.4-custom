"use strict";
/**
 * Preload API for SSH remote operations
 *
 * Provides the window.maestro.sshRemote namespace for:
 * - SSH remote configuration management
 * - SSH connection testing
 * - SSH config file parsing
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSshRemoteApi = createSshRemoteApi;
const electron_1 = require("electron");
/**
 * Creates the SSH remote API object for preload exposure
 */
function createSshRemoteApi() {
    return {
        saveConfig: (config) => electron_1.ipcRenderer.invoke('ssh-remote:saveConfig', config),
        deleteConfig: (id) => electron_1.ipcRenderer.invoke('ssh-remote:deleteConfig', id),
        getConfigs: () => electron_1.ipcRenderer.invoke('ssh-remote:getConfigs'),
        getDefaultId: () => electron_1.ipcRenderer.invoke('ssh-remote:getDefaultId'),
        setDefaultId: (id) => electron_1.ipcRenderer.invoke('ssh-remote:setDefaultId', id),
        test: (configOrId, agentCommand) => electron_1.ipcRenderer.invoke('ssh-remote:test', configOrId, agentCommand),
        /** Remotes currently confirmed unreachable. */
        getReachability: () => electron_1.ipcRenderer.invoke('ssh-remote:getReachability'),
        /** Probe a remote now; resolves with whether it answered. */
        checkReachability: (remoteId) => electron_1.ipcRenderer.invoke('ssh-remote:checkReachability', remoteId),
        /** Fires once when a remote is confirmed unreachable and once when it returns. */
        onReachability: (callback) => {
            const handler = (_event, payload) => callback(payload);
            electron_1.ipcRenderer.on('ssh-remote:reachability', handler);
            return () => electron_1.ipcRenderer.removeListener('ssh-remote:reachability', handler);
        },
        getSshConfigHosts: () => electron_1.ipcRenderer.invoke('ssh-remote:getSshConfigHosts'),
    };
}
