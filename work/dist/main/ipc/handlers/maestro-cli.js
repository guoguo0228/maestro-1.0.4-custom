"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerMaestroCliHandlers = registerMaestroCliHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const LOG_CONTEXT = '[MaestroCLI]';
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
function registerMaestroCliHandlers(maestroCliManager) {
    electron_1.ipcMain.handle('maestroCli:checkStatus', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('checkStatus'), async () => maestroCliManager.checkStatus()));
    electron_1.ipcMain.handle('maestroCli:installOrUpdate', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('installOrUpdate'), async () => maestroCliManager.installOrUpdate()));
}
