"use strict";
/**
 * Preload API for cross-agent `@mention` dispatch (Phase 03).
 *
 * Exposes `window.maestro.crossAgent`:
 * - `send(request)`  -> invoke `cross-agent:send`, returns `{ requestId }`.
 * - `cancel(sourceSessionId)` -> invoke `cross-agent:cancel`, stopping every
 *   consult that agent still has in flight (Stop).
 * - `onChunk(handler)` -> subscribe to streamed `cross-agent:chunk` events,
 *   returns a cleanup function.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCrossAgentApi = createCrossAgentApi;
const electron_1 = require("electron");
/**
 * Creates the cross-agent API object for preload exposure.
 */
function createCrossAgentApi() {
    return {
        /**
         * Dispatch a cross-agent request. Non-blocking: the target agent's response
         * streams back via {@link onChunk}, correlated by the returned `requestId`.
         */
        send: (request) => electron_1.ipcRenderer.invoke('cross-agent:send', request),
        /**
         * Stop every consult a source agent still has in flight (the Stop button).
         * Each one settles with a terminal `canceled` chunk, so the response bubbles
         * and the "N agents responding" indicator both close out.
         */
        cancel: (sourceSessionId) => electron_1.ipcRenderer.invoke('cross-agent:cancel', { sourceSessionId }),
        /**
         * Subscribe to streamed cross-agent response chunks.
         * @returns Cleanup function to unsubscribe.
         */
        onChunk: (handler) => {
            const wrappedHandler = (_event, chunk) => handler(chunk);
            electron_1.ipcRenderer.on('cross-agent:chunk', wrappedHandler);
            return () => electron_1.ipcRenderer.removeListener('cross-agent:chunk', wrappedHandler);
        },
    };
}
