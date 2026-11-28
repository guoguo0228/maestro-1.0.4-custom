"use strict";
/**
 * Preload API for parquet previews
 *
 * Exposes window.maestro.parquet: open a file, query windows of rows, export
 * the matched set, close the handle.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createParquetApi = createParquetApi;
const electron_1 = require("electron");
function createParquetApi() {
    return {
        /**
         * Open a parquet file and read its schema. Returns a handle used by
         * every subsequent call. Reads only the footer, so the cost is
         * independent of file size.
         */
        open: (filePath, sshRemoteId) => electron_1.ipcRenderer.invoke('parquet:open', filePath, sshRemoteId),
        /**
         * Fetch one window of rows. A result with `complete: false` means the
         * scan hit its time budget mid-file: ask again to continue it.
         */
        query: (request) => electron_1.ipcRenderer.invoke('parquet:query', request),
        /** Write the current match set to a local file as CSV or JSON Lines. */
        export: (options) => electron_1.ipcRenderer.invoke('parquet:export', options),
        /** Release the file handle and its cached scan. */
        close: (handle) => electron_1.ipcRenderer.invoke('parquet:close', handle),
        /**
         * Subscribe to remote-copy progress, emitted only while `open()` is
         * pulling an SSH-backed file across. Returns an unsubscribe function.
         *
         * Fires with `done: true` exactly once per open, including for a file
         * already in the cache, so a listener always sees a terminal event and
         * never leaves a progress bar stuck on screen.
         */
        onFetchProgress: (callback) => {
            const listener = (_event, progress) => callback(progress);
            electron_1.ipcRenderer.on('parquet:fetchProgress', listener);
            return () => {
                electron_1.ipcRenderer.removeListener('parquet:fetchProgress', listener);
            };
        },
    };
}
