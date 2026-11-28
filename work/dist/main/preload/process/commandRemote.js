"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCommandRemoteApi = createCommandRemoteApi;
const electron_1 = require("electron");
/**
 * Helper to log via the main process logger.
 * Uses 'debug' level for preload operations.
 */
const log = (message, data) => {
    electron_1.ipcRenderer.invoke('logger:log', 'debug', message, 'Preload', data);
};
function createCommandRemoteApi() {
    return {
        /**
         * Subscribe to remote command execution from web interface
         * This allows web commands to go through the same code path as desktop commands
         * inputMode is optional - if provided, renderer should use it instead of session state
         *
         * `receiptChannel` is the reply channel the web server mints per command;
         * the renderer MUST answer it via `sendRemoteCommandReceipt` so the CLI's
         * `success` reflects delivery rather than "an IPC send was issued". It is
         * undefined for senders that do not wait for a receipt (main's own
         * `remote:executeCommand` sends), so the renderer must tolerate that.
         */
        onRemoteCommand: (callback) => {
            log('Registering onRemoteCommand listener');
            const handler = (_, sessionId, command, inputMode, tabId, force, images, background, receiptChannel) => {
                log('Received remote:executeCommand IPC', {
                    sessionId,
                    commandPreview: command?.substring(0, 50),
                    inputMode,
                    tabId,
                    force,
                    imageCount: images?.length ?? 0,
                    background,
                    receiptChannel,
                });
                try {
                    callback(sessionId, command, inputMode, tabId, force, images, background, receiptChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.invoke('logger:log', 'error', 'Error invoking remote command callback', 'Preload', { error: String(error) });
                }
            };
            electron_1.ipcRenderer.on('remote:executeCommand', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:executeCommand', handler);
        },
        /**
         * Answer a `remote:executeCommand` receipt channel. `accepted: true` means
         * the command was handed to the spawn/queue logic - NOT that it finished.
         * `reason` names the branch that dropped it (session-not-found,
         * tab-not-found, session-busy, unsupported-agent, ...) so the CLI can say
         * why instead of reporting a meaningless `success: true`.
         */
        sendRemoteCommandReceipt: (receiptChannel, accepted, reason) => {
            log('Sending remote command receipt', { receiptChannel, accepted, reason });
            electron_1.ipcRenderer.send(receiptChannel, { accepted, reason });
        },
        /**
         * Subscribe to cross-agent consults asked for over the CLI
         * (`maestro-cli ask`). Unlike `remote:executeCommand`, the reply is the
         * ANSWER, not a delivery receipt - the caller is an agent blocked on a tool
         * result - so the renderer answers `responseChannel` when the consulted
         * agent finishes, which can be minutes later.
         */
        onRemoteCrossAgentAsk: (callback) => {
            log('Registering onRemoteCrossAgentAsk listener');
            const handler = (_, request, responseChannel) => {
                log('Received remote:crossAgentAsk IPC', {
                    targetSessionId: request?.targetSessionId,
                    fromSessionId: request?.fromSessionId,
                    withContext: request?.withContext,
                    responseChannel,
                });
                try {
                    callback(request, responseChannel);
                }
                catch (error) {
                    electron_1.ipcRenderer.invoke('logger:log', 'error', 'Error invoking remote cross-agent ask callback', 'Preload', { error: String(error) });
                }
            };
            electron_1.ipcRenderer.on('remote:crossAgentAsk', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:crossAgentAsk', handler);
        },
        /** Answer a `remote:crossAgentAsk` channel with the consult's outcome. */
        sendRemoteCrossAgentAskResponse: (responseChannel, result) => {
            log('Sending cross-agent ask response', {
                responseChannel,
                success: result?.success,
                answerLength: result?.answer?.length ?? 0,
            });
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Subscribe to delegations an agent made from its own shell
         * (`maestro-cli dispatch`), delivered to the window that owns the CALLER so
         * the hand-off can be marked in its transcript. Fire-and-forget: there is
         * no reply channel, because the dispatch already succeeded.
         */
        onRemoteAgentDelegation: (callback) => {
            const handler = (_, notice) => {
                try {
                    callback(notice);
                }
                catch (error) {
                    electron_1.ipcRenderer.invoke('logger:log', 'error', 'Error invoking remote agent delegation callback', 'Preload', { error: String(error) });
                }
            };
            electron_1.ipcRenderer.on('remote:agentDelegation', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:agentDelegation', handler);
        },
        /**
         * Subscribe to remote mode switch from web interface
         * Forwards to desktop's toggleInputMode logic
         */
        onRemoteSwitchMode: (callback) => {
            log('Registering onRemoteSwitchMode listener');
            const handler = (_, sessionId, mode, background) => {
                log('Received remote:switchMode IPC', { sessionId, mode, background });
                callback(sessionId, mode, background === true);
            };
            electron_1.ipcRenderer.on('remote:switchMode', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:switchMode', handler);
        },
        /**
         * Subscribe to remote interrupt from web interface
         * Forwards to desktop's handleInterrupt logic
         */
        onRemoteInterrupt: (callback) => {
            const handler = (_, sessionId) => callback(sessionId);
            electron_1.ipcRenderer.on('remote:interrupt', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:interrupt', handler);
        },
        /**
         * Subscribe to remote session selection from web interface
         * Forwards to desktop's setActiveSessionId logic
         * Optional tabId to also switch to a specific tab within the session
         */
        onRemoteSelectSession: (callback) => {
            log('Registering onRemoteSelectSession listener');
            const handler = (_, sessionId, tabId) => {
                log('Received remote:selectSession IPC', { sessionId, tabId });
                callback(sessionId, tabId);
            };
            electron_1.ipcRenderer.on('remote:selectSession', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:selectSession', handler);
        },
    };
}
