"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NOTIFICATION_HISTORY_STORAGE_KEY = exports.NOTIFICATION_HISTORY_LIMIT = void 0;
exports.parseNotificationHistory = parseNotificationHistory;
exports.applyNotificationHistoryChange = applyNotificationHistoryChange;
exports.isNotificationHistoryChange = isNotificationHistoryChange;
const toastClickAction_1 = require("./toastClickAction");
exports.NOTIFICATION_HISTORY_LIMIT = 200;
exports.NOTIFICATION_HISTORY_STORAGE_KEY = 'maestro.notificationHistory';
/** Validate durable records and normalize actions before replaying them. */
function isNotificationRecord(value) {
    if (!value || typeof value !== 'object')
        return false;
    const v = value;
    return (typeof v.id === 'string' &&
        typeof v.title === 'string' &&
        typeof v.message === 'string' &&
        typeof v.timestamp === 'number' &&
        Number.isFinite(v.timestamp) &&
        ['green', 'yellow', 'orange', 'red', 'theme'].includes(v.color) &&
        ['success', 'info', 'warning', 'error'].includes(v.type) &&
        ['sessionId', 'tabId', 'actionUrl', 'actionLabel', 'group', 'project', 'tabName'].every((key) => v[key] === undefined || typeof v[key] === 'string') &&
        v.onClick === undefined &&
        !(0, toastClickAction_1.parseToastClickAction)(v.clickAction).error &&
        typeof v.read === 'boolean');
}
/** Read only valid, bounded records, newest first. */
function parseNotificationHistory(value) {
    if (!Array.isArray(value))
        return [];
    return value
        .filter(isNotificationRecord)
        .slice(0, exports.NOTIFICATION_HISTORY_LIMIT)
        .map((record) => ({
        ...record,
        clickAction: (0, toastClickAction_1.parseToastClickAction)(record.clickAction).action,
    }));
}
/** Apply one mutation to the authoritative state, never a client's stale full array. */
function applyNotificationHistoryChange(records, change) {
    switch (change.action) {
        case 'clear':
            return [];
        case 'read': {
            const ids = change.ids ? new Set(change.ids) : null;
            return records.map((record) => !record.read && (!ids || ids.has(record.id)) ? { ...record, read: true } : record);
        }
        case 'append':
            return [
                { ...change.record, read: false },
                ...records.filter((n) => n.id !== change.record.id),
            ].slice(0, exports.NOTIFICATION_HISTORY_LIMIT);
        case 'migrate': {
            const existing = new Set(records.map((n) => n.id));
            return [...records, ...change.records.filter((n) => !existing.has(n.id))]
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, exports.NOTIFICATION_HISTORY_LIMIT);
        }
    }
}
/** Validate mutations at the IPC boundary before touching durable state. */
function isNotificationHistoryChange(value) {
    if (!value || typeof value !== 'object')
        return false;
    const v = value;
    switch (v.action) {
        case 'clear':
            return true;
        case 'read':
            return (v.ids === undefined ||
                (Array.isArray(v.ids) &&
                    v.ids.length <= exports.NOTIFICATION_HISTORY_LIMIT &&
                    v.ids.every((id) => typeof id === 'string')));
        case 'append':
            return isNotificationRecord(v.record);
        case 'migrate':
            return (Array.isArray(v.records) &&
                v.records.length <= exports.NOTIFICATION_HISTORY_LIMIT &&
                v.records.every(isNotificationRecord));
        default:
            return false;
    }
}
