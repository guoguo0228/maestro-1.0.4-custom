"use strict";
/**
 * toastClickAction - the canonical "what happens when a toast is clicked" type.
 *
 * A toast can be fired from the renderer, from Cue in the main process, from
 * the CLI over the WebSocket bridge, or from the web interface. Only the first
 * of those can attach a function callback, so every other producer describes
 * the click intent as DATA and the renderer dispatches on `kind`.
 *
 * This shape used to be copy-pasted in five places (notificationStore,
 * web-server/types, preload/process, global.d.ts, cue-notify-bridge), which
 * meant adding a kind meant finding all five. It lives here now; those modules
 * alias this type. The renderer's dispatcher is
 * `renderer/services/toastClickActions.ts` - keep the two in step when adding
 * a kind, and extend `parseToastClickAction()` below so external callers get a
 * clear error instead of a toast that silently does nothing when clicked.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TOAST_CLICK_ACTION_KINDS = void 0;
exports.parseToastClickAction = parseToastClickAction;
/** Every valid `kind`, for validation messages and CLI help. */
exports.TOAST_CLICK_ACTION_KINDS = [
    'jump-session',
    'open-file',
    'open-terminal',
    'open-browser',
    'open-url',
];
/** Read a non-empty string field, or undefined when absent/blank/not a string. */
function str(raw, key) {
    const value = raw[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
/**
 * Validate an untrusted click-action payload (CLI / web / plugin).
 *
 * Returns `{}` when `raw` is absent (no click action is a valid toast),
 * `{ action }` on success, and `{ error }` with a human-readable reason when
 * the shape is wrong. Callers surface the error rather than dropping it, so a
 * malformed action never becomes a toast whose click does nothing.
 */
function parseToastClickAction(raw) {
    if (raw === undefined || raw === null)
        return {};
    if (typeof raw !== 'object')
        return { error: 'clickAction must be an object' };
    const obj = raw;
    const kind = obj.kind;
    switch (kind) {
        case 'jump-session': {
            const sessionId = str(obj, 'sessionId');
            if (!sessionId)
                return { error: "clickAction kind 'jump-session' requires sessionId" };
            return { action: { kind, sessionId, tabId: str(obj, 'tabId') } };
        }
        case 'open-file': {
            const sessionId = str(obj, 'sessionId');
            if (!sessionId)
                return { error: "clickAction kind 'open-file' requires sessionId" };
            const path = str(obj, 'path');
            if (!path)
                return { error: "clickAction kind 'open-file' requires path" };
            return { action: { kind, sessionId, path } };
        }
        case 'open-terminal': {
            const sessionId = str(obj, 'sessionId');
            if (!sessionId)
                return { error: "clickAction kind 'open-terminal' requires sessionId" };
            return { action: { kind, sessionId, tabRef: str(obj, 'tabRef') } };
        }
        case 'open-browser': {
            const sessionId = str(obj, 'sessionId');
            if (!sessionId)
                return { error: "clickAction kind 'open-browser' requires sessionId" };
            const tabId = str(obj, 'tabId');
            const url = str(obj, 'url');
            if (!tabId && !url) {
                return { error: "clickAction kind 'open-browser' requires tabId or url" };
            }
            return { action: { kind, sessionId, tabId, url } };
        }
        case 'open-url': {
            const url = str(obj, 'url');
            if (!url)
                return { error: "clickAction kind 'open-url' requires url" };
            return { action: { kind, url } };
        }
        default:
            return {
                error: `Invalid clickAction kind: ${String(kind)}. Must be one of: ${exports.TOAST_CLICK_ACTION_KINDS.join(', ')}`,
            };
    }
}
