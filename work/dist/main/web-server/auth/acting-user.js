"use strict";
/**
 * Acting user - who a main-process call is running on behalf of.
 *
 * A bridge.invoke from a logged-in browser reaches an `ipcMain` handler with
 * the same shared FAKE_EVENT every other bridge call uses, and most handlers
 * strip the event anyway (`withIpcErrorLogging`), so nothing in a handler's
 * arguments says which account asked. Rather than threading a user through
 * hundreds of handler signatures, the bridge wraps each dispatch in an
 * AsyncLocalStorage context and anything main-side that needs the answer asks
 * {@link getActingUser}. Electron renderer calls run outside any context and
 * read `undefined`, which means "the desktop".
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.runAsActingUser = runAsActingUser;
exports.getActingUser = getActingUser;
const node_async_hooks_1 = require("node:async_hooks");
const storage = new node_async_hooks_1.AsyncLocalStorage();
/** Run `fn` with `user` as the acting user for every await inside it. */
function runAsActingUser(user, fn) {
    return storage.run(user, fn);
}
/** The account the current call is acting as, or `undefined` for the desktop. */
function getActingUser() {
    return storage.getStore();
}
