"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMaestroCliApi = createMaestroCliApi;
const electron_1 = require("electron");
function createMaestroCliApi() {
    return {
        checkStatus: () => electron_1.ipcRenderer.invoke('maestroCli:checkStatus'),
        installOrUpdate: () => electron_1.ipcRenderer.invoke('maestroCli:installOrUpdate'),
    };
}
