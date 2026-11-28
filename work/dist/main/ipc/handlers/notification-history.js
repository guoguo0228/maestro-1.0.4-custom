"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerNotificationHistoryHandlers = registerNotificationHistoryHandlers;
/** Main owns notification mutations so independent windows cannot overwrite each other. */
const electron_1 = require("electron");
const electron_store_1 = __importDefault(require("electron-store"));
const path_1 = __importDefault(require("path"));
const notificationHistory_1 = require("../../../shared/notificationHistory");
const corrupt_store_recovery_1 = require("../../stores/corrupt-store-recovery");
const safe_send_1 = require("../../utils/safe-send");
const ipcHandler_1 = require("../../utils/ipcHandler");
/** Each IPC turn applies a delta synchronously and persists before broadcasting its revision. */
function registerNotificationHistoryHandlers() {
    const cwd = electron_1.app.getPath('userData');
    const store = new electron_store_1.default({
        name: 'maestro-notification-history',
        cwd,
        defaults: { records: [], legacyMigrationComplete: false },
        deserialize: (0, corrupt_store_recovery_1.createStoreDeserializer)(path_1.default.join(cwd, 'maestro-notification-history.json')),
    });
    const broadcast = (0, safe_send_1.createSafeSend)(() => electron_1.BrowserWindow.getAllWindows());
    let revision = 0;
    electron_1.ipcMain.handle('notification:changeHistory', (0, ipcHandler_1.createHandler)({ context: 'NotificationHistory', operation: 'change', logSuccess: false }, async (_event, change) => {
        if (!(0, notificationHistory_1.isNotificationHistoryChange)(change))
            throw new Error('Invalid notification history request');
        const effectiveChange = change.action === 'migrate' && store.get('legacyMigrationComplete')
            ? { action: 'migrate', records: [] }
            : change;
        const records = (0, notificationHistory_1.applyNotificationHistoryChange)((0, notificationHistory_1.parseNotificationHistory)(store.get('records')), effectiveChange);
        store.set({
            records,
            legacyMigrationComplete: store.get('legacyMigrationComplete') || change.action === 'migrate',
        });
        const snapshot = {
            success: true,
            records,
            revision: ++revision,
        };
        broadcast('notification:historyChanged', snapshot);
        return { ...snapshot };
    }));
}
