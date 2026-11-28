"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NOTIFICATION_INBOX_ACTIONS = exports.NOTIFICATION_HISTORY_PERSISTENCE_ERROR = void 0;
/** Shared warning for failed history writes, including a clear that could not be saved. */
exports.NOTIFICATION_HISTORY_PERSISTENCE_ERROR = 'Notification history could not be saved. Changes may be lost after restart.';
/** Operations on the desktop client's notification history, shared across the CLI bridge. */
exports.NOTIFICATION_INBOX_ACTIONS = [
    'list',
    'open',
    'close',
    'read',
    'read-all',
    'clear',
    'dismiss',
    'activate',
    'link',
    'detail',
    'collapse',
];
