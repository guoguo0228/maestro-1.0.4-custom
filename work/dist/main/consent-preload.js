"use strict";

// src/main/preload/consent.ts
var import_electron = require("electron");
var CONSENT_OFFER_PREFIX = "--consent-offer=";
function readOffer() {
  try {
    const arg = process.argv.find((value) => value.startsWith(CONSENT_OFFER_PREFIX));
    if (!arg) return null;
    const b64 = arg.slice(CONSENT_OFFER_PREFIX.length);
    const json = Buffer.from(b64, "base64").toString("utf-8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}
var offer = readOffer();
var bridge = offer ? {
  offer,
  confirm: (approved, approvedHighRisk, unattended) => import_electron.ipcRenderer.invoke("plugins:confirm-consent", {
    pluginId: offer.pluginId,
    nonce: offer.nonce,
    approved,
    approvedHighRisk,
    unattended
  }),
  cancel: () => import_electron.ipcRenderer.invoke("plugins:cancel-consent")
} : {
  // Defensive no-op surface when there is no decodable offer: a malicious
  // or empty load cannot mint anything, and the page degrades gracefully.
  offer: null,
  confirm: async () => ({ ok: false }),
  cancel: async () => {
  }
};
import_electron.contextBridge.exposeInMainWorld("pluginConsent", bridge);
