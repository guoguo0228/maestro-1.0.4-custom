"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCadenzaMovementRemoteApi = createCadenzaMovementRemoteApi;
const electron_1 = require("electron");
function createCadenzaMovementRemoteApi() {
    return {
        /**
         * Subscribe to remote cadenza-view operations (open/update/close) from
         * the CLI/web interface. Cadenzas are small agent-opened panels that
         * display or track work.
         */
        onRemoteCadenza: (callback) => {
            const handler = (_, params) => callback(params);
            electron_1.ipcRenderer.on('remote:cadenza', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:cadenza', handler);
        },
        /**
         * Subscribe to a cadenza "flash" pulse (from a chat "point" chip). The main
         * process routes it to whichever renderer holds the cadenza - the HUD window,
         * or the in-app fallback layer - so the card pulses even though cadenzas
         * normally live in the separate HUD renderer.
         */
        onRemoteCadenzaFlash: (callback) => {
            const handler = (_, id) => callback(id);
            electron_1.ipcRenderer.on('remote:cadenzaFlash', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:cadenzaFlash', handler);
        },
        /**
         * Subscribe to the "stash all cadenzas" toggle. Cadenzas normally live in
         * the HUD window, but the hotkey and command palette that flip the stash
         * are in the main window, so main forwards the new value here.
         */
        onRemoteCadenzaHidden: (callback) => {
            const handler = (_, hidden) => callback(hidden);
            electron_1.ipcRenderer.on('remote:cadenzaHidden', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:cadenzaHidden', handler);
        },
        /**
         * Subscribe to remote movement operations and Concerto progress reports from
         * the CLI/web interface. The renderer applies window mutations to the movement
         * store and routes progress reports to the creation pipeline.
         */
        onRemoteMovement: (callback) => {
            const handler = (_, params, responseChannel) => callback(params, responseChannel);
            electron_1.ipcRenderer.on('remote:movement', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:movement', handler);
        },
        /** Ack a movement mutation after the renderer has committed it. */
        sendMovementAppliedResponse: (responseChannel, applied) => {
            electron_1.ipcRenderer.send(responseChannel, applied);
        },
        /** Release an isolated HTML document after its owning UI view is closed. */
        releaseConcertoHtmlDocument: (surface, id) => {
            electron_1.ipcRenderer.send('concerto-html:release', surface, id);
        },
        /** Restore a recently closed isolated document before recreating its view. */
        restoreConcertoHtmlDocument: (surface, id, html) => electron_1.ipcRenderer.invoke('concerto-html:restore', surface, id, html),
        /**
         * Subscribe to `movement state` reads: the main process sends a request with a
         * response channel; the renderer replies via sendMovementStateResponse with the
         * current movement snapshot (so an agent can compose around what's there).
         */
        onRequestMovementState: (callback) => {
            const handler = (_, responseChannel) => callback(responseChannel);
            electron_1.ipcRenderer.on('remote:getMovementState', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getMovementState', handler);
        },
        /** Reply to a `movement state` read with the current snapshot. */
        sendMovementStateResponse: (responseChannel, snapshot) => {
            electron_1.ipcRenderer.send(responseChannel, snapshot);
        },
        /** Ask the renderer for a live HTML Movement frame's crop and diagnostics. */
        onRequestMovementDesignerInspection: (callback) => {
            const handler = (_, id, expectedRevision, responseChannel) => callback(id, expectedRevision, responseChannel);
            electron_1.ipcRenderer.on('remote:getMovementDesignerInspection', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:getMovementDesignerInspection', handler);
        },
        /** Reply with frame geometry and runtime diagnostics for screenshot capture. */
        sendMovementDesignerInspectionResponse: (responseChannel, snapshot) => {
            electron_1.ipcRenderer.send(responseChannel, snapshot);
        },
        /** Ask the sandboxed HTML Movement to perform a selector-scoped action. */
        onRequestMovementDesignerInteraction: (callback) => {
            const handler = (_, id, action, expectedRevision, responseChannel) => callback(id, action, expectedRevision, responseChannel);
            electron_1.ipcRenderer.on('remote:interactMovementDesigner', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:interactMovementDesigner', handler);
        },
        /** Reply with the outcome of a sandboxed designer action. */
        sendMovementDesignerInteractionResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
        /**
         * Signal that the cadenza HUD window's renderer has mounted and
         * subscribed to `remote:cadenza`. The main process buffers the cadenza
         * that triggered the (lazy) HUD creation until this fires, then flushes it -
         * otherwise the very first cadenza is dropped before the listener exists.
         */
        notifyCadenzaHudReady: () => {
            electron_1.ipcRenderer.send('cadenza-hud:ready');
        },
        /**
         * Ask main to flash (pulse) a cadenza by id - used by the chat "point" chip.
         * Main routes it to whichever renderer holds the cadenza (HUD window, or the
         * in-app fallback layer), respecting the Concerto gate.
         */
        flashCadenza: (id) => {
            electron_1.ipcRenderer.send('cadenza:flash', id);
        },
        /**
         * Show or stash every cadenza at once. The main renderer flips its own
         * store directly; this tells main to mirror the change into the HUD window,
         * which is where cadenzas actually render whenever it is up.
         */
        setCadenzasHidden: (hidden) => {
            electron_1.ipcRenderer.send('cadenza:set-hidden', hidden);
        },
        /**
         * Report the cadenza cards' hit regions (in HUD-window content
         * coordinates) so the main process can poll the cursor against them and
         * toggle click-through. Cross-platform by design: renderer mouse-move
         * forwarding (`setIgnoreMouseEvents` `forward`) is unsupported on Linux.
         */
        setCadenzaHudCardRects: (rects) => {
            electron_1.ipcRenderer.send('cadenza-hud:card-rects', rects);
        },
        /**
         * Expand a file cadenza from the HUD window into the owning agent's File
         * Preview tab in the main window. The HUD is a separate window, so it can't
         * dispatch the in-app `maestro:openFileTab` event directly; the main process
         * forwards this to the main renderer (and raises it - a deliberate "take me
         * to Maestro" action, unlike ordinary card interaction).
         */
        openCadenzaFileTab: (sessionId, filePath) => {
            electron_1.ipcRenderer.send('cadenza-hud:open-file', sessionId, filePath);
        },
        /**
         * Reply to the owning agent from a `decision` cadenza: the chosen option's
         * value is injected as a live prompt into that agent's session (the same
         * path `maestro-cli dispatch` uses), so the agent's next turn sees the
         * choice. Does not raise Maestro - the decision is made in place.
         */
        sendCadenzaDecision: (sessionId, message) => {
            electron_1.ipcRenderer.send('cadenza-hud:decision', sessionId, message);
        },
    };
}
