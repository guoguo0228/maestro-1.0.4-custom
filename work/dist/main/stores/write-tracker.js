"use strict";
/**
 * Internal store-write tracker.
 *
 * The settings file watcher exists to pick up EXTERNAL edits to
 * `maestro-settings.json` / `maestro-agent-configs.json` (maestro-cli, a text
 * editor, a file sync daemon). It cannot tell those apart from the app's own
 * writes on its own: both look like the same `fs.watch` event.
 *
 * Without that distinction every `settings:set` IPC call bounces back into the
 * renderer as an "external change" and triggers a full `loadAllSettings()`
 * reload. That reload is async (several IPC round trips), so anything the user
 * typed while it was in flight gets overwritten by the older on-disk snapshot -
 * the caret jumps to the end of the field and the last few characters vanish.
 * The Conductor Profile textarea (one write per keystroke) hit this constantly.
 *
 * So: stamp every write the app itself makes, and let the watcher ignore any
 * change that lands in the shadow of one.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.INTERNAL_WRITE_SHADOW_MS = void 0;
exports.markInternalWrite = markInternalWrite;
exports.hadRecentInternalWrite = hadRecentInternalWrite;
exports.resetInternalWriteTracking = resetInternalWriteTracking;
exports.trackStoreWrites = trackStoreWrites;
/** Store file name -> timestamp (ms) of the last write the app made itself. */
const lastInternalWriteAt = new Map();
/**
 * How long after one of our own writes a file change is still assumed to be
 * that write landing on disk. `fs.watch` delivers within a few ms; the margin
 * covers a slow atomic rename or a busy event loop.
 */
exports.INTERNAL_WRITE_SHADOW_MS = 500;
/** Record that the app just wrote `fileName` (e.g. `maestro-settings.json`). */
function markInternalWrite(fileName) {
    lastInternalWriteAt.set(fileName, Date.now());
}
/** True when the app wrote `fileName` within the last `withinMs` milliseconds. */
function hadRecentInternalWrite(fileName, withinMs = exports.INTERNAL_WRITE_SHADOW_MS) {
    const at = lastInternalWriteAt.get(fileName);
    return at !== undefined && Date.now() - at <= withinMs;
}
/** Test-only: forget every recorded write. */
function resetInternalWriteTracking() {
    lastInternalWriteAt.clear();
}
/** electron-store methods that end up writing the backing file. */
const MUTATORS = ['set', 'delete', 'clear', 'reset'];
/**
 * Patch a store instance so every mutation stamps `fileName`. Instrumenting the
 * store itself (rather than each of the ~20 call sites that write settings)
 * means new writers are covered automatically.
 *
 * The stamp is taken AFTER the underlying write returns, so it is never older
 * than the `fs.watch` event that write produces.
 */
function trackStoreWrites(store, fileName) {
    const target = store;
    for (const method of MUTATORS) {
        const original = target[method];
        if (typeof original !== 'function')
            continue;
        const wrapped = (...args) => {
            try {
                return original.apply(store, args);
            }
            finally {
                markInternalWrite(fileName);
            }
        };
        // Own property shadows the prototype method for this instance only.
        Object.defineProperty(store, method, {
            value: wrapped,
            writable: true,
            configurable: true,
        });
    }
    return store;
}
