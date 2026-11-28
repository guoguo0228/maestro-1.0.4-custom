"use strict";
/**
 * Preload API for filesystem operations
 *
 * Provides the window.maestro.fs namespace for:
 * - Reading directories and files
 * - File stats and sizes
 * - Writing, renaming, and deleting files
 * - SSH remote support for all operations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFsApi = createFsApi;
const electron_1 = require("electron");
/**
 * Creates the filesystem API object for preload exposure
 */
function createFsApi() {
    return {
        /**
         * Get the user's home directory
         */
        homeDir: () => electron_1.ipcRenderer.invoke('fs:homeDir'),
        /**
         * Read directory contents
         */
        readDir: (dirPath, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:readDir', dirPath, sshRemoteId),
        /**
         * Enumerate a remote directory tree in a single SSH round-trip.
         * Returns flat lists of directory and file paths relative to `rootPath`.
         * SSH-only - local trees go through `readDirTree`.
         */
        listTreeRemote: (rootPath, sshRemoteId, options) => electron_1.ipcRenderer.invoke('fs:listTreeRemote', rootPath, sshRemoteId, options),
        /**
         * Read file contents.
         *
         * For SSH remote files, pass `requestId` to make the read cancellable -
         * call `cancelReadFile(requestId)` to abort the underlying ssh+cat process.
         * Cancelled reads resolve to null.
         */
        readFile: (filePath, sshRemoteId, requestId) => electron_1.ipcRenderer.invoke('fs:readFile', filePath, sshRemoteId, requestId),
        /**
         * Cancel an in-flight remote `readFile` by requestId. No-op if unknown.
         */
        cancelReadFile: (requestId) => electron_1.ipcRenderer.invoke('fs:cancelReadFile', requestId),
        /**
         * Download a remote SSH file to the local disk (binary-safe). Omit
         * `localDestPath` to write to a temp dir (e.g. to then open in the default
         * app); pass a path for a user-chosen save location. Resolves with the
         * absolute path the file was written to.
         */
        downloadRemoteFile: (remotePath, sshRemoteId, localDestPath) => electron_1.ipcRenderer.invoke('fs:downloadRemoteFile', remotePath, sshRemoteId, localDestPath),
        /**
         * Write file contents
         */
        writeFile: (filePath, content, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:writeFile', filePath, content, sshRemoteId),
        /**
         * Write a base64 data URL (e.g. `data:image/png;base64,...`) to disk as
         * raw binary. Use this for images/binary payloads; `writeFile` encodes
         * content as UTF-8 and would corrupt binary data.
         */
        writeImageFile: (filePath, dataUrl, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:writeImageFile', filePath, dataUrl, sshRemoteId),
        /**
         * Create a directory (recursive)
         */
        mkdir: (dirPath, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:mkdir', dirPath, sshRemoteId),
        /**
         * Get file/directory stats. Resolves to null when the path does not exist.
         */
        stat: (filePath, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:stat', filePath, sshRemoteId),
        /**
         * Walk a local directory tree in a single round-trip.
         *
         * Prefer this over recursing with {@link readDir} from the renderer: a
         * per-directory walk costs one IPC round-trip per folder, and on a large
         * tree those round-trips - not the disk - are the entire load time.
         * SSH trees use `listTreeRemote` instead.
         */
        readDirTree: (dirPath, options) => electron_1.ipcRenderer.invoke('fs:readDirTree', dirPath, options),
        /**
         * Get directory size information
         */
        directorySize: (dirPath, sshRemoteId, ignorePatterns, honorGitignore) => electron_1.ipcRenderer.invoke('fs:directorySize', dirPath, sshRemoteId, ignorePatterns, honorGitignore),
        /**
         * Fetch an image from URL and return as base64
         */
        fetchImageAsBase64: (url) => electron_1.ipcRenderer.invoke('fs:fetchImageAsBase64', url),
        /**
         * Rename a file or directory
         */
        rename: (oldPath, newPath, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:rename', oldPath, newPath, sshRemoteId),
        /**
         * Delete a file or directory
         */
        delete: (targetPath, options) => electron_1.ipcRenderer.invoke('fs:delete', targetPath, options),
        /**
         * Delete a batch of files/directories in a single IPC call.
         *
         * Prefer this over looping `delete` for a multi-selection: one round
         * trip instead of N, deletes overlapped locally, and collapsed into a
         * single remote `rm` over SSH.
         *
         * Resolves with one entry per input path (in input order) rather than
         * rejecting on the first failure, so a partially-successful batch still
         * reports exactly which paths survived.
         */
        deleteMany: (targetPaths, options) => electron_1.ipcRenderer.invoke('fs:deleteMany', targetPaths, options),
        /**
         * Zip a folder into a `.zip` written beside it in its parent directory.
         * The archive is named after the folder, falling back to `name-1.zip`,
         * `name-2.zip`, ... when that name is taken. Resolves with the absolute
         * path and the file name of the archive that was created.
         */
        compressFolder: (folderPath, options) => electron_1.ipcRenderer.invoke('fs:compressFolder', folderPath, options),
        /**
         * Count files and folders in a directory
         */
        countItems: (dirPath, sshRemoteId) => electron_1.ipcRenderer.invoke('fs:countItems', dirPath, sshRemoteId),
        /**
         * Copy a file or folder from an arbitrary source path into a destination
         * path. Used by drag-and-drop import of OS files into the file tree. The
         * source is always a local OS path; pass `sshRemoteId` to upload it to a
         * remote host (the file panel is showing a remote session). Pass
         * `overwrite: true` to replace an existing destination.
         */
        copyPath: (sourcePath, destPath, options) => electron_1.ipcRenderer.invoke('fs:copyPath', sourcePath, destPath, options),
        /**
         * Start an OS-level file drag-out (drag a file from the file panel to
         * Finder/Explorer). `paths` are absolute LOCAL paths that must exist on
         * disk - for remote files the caller downloads to a temp file first and
         * passes that. Fire-and-forget: it hooks into the live drag gesture via
         * Electron's `startDrag`, so it must be invoked from the row's `dragstart`.
         */
        startDragOut: (paths) => {
            electron_1.ipcRenderer.send('fs:startDragOut', paths);
        },
        /**
         * Resolve the absolute filesystem path of a dropped/selected `File`.
         * Electron removed the non-standard `File.path` property; `webUtils`
         * is the supported replacement and must be called from the preload
         * context. Returns an empty string for files with no backing path
         * (e.g. synthesized File objects).
         */
        getPathForFile: (file) => {
            try {
                return electron_1.webUtils.getPathForFile(file);
            }
            catch {
                return '';
            }
        },
    };
}
