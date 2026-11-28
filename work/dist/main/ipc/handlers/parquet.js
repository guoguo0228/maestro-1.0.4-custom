"use strict";
/**
 * Parquet IPC Handlers
 *
 * The renderer's whole view of a parquet file goes through these four calls.
 * Nothing here streams bytes: `open` returns a schema summary, `query` returns
 * the window of rows being displayed, and the file stays behind an open
 * descriptor in this process.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerParquetHandlers = registerParquetHandlers;
const electron_1 = require("electron");
const parquet_file_1 = require("../../parquet/parquet-file");
const parquet_query_1 = require("../../parquet/parquet-query");
const safe_send_1 = require("../../utils/safe-send");
function registerParquetHandlers() {
    // Open a parquet file and read its footer. Cheap even for multi-GB files:
    // the footer is a few kilobytes and no data page is touched.
    //
    // The exception is a file on an SSH remote, which has to be copied across
    // first because there is no byte-range channel over an SSH shell. That copy
    // is the only slow part of opening anything, so it reports progress back to
    // the sender on `parquet:fetchProgress`. Progress goes to the WebContents
    // that asked rather than to every window: two windows can have different
    // files open, and a broadcast would make each of them render the other's
    // progress bar. A web-desktop client has no WebContents of its own, so for
    // it `sendToInvoker` falls back to the bridge fan-out.
    electron_1.ipcMain.handle('parquet:open', async (event, filePath, sshRemoteId) => (0, parquet_file_1.openParquetFile)(filePath, sshRemoteId, (progress) => (0, safe_send_1.sendToInvoker)(event, 'parquet:fetchProgress', progress)));
    // Read one window of rows. See src/main/parquet/parquet-query.ts for the
    // pruning, projection, and resumable-scan behaviour behind this.
    electron_1.ipcMain.handle('parquet:query', async (_event, request) => (0, parquet_query_1.queryParquet)(request));
    // Write the current match set to disk.
    electron_1.ipcMain.handle('parquet:export', async (_event, options) => (0, parquet_query_1.exportParquetMatches)(options));
    // Release the descriptor and the cached scan. Called when the tab closes;
    // idle handles are also reaped, so a missed close leaks nothing permanent.
    electron_1.ipcMain.handle('parquet:close', async (_event, handle) => (0, parquet_file_1.closeParquetFile)(handle));
}
