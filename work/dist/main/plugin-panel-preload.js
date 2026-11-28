"use strict";

// src/main/preload/plugin-panel.ts
var import_electron = require("electron");
window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (typeof data !== "object" || data === null) return;
  const msg = data;
  if (msg.type !== "maestro:invokeCommand") return;
  if (typeof msg.commandId !== "string") return;
  import_electron.ipcRenderer.sendToHost("maestro:invokeCommand", {
    commandId: msg.commandId,
    args: msg.args
  });
});
import_electron.ipcRenderer.on("maestro:panelData", (_event, data) => {
  window.postMessage({ type: "maestro:panelData", data }, "*");
});
