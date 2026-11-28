"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueRemoteApi = createCueRemoteApi;
const electron_1 = require("electron");
function createCueRemoteApi() {
    return {
        /**
         * Listen for remote trigger Cue subscription requests (from web/CLI clients)
         */
        onRemoteTriggerCueSubscription: (callback) => {
            const handler = (_, subscriptionName, prompt, responseChannel, sourceAgentId) => {
                try {
                    Promise.resolve(callback(subscriptionName, prompt, responseChannel, sourceAgentId)).catch((error) => {
                        console.error('[Cue] Remote trigger callback failed:', error);
                        electron_1.ipcRenderer.send(responseChannel, false);
                    });
                }
                catch (error) {
                    console.error('[Cue] Remote trigger callback threw:', error);
                    electron_1.ipcRenderer.send(responseChannel, false);
                }
            };
            electron_1.ipcRenderer.on('remote:triggerCueSubscription', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:triggerCueSubscription', handler);
        },
        /**
         * Send response for remote trigger Cue subscription
         */
        sendRemoteTriggerCueSubscriptionResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
