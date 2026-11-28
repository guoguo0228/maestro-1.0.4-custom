"use strict";
/**
 * Toast duration semantics - one number decides both whether in-app toasts
 * appear at all and how long they stay.
 *
 * `-1` means toasts are off (every notification still lands in the
 * notification center), `0` means they stay until dismissed, and any positive
 * value is seconds on screen. Kept in shared/ so the notification store, the
 * Settings panel, the bell popover, and the command palette all read the same
 * sentinel instead of each hard-coding `-1`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.areToastsEnabled = exports.DEFAULT_TOAST_DURATION = exports.TOAST_DURATION_OFF = void 0;
exports.resolveEnabledToastDuration = resolveEnabledToastDuration;
/** Sentinel `toastDuration` value that hides in-app floating toasts. */
exports.TOAST_DURATION_OFF = -1;
/** Factory default `toastDuration`, in seconds. */
exports.DEFAULT_TOAST_DURATION = 20;
/** Whether a `toastDuration` value lets in-app toasts render. */
const areToastsEnabled = (duration) => duration !== exports.TOAST_DURATION_OFF;
exports.areToastsEnabled = areToastsEnabled;
/**
 * The duration to restore when toasts are switched back on. The duration the
 * user had before switching them off wins, so a toggle never silently resets a
 * hand-picked 5s or "Never" to the factory default. Anything unusable (missing,
 * or itself the off sentinel) falls back to the default.
 */
function resolveEnabledToastDuration(previous) {
    return typeof previous === 'number' && Number.isFinite(previous) && previous >= 0
        ? previous
        : exports.DEFAULT_TOAST_DURATION;
}
