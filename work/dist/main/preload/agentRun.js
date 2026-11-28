"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAgentRunApi = createAgentRunApi;
const electron_1 = require("electron");
function createAgentRunApi() {
    return {
        list: (options) => electron_1.ipcRenderer.invoke('agentRun:list', options),
        record: (run) => electron_1.ipcRenderer.invoke('agentRun:record', run),
        show: (runId) => electron_1.ipcRenderer.invoke('agentRun:show', runId),
        events: (runId) => electron_1.ipcRenderer.invoke('agentRun:events', runId),
        appendEvent: (event) => electron_1.ipcRenderer.invoke('agentRun:event', event),
        cancel: (runId) => electron_1.ipcRenderer.invoke('agentRun:cancel', runId),
        retry: (runId) => electron_1.ipcRenderer.invoke('agentRun:retry', runId),
        resolveFinding: (runId, findingIndex, status) => electron_1.ipcRenderer.invoke('agentRun:resolveFinding', runId, findingIndex, status),
        merge: (runId) => electron_1.ipcRenderer.invoke('agentRun:merge', runId),
        onUpdated: (listener) => {
            const handler = (_event, run) => listener(run);
            electron_1.ipcRenderer.on('agentRun:updated', handler);
            return () => electron_1.ipcRenderer.removeListener('agentRun:updated', handler);
        },
        onEventAppended: (listener) => {
            const handler = (_event, appended) => listener(appended);
            electron_1.ipcRenderer.on('agentRun:eventAppended', handler);
            return () => electron_1.ipcRenderer.removeListener('agentRun:eventAppended', handler);
        },
        campaigns: {
            list: (options) => electron_1.ipcRenderer.invoke('campaign:list', options),
            record: (campaign) => electron_1.ipcRenderer.invoke('campaign:record', campaign),
            show: (campaignId) => electron_1.ipcRenderer.invoke('campaign:show', campaignId),
        },
    };
}
