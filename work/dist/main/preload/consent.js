"use strict";
/**
 * Isolated plugin-consent preload (host-owned).
 *
 * This is the dedicated, non-extensible consent surface required by the plugin
 * authorization gate. A separate consent BrowserWindow loads its own minimal
 * page (src/main/consent/consent.html) with THIS preload only -- never the main
 * Maestro SPA and never the main preload (dist/main/preload.js). A malicious
 * plugin must never be able to reach or spoof this window, so the only thing
 * exposed on `window` is a single `pluginConsent` bridge: the decoded offer plus
 * confirm/cancel calls. Nothing else is exposed.
 *
 * The offer is delivered out-of-band through the window's additionalArguments
 * (`--consent-offer=<base64-encoded JSON>`), read here from `process.argv`
 * (available in a sandboxed preload via Electron's process shim). If the arg is
 * missing or unparseable we expose `offer: null` and no-op confirm/cancel.
 *
 * Self-contained on purpose: it imports nothing outside `electron`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const CONSENT_OFFER_PREFIX = '--consent-offer=';
/** Parse the base64-encoded ConsentOffer from process.argv, or null on any failure. */
function readOffer() {
    try {
        const arg = process.argv.find((value) => value.startsWith(CONSENT_OFFER_PREFIX));
        if (!arg)
            return null;
        const b64 = arg.slice(CONSENT_OFFER_PREFIX.length);
        const json = Buffer.from(b64, 'base64').toString('utf-8');
        return JSON.parse(json);
    }
    catch {
        return null;
    }
}
const offer = readOffer();
const bridge = offer
    ? {
        offer,
        confirm: (approved, approvedHighRisk, unattended) => electron_1.ipcRenderer.invoke('plugins:confirm-consent', {
            pluginId: offer.pluginId,
            nonce: offer.nonce,
            approved,
            approvedHighRisk,
            unattended,
        }),
        cancel: () => electron_1.ipcRenderer.invoke('plugins:cancel-consent'),
    }
    : {
        // Defensive no-op surface when there is no decodable offer: a malicious
        // or empty load cannot mint anything, and the page degrades gracefully.
        offer: null,
        confirm: async () => ({ ok: false }),
        cancel: async () => { },
    };
electron_1.contextBridge.exposeInMainWorld('pluginConsent', bridge);
