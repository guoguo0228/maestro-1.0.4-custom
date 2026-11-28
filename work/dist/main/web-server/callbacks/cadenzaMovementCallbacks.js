"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCadenzaMovementCallbacks = registerCadenzaMovementCallbacks;
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const remoteRequest_1 = require("./remoteRequest");
const bridgeHandlers_1 = require("../handlers/bridgeHandlers");
const concerto_html_1 = require("../../concerto-html");
function registerCadenzaMovementCallbacks(server, deps) {
    const { settingsStore, getMainWindow, deliverCadenza } = deps;
    // Movement updates and designer inspections both depend on the renderer's
    // current HTML revision. Serialize them so an update cannot replace the
    // document between an inspection request and its compositor capture.
    //
    // Declared here, at this function's own call scope (one call per
    // `createWebServer()` invocation) rather than at module top level - a
    // module-level queue would leak state across separate web-server
    // instances within the same process, which would be a real behavior
    // change, not a pure move.
    let pendingMovementRendererOperation;
    const enqueueMovementRendererOperation = (operation) => {
        const previousOperation = pendingMovementRendererOperation;
        const operationPromise = previousOperation ? previousOperation.then(operation) : operation();
        const completion = operationPromise.then(() => undefined, () => undefined);
        pendingMovementRendererOperation = completion;
        void completion.finally(() => {
            if (pendingMovementRendererOperation === completion) {
                pendingMovementRendererOperation = undefined;
            }
        });
        return operationPromise;
    };
    server.setCadenzaViewCallback(async (params) => {
        // Gated by the Concerto Encore feature: when off, drop the payload so the
        // opt-in feature stays fully inert (no invisible in-app store population).
        if (settingsStore.get('encoreFeatures', {}).concerto !== true)
            return false;
        (0, concerto_html_1.applyCadenzaHtmlPayload)(params);
        // Prefer the desktop HUD window (floats over other apps). It buffers the
        // payload internally until its renderer subscribes.
        if (deliverCadenza?.(params))
            return true;
        // Fall back to the in-app renderer if the HUD can't be created.
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            logger_1.logger.warn('no window available for cadenzaView', 'WebServer');
            return false;
        }
        if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            logger_1.logger.warn('webContents is not available for cadenzaView', 'WebServer');
            return false;
        }
        mainWindow.webContents.send('remote:cadenza', params);
        return true;
    });
    // Movement ops go to the main renderer, which applies them to the in-app
    // floating movement overlay. Gated by the Concerto Encore feature: when
    // off, drop the payload so the opt-in feature stays fully inert.
    server.setMovementViewCallback(async (params) => {
        return enqueueMovementRendererOperation(async () => {
            if (settingsStore.get('encoreFeatures', {}).concerto !== true)
                return false;
            if (params.op !== 'begin' &&
                params.id &&
                params.viewType === 'html' &&
                params.body === undefined &&
                (0, concerto_html_1.getConcertoHtmlDocumentRevision)('movement', params.id) === null) {
                logger_1.logger.warn(`HTML movement '${params.id}' requires a body when changing view type`, 'WebServer');
                return false;
            }
            const mainWindow = getMainWindow();
            if (!mainWindow) {
                logger_1.logger.warn('mainWindow is null for movementView', 'WebServer');
                return false;
            }
            if (!(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                logger_1.logger.warn('webContents is not available for movementView', 'WebServer');
                return false;
            }
            const routedParams = (0, concerto_html_1.applyMovementHtmlPayload)(params);
            // Fan out to web-desktop browser clients as well. `requestFromRenderer`
            // below talks to the Electron window directly rather than through
            // `safeSend`, so it never reaches the bridge - without this line a
            // browser client's Movement store stays empty and every chat chip
            // pointing at a Movement reports it as unavailable (#1442). Sent with
            // no response channel: a web client cannot answer the ad-hoc
            // `remote:movement:response:<uuid>` channel (the bridge only routes
            // `ipcMain.handle` channels), and the CLI's ack stays the desktop
            // renderer's to give.
            (0, bridgeHandlers_1.broadcastBridgeEvent)('remote:movement', [routedParams]);
            return (0, remoteRequest_1.requestFromRenderer)(mainWindow, 'remote:movement', {
                fallback: false,
                parse: (raw) => raw === true,
                timeoutMs: 4000,
                args: [routedParams],
            });
        });
    });
    // `movement state` read: ask the renderer for the current snapshot (items +
    // size) and return it, so an agent can place items around what's there.
    server.setGetMovementStateCallback(async () => {
        if (settingsStore.get('encoreFeatures', {}).concerto !== true)
            return null;
        const mainWindow = getMainWindow();
        if (!mainWindow || !(0, safe_send_1.isWebContentsAvailable)(mainWindow))
            return null;
        return (0, remoteRequest_1.requestFromRenderer)(mainWindow, 'remote:getMovementState', {
            fallback: null,
            parse: (raw) => raw ?? null,
        });
    });
    // Designer inspection asks the renderer for the exact live iframe crop,
    // then captures that region from Chromium's compositor. The PNG stays in
    // memory here and is returned to the CLI, which writes it using the agent's
    // own filesystem permissions.
    server.setGetMovementDesignerInspectionCallback(async (id) => {
        return enqueueMovementRendererOperation(async () => {
            if (settingsStore.get('encoreFeatures', {}).concerto !== true)
                return null;
            const mainWindow = getMainWindow();
            if (!mainWindow || !(0, safe_send_1.isWebContentsAvailable)(mainWindow))
                return null;
            const expectedRevision = (0, concerto_html_1.getConcertoHtmlDocumentRevision)('movement', id);
            if (expectedRevision === null)
                return null;
            const frame = await (0, remoteRequest_1.requestFromRenderer)(mainWindow, 'remote:getMovementDesignerInspection', {
                fallback: null,
                parse: (raw) => raw ?? null,
                timeoutMs: 4000,
                args: [id, expectedRevision],
            });
            if (!frame)
                return null;
            const image = await mainWindow.webContents.capturePage({
                x: Math.max(0, Math.floor(frame.rect.x)),
                y: Math.max(0, Math.floor(frame.rect.y)),
                width: Math.max(1, Math.floor(frame.rect.width)),
                height: Math.max(1, Math.floor(frame.rect.height)),
            });
            const imageSize = image.getSize();
            const inspection = {
                id,
                ready: frame.ready,
                viewport: frame.viewport,
                image: {
                    width: imageSize.width,
                    height: imageSize.height,
                    scaleFactor: frame.viewport.width > 0
                        ? Number((imageSize.width / frame.viewport.width).toFixed(3))
                        : 1,
                },
                logs: frame.logs,
                imageDataUrl: image.toDataURL(),
            };
            return inspection;
        });
    });
    server.setInteractMovementDesignerCallback(async (id, action) => {
        const unavailable = (message) => ({
            ok: false,
            action: action.kind,
            selector: action.selector,
            message,
        });
        if (settingsStore.get('encoreFeatures', {}).concerto !== true)
            return unavailable('Concerto is disabled');
        const mainWindow = getMainWindow();
        if (!mainWindow || !(0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            return unavailable('Maestro renderer is unavailable');
        }
        const expectedRevision = (0, concerto_html_1.getConcertoHtmlDocumentRevision)('movement', id);
        if (expectedRevision === null) {
            return unavailable(`HTML movement '${id}' is unavailable`);
        }
        return (0, remoteRequest_1.requestFromRenderer)(mainWindow, 'remote:interactMovementDesigner', {
            fallback: unavailable('Designer action timed out'),
            parse: (raw) => raw,
            timeoutMs: 4000,
            args: [id, action, expectedRevision],
        });
    });
}
