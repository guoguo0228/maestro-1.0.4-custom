"use strict";
/**
 * Web Login account management IPC.
 *
 * These six channels are the ONLY way an account is created, renamed, reset,
 * disabled or deleted. They are DESKTOP-ONLY by construction: the web-desktop
 * bridge refuses every `webLogin:*` channel (`BRIDGE_DENIED_CHANNELS`), so a
 * logged-in browser can never mint itself another account, hand itself a new
 * password, or remove the account it is signed in as. The desktop is the
 * administrator and there is no second administrator.
 *
 * Every verb is a thin pass-through to `WebUserStore`, which owns the
 * validation and throws with a user-facing message. `withIpcErrorLogging`
 * re-throws rather than swallowing, so the renderer's inline error text is the
 * store's own sentence and a genuine fault still reaches Sentry.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerWebLoginHandlers = registerWebLoginHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const web_user_store_1 = require("../../web-server/auth/web-user-store");
const LOG_CONTEXT = '[WebLogin]';
function handlerOpts(operation) {
    return { context: LOG_CONTEXT, operation };
}
/** Register the `webLogin:*` account-management channels. */
function registerWebLoginHandlers() {
    electron_1.ipcMain.handle('webLogin:listUsers', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('listUsers'), async () => {
        return (0, web_user_store_1.getWebUserStore)().listUsers();
    }));
    electron_1.ipcMain.handle('webLogin:createUser', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('createUser'), async (input) => {
        return (0, web_user_store_1.getWebUserStore)().createUser(input);
    }));
    electron_1.ipcMain.handle('webLogin:setPassword', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setPassword'), async (id, password) => {
        await (0, web_user_store_1.getWebUserStore)().setPassword(id, password);
    }));
    electron_1.ipcMain.handle('webLogin:setDisplayName', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setDisplayName'), async (id, displayName) => {
        return (0, web_user_store_1.getWebUserStore)().setDisplayName(id, displayName);
    }));
    electron_1.ipcMain.handle('webLogin:setDisabled', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setDisabled'), async (id, disabled) => {
        return (0, web_user_store_1.getWebUserStore)().setDisabled(id, disabled);
    }));
    electron_1.ipcMain.handle('webLogin:deleteUser', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('deleteUser'), async (id) => {
        await (0, web_user_store_1.getWebUserStore)().deleteUser(id);
    }));
}
