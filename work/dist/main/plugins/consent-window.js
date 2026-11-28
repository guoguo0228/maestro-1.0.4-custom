"use strict";
/**
 * Plugin consent window (main process).
 *
 * Creates the dedicated, host-owned, non-extensible window that shows a plugin's
 * permission request and collects the user's approval. It is the ONLY trusted
 * confirmer of a `ConsentMinter` prompt:
 *
 * - It loads its OWN minimal page (`consent.html`) with its OWN minimal preload
 *   (`consent-preload.js`) that exposes nothing but the consent bridge - never
 *   the main Maestro SPA or its full preload, so a plugin can neither render into
 *   it nor reach a richer IPC surface through it.
 * - It is a modal, non-resizable, menu-less child window - not an in-page modal a
 *   plugin-controlled surface could overlay or spoof.
 * - The offer (including the one-time nonce) is handed to it ONLY via
 *   `additionalArguments`, readable solely by this window's preload.
 *
 * `openConsentWindow` returns the window's `ConsentSender` (webContents id + main
 * frame routing id + url) so the confirm IPC can verify a `plugins:confirm-consent`
 * call actually came from this exact frame.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.openConsentWindow = openConsentWindow;
exports.consentSurfacePaths = consentSurfacePaths;
const electron_1 = require("electron");
const path = __importStar(require("path"));
/**
 * Open the consent window for an offer and resolve once it has loaded, returning
 * the window and the frame token the confirm IPC must match. The caller owns the
 * window lifecycle (close it after confirm/cancel).
 */
async function openConsentWindow(offer, deps) {
    const encoded = Buffer.from(JSON.stringify(offer), 'utf-8').toString('base64');
    const window = new electron_1.BrowserWindow({
        width: 460,
        height: 560,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        autoHideMenuBar: true,
        title: 'Plugin permissions',
        backgroundColor: '#0b0b0d',
        modal: deps.parent !== null,
        ...(deps.parent ? { parent: deps.parent } : {}),
        webPreferences: {
            preload: deps.preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            // Hand the offer (and its one-time nonce) ONLY to this window's preload.
            additionalArguments: [`--consent-offer=${encoded}`],
        },
    });
    // Never let the consent surface be navigated away or grow extra webContents.
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    const loaded = new Promise((resolve) => {
        window.webContents.once('did-finish-load', () => resolve());
    });
    await window.loadFile(deps.htmlPath);
    await loaded;
    const frame = window.webContents.mainFrame;
    const sender = {
        webContentsId: window.webContents.id,
        frameId: frame.routingId,
        url: frame.url,
    };
    return { window, sender };
}
/** Build the runtime paths for the consent surface (siblings of the main process
 * bundle in dist/main). */
function consentSurfacePaths(dir) {
    return {
        preloadPath: path.join(dir, 'consent-preload.js'),
        htmlPath: path.join(dir, 'consent.html'),
    };
}
