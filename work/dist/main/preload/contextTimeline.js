"use strict";
/**
 * Preload API for the Context Timeline capture log.
 *
 * Exposes `window.maestro.contextTimeline`. Backed by the IPC handlers in
 * `src/main/ipc/handlers/context-timeline.ts`.
 *
 * Web-desktop gets this for free: the browser build imports this very preload
 * index (`src/web-desktop/bootstrap.ts`), and the electron shim turns
 * `ipcRenderer.invoke` into a `bridge.invoke` frame that main dispatches to the
 * registered handler. There is no hand-maintained second surface to mirror.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createContextTimelineApi = createContextTimelineApi;
const electron_1 = require("electron");
function createContextTimelineApi() {
    return {
        /** Every raw usage capture main holds for an agent (base) session. */
        getCaptures: (sessionId) => electron_1.ipcRenderer.invoke('contextTimeline:getCaptures', sessionId),
        /** Drop main's captures for an agent - on Clear, and when the agent is deleted. */
        clearCaptures: (sessionId) => electron_1.ipcRenderer.invoke('contextTimeline:clearCaptures', sessionId),
    };
}
