"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAutorunHandlers = registerAutorunHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const chokidar_1 = __importDefault(require("chokidar"));
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const dirent_utils_1 = require("../../utils/dirent-utils");
const watcher_ignore_1 = require("../../utils/watcher-ignore");
const globUtils_1 = require("../../../shared/globUtils");
const safe_send_1 = require("../../utils/safe-send");
const sentry_1 = require("../../utils/sentry");
const remote_fs_1 = require("../../utils/remote-fs");
const maestro_paths_1 = require("../../../shared/maestro-paths");
const LOG_CONTEXT = '[AutoRun]';
/**
 * Depth cap for the remote Auto Run folder scan (`find -maxdepth`).
 *
 * The local scan is unbounded; a remote `find` needs some ceiling, and this one
 * is set far past any real playbook layout (documents live one or two folders
 * deep) so it only ever fires on a pathological tree.
 */
const REMOTE_SCAN_MAX_DEPTH = 20;
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Get SSH remote configuration by ID from the settings store.
 * Returns undefined if not found or store not provided.
 */
function getSshRemoteById(store, sshRemoteId) {
    if (!store) {
        logger_1.logger.warn(`${LOG_CONTEXT} Settings store not available for SSH remote lookup`, LOG_CONTEXT);
        return undefined;
    }
    const sshRemotes = store.get('sshRemotes', []);
    return sshRemotes.find((r) => r.id === sshRemoteId);
}
// State managed by this module
const autoRunWatchers = new Map();
const autoRunWatchPending = new Map();
const clearPendingChangesForFolder = (folderPath) => {
    const pending = autoRunWatchPending.get(folderPath);
    if (!pending)
        return;
    clearTimeout(pending.timer);
    autoRunWatchPending.delete(folderPath);
};
// Playbook STATUS.json watchers, keyed by project path. A running playbook can
// write .maestro/STATUS.json to surface live progress; we watch the file and
// push each parsed update to the renderer. Cleaned up on unwatch, and on quit.
//
// Reference-counted by subscriber, because several agents can run Auto Run
// against the SAME project at once. With one watcher per path and no count, the
// second agent's watch closed and replaced the first agent's watcher, and then
// the first agent finishing unwatched the path out from under the second - which
// kept running with a silently dead status panel.
const statusWatchers = new Map();
// Per-project debounce timer so a burst of writes coalesces into one read.
const statusWatchDebounceTimers = new Map();
/**
 * Recursively scan directory for markdown files
 */
async function resolveLocalEntryType(dirPath, entry) {
    let isDirectory = entry.isDirectory();
    let isFile = entry.isFile();
    const isSymlink = typeof entry.isSymbolicLink === 'function' ? entry.isSymbolicLink() : false;
    if (isSymlink) {
        try {
            const stats = await promises_1.default.stat(path_1.default.join(dirPath, entry.name));
            isDirectory = stats.isDirectory();
            isFile = stats.isFile();
        }
        catch {
            isDirectory = false;
            isFile = false;
        }
    }
    return { isDirectory, isFile, isSymlink };
}
/**
 * Folder names an Auto Run scan and watcher never descend into: the same
 * dependency and cache trees the Files panel skips. Nothing in them is a
 * playbook, and an Auto Run folder that holds a project checkout would
 * otherwise walk and watch every `node_modules` entry on the main thread.
 */
const AUTO_RUN_SKIPPED_DIR_NAMES = new Set(globUtils_1.LOCAL_IGNORE_DEFAULTS.map((name) => name.toLowerCase()));
/** Whether a local scan skips this directory entry: dotfiles and the trees above. */
function isSkippedAutoRunEntry(name) {
    return name.startsWith('.') || AUTO_RUN_SKIPPED_DIR_NAMES.has(name.toLowerCase());
}
async function scanDirectory(dirPath, relativePath = '', visitedRealPaths = new Set()) {
    const realPath = typeof promises_1.default.realpath === 'function'
        ? await promises_1.default.realpath(dirPath).catch(() => path_1.default.resolve(dirPath))
        : path_1.default.resolve(dirPath);
    if (visitedRealPaths.has(realPath)) {
        return [];
    }
    visitedRealPaths.add(realPath);
    const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
    const nodes = [];
    // Resolve symlinks so symlinked folders/files are classified by target type.
    // Broken symlinks are skipped (they can't contribute .md files).
    const resolvedEntries = await Promise.all(entries
        .filter((entry) => !isSkippedAutoRunEntry(entry.name))
        .map(async (entry) => ({
        entry,
        ...(await resolveLocalEntryType(dirPath, entry)),
    })));
    // Sort entries: folders first, then files, both alphabetically
    const sortedEntries = resolvedEntries.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory)
            return -1;
        if (!a.isDirectory && b.isDirectory)
            return 1;
        return a.entry.name.toLowerCase().localeCompare(b.entry.name.toLowerCase());
    });
    for (const { entry, isDirectory, isFile } of sortedEntries) {
        const entryRelativePath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        if (isDirectory) {
            // Recursively scan subdirectory
            const children = await scanDirectory(path_1.default.join(dirPath, entry.name), entryRelativePath, visitedRealPaths);
            // Only include folders that contain .md files (directly or in subfolders)
            if (children.length > 0) {
                nodes.push({
                    name: entry.name,
                    type: 'folder',
                    path: entryRelativePath,
                    children,
                });
            }
        }
        else if (isFile && entry.name.toLowerCase().endsWith('.md')) {
            // Add .md file (without extension in name, but keep in path)
            nodes.push({
                name: entry.name.slice(0, -3),
                type: 'file',
                path: entryRelativePath.slice(0, -3), // Remove .md from path too
            });
        }
    }
    return nodes;
}
/**
 * Build the Auto Run document tree from a flat list of markdown paths relative
 * to the Auto Run folder.
 *
 * Mirrors {@link scanDirectory}'s output: folders appear only when they hold a
 * document (directly or deeper), file nodes drop the `.md` from both name and
 * path, and siblings sort folders-first then case-insensitively by name.
 */
function buildTreeFromMarkdownPaths(relativePaths) {
    const root = [];
    const folders = new Map();
    // Folder node for `relativePath`, creating it (and its ancestors) on first use.
    const folderAt = (relativePath) => {
        if (!relativePath)
            return root;
        const existing = folders.get(relativePath);
        if (existing?.children)
            return existing.children;
        const cut = relativePath.lastIndexOf('/');
        const parent = cut >= 0 ? folderAt(relativePath.slice(0, cut)) : root;
        const node = {
            name: cut >= 0 ? relativePath.slice(cut + 1) : relativePath,
            type: 'folder',
            path: relativePath,
            children: [],
        };
        folders.set(relativePath, node);
        parent.push(node);
        return node.children;
    };
    for (const relativePath of relativePaths) {
        const cut = relativePath.lastIndexOf('/');
        const siblings = folderAt(cut >= 0 ? relativePath.slice(0, cut) : '');
        const name = cut >= 0 ? relativePath.slice(cut + 1) : relativePath;
        siblings.push({
            name: name.slice(0, -3),
            type: 'file',
            path: relativePath.slice(0, -3),
        });
    }
    const sortNodes = (nodes) => {
        nodes.sort((a, b) => {
            if (a.type === 'folder' && b.type !== 'folder')
                return -1;
            if (a.type !== 'folder' && b.type === 'folder')
                return 1;
            return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        });
        for (const node of nodes)
            if (node.children)
                sortNodes(node.children);
        return nodes;
    };
    return sortNodes(root);
}
/**
 * Scan a remote Auto Run folder for markdown files in ONE SSH round-trip.
 *
 * This used to walk the tree directory by directory, which cost one `ls` per
 * folder: a playbooks folder with a few hundred working subdirectories took
 * minutes and blew past every caller's timeout, so the renderer's document list
 * stayed empty and every feature keyed off it (the Auto Run panel, the Files
 * panel's "Stage for Auto Run" entry) silently disappeared. `listTreeRemote`
 * answers the same question with a single bundled `find`, which is what the
 * file explorer already uses for remote trees.
 *
 * Symlinked directories are now followed (find -L, with its own loop
 * detection) rather than skipped, matching the local scan.
 */
async function scanDirectoryRemote(dirPath, sshRemote) {
    const result = await (0, remote_fs_1.listTreeRemote)(dirPath, {
        maxDepth: REMOTE_SCAN_MAX_DEPTH,
        // `find -name '.*' -prune` drops dot-directories and dot-files in one
        // clause; the dependency trees ride the same prune. Together they match
        // the local scan's `isSkippedAutoRunEntry`.
        ignorePatterns: ['.*', ...globUtils_1.LOCAL_IGNORE_DEFAULTS],
    }, sshRemote);
    if (!result.success || !result.data) {
        logger_1.logger.warn(`${LOG_CONTEXT} Failed to scan remote directory: ${result.error}`, LOG_CONTEXT);
        return [];
    }
    const markdownPaths = result.data.files.filter((file) => file.toLowerCase().endsWith('.md'));
    return buildTreeFromMarkdownPaths(markdownPaths);
}
/**
 * Flatten tree structure to flat list of paths.
 *
 * Note: This is intentionally NOT using shared/treeUtils.getAllFilePaths because:
 * - autorun.ts TreeNode has a pre-computed `path` property from scanDirectory
 * - shared TreeNode builds paths on-the-fly from `name` properties
 * The shared utility would re-construct paths we already have, duplicating work.
 *
 * @internal
 */
function flattenTree(nodes) {
    const files = [];
    for (const node of nodes) {
        if (node.type === 'file') {
            files.push(node.path);
        }
        else if (node.children) {
            files.push(...flattenTree(node.children));
        }
    }
    return files;
}
/**
 * Validate path is within allowed folder (prevent directory traversal)
 */
function validatePathWithinFolder(filePath, folderPath) {
    const resolvedPath = path_1.default.resolve(filePath);
    const resolvedFolder = path_1.default.resolve(folderPath);
    return resolvedPath.startsWith(resolvedFolder + path_1.default.sep) || resolvedPath === resolvedFolder;
}
/**
 * Recursively check if a directory contains any markdown files.
 * Optimized to return early as soon as one .md file is found.
 */
async function checkForMarkdownFiles(dirPath, visitedRealPaths = new Set()) {
    const realPath = typeof promises_1.default.realpath === 'function'
        ? await promises_1.default.realpath(dirPath).catch(() => path_1.default.resolve(dirPath))
        : path_1.default.resolve(dirPath);
    if (visitedRealPaths.has(realPath)) {
        return false;
    }
    visitedRealPaths.add(realPath);
    const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
        // Skip hidden files/folders and dependency trees
        if (isSkippedAutoRunEntry(entry.name)) {
            continue;
        }
        const fullPath = path_1.default.join(dirPath, entry.name);
        const resolved = await (0, dirent_utils_1.resolveDirentType)(entry, fullPath);
        if (resolved.isFile && entry.name.toLowerCase().endsWith('.md')) {
            // Found a markdown file - return immediately
            return true;
        }
        if (resolved.isDirectory) {
            // Recursively check subdirectory (follows symlinked folders)
            const hasFiles = await checkForMarkdownFiles(fullPath, visitedRealPaths);
            if (hasFiles) {
                return true;
            }
        }
    }
    return false;
}
/**
 * Register all Auto Run-related IPC handlers.
 *
 * These handlers provide Auto Run document operations:
 * - Document listing with tree structure
 * - Document read/write operations
 * - Image management (save, delete, list)
 * - Folder watching for external changes
 * - Folder deletion (wizard "start fresh" feature)
 *
 * SSH remote support: Handlers accept optional sshRemoteId parameter for remote file operations.
 */
function registerAutorunHandlers(deps) {
    const { getMainWindow, app, settingsStore } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    // List markdown files in a directory for Auto Run (with recursive subfolder support)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:listDocs', (0, ipcHandler_1.createIpcHandler)(handlerOpts('listDocs'), async (folderPath, sshRemoteId) => {
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${LOG_CONTEXT} listDocs via SSH: ${folderPath}`, LOG_CONTEXT);
            const tree = await scanDirectoryRemote(folderPath, sshConfig);
            const files = flattenTree(tree);
            logger_1.logger.info(`Listed ${files.length} remote markdown files in ${folderPath} (with subfolders)`, LOG_CONTEXT);
            return { files, tree };
        }
        // Local: Validate the folder path exists
        const folderStat = await promises_1.default.stat(folderPath);
        if (!folderStat.isDirectory()) {
            throw new Error('Path is not a directory');
        }
        const tree = await scanDirectory(folderPath);
        const files = flattenTree(tree);
        logger_1.logger.info(`Listed ${files.length} markdown files in ${folderPath} (with subfolders)`, LOG_CONTEXT);
        return { files, tree };
    }));
    // Quick check if Auto Run Docs folder exists and contains any .md files
    electron_1.ipcMain.handle('autorun:hasDocuments', (0, ipcHandler_1.createIpcHandler)(handlerOpts('hasDocuments', false), async (folderPath) => {
        try {
            // First check if the folder exists
            const folderStat = await promises_1.default.stat(folderPath);
            if (!folderStat.isDirectory()) {
                return { hasDocuments: false };
            }
            // Check for any .md files (recursively, but stop early once we find one)
            const hasMarkdownFiles = await checkForMarkdownFiles(folderPath);
            return { hasDocuments: hasMarkdownFiles };
        }
        catch {
            // Folder doesn't exist or other error - no documents
            return { hasDocuments: false };
        }
    }));
    // Read a markdown document for Auto Run (supports subdirectories)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:readDoc', (0, ipcHandler_1.createIpcHandler)(handlerOpts('readDoc'), async (folderPath, filename, sshRemoteId) => {
        // Reject obvious traversal attempts
        if (filename.includes('..')) {
            throw new Error('Invalid filename');
        }
        // Ensure filename has .md extension
        const fullFilename = filename.endsWith('.md') ? filename : `${filename}.md`;
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote path (use forward slashes)
            const remotePath = `${folderPath}/${fullFilename}`;
            logger_1.logger.debug(`${LOG_CONTEXT} readDoc via SSH: ${remotePath}`, LOG_CONTEXT);
            const result = await (0, remote_fs_1.readFileRemote)(remotePath, sshConfig);
            if (!result.success || result.data === undefined) {
                throw new Error(result.error || 'Failed to read remote file');
            }
            logger_1.logger.info(`Read remote Auto Run doc: ${fullFilename}`, LOG_CONTEXT);
            return { content: result.data };
        }
        // Local: Validate and read
        const filePath = path_1.default.join(folderPath, fullFilename);
        // Validate the file is within the folder path (prevent traversal)
        if (!validatePathWithinFolder(filePath, folderPath)) {
            throw new Error('Invalid file path');
        }
        // Check if file exists - return empty content instead of throwing,
        // since missing files are expected (deleted, renamed, stale references)
        try {
            await promises_1.default.access(filePath);
        }
        catch {
            return { content: '', notFound: true };
        }
        // Read the file
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        logger_1.logger.info(`Read Auto Run doc: ${fullFilename}`, LOG_CONTEXT);
        return { content };
    }));
    // Write a markdown document for Auto Run (supports subdirectories)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:writeDoc', (0, ipcHandler_1.createIpcHandler)(handlerOpts('writeDoc'), async (folderPath, filename, content, sshRemoteId) => {
        // Decode any URL-encoded characters to catch encoded traversal attempts
        let decodedFilename;
        try {
            decodedFilename = decodeURIComponent(filename);
        }
        catch {
            decodedFilename = filename;
        }
        // Reject obvious traversal attempts (check both original and decoded)
        if (filename.includes('..') || decodedFilename.includes('..')) {
            throw new Error('Invalid filename');
        }
        // Ensure filename has .md extension
        const fullFilename = filename.endsWith('.md') ? filename : `${filename}.md`;
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote path (use forward slashes)
            const remotePath = `${folderPath}/${fullFilename}`;
            // Ensure parent directory exists on remote
            const remoteParentDir = remotePath.substring(0, remotePath.lastIndexOf('/'));
            if (remoteParentDir && remoteParentDir !== folderPath) {
                const parentExists = await (0, remote_fs_1.existsRemote)(remoteParentDir, sshConfig);
                if (!parentExists.success || !parentExists.data) {
                    const mkdirResult = await (0, remote_fs_1.mkdirRemote)(remoteParentDir, sshConfig, true);
                    if (!mkdirResult.success) {
                        throw new Error(mkdirResult.error || 'Failed to create remote parent directory');
                    }
                }
            }
            logger_1.logger.debug(`${LOG_CONTEXT} writeDoc via SSH: ${remotePath}`, LOG_CONTEXT);
            const result = await (0, remote_fs_1.writeFileRemote)(remotePath, content, sshConfig);
            if (!result.success) {
                throw new Error(result.error || 'Failed to write remote file');
            }
            logger_1.logger.info(`Wrote remote Auto Run doc: ${fullFilename}`, LOG_CONTEXT);
            return {};
        }
        // Local: Validate and write
        const filePath = path_1.default.join(folderPath, fullFilename);
        // Validate the file is within the folder path (prevent traversal)
        if (!validatePathWithinFolder(filePath, folderPath)) {
            throw new Error('Invalid file path');
        }
        // Ensure the parent directory exists (create if needed for subdirectories)
        const parentDir = path_1.default.dirname(filePath);
        try {
            await promises_1.default.access(parentDir);
        }
        catch {
            // Parent dir doesn't exist - create it if it's within folderPath
            const resolvedParent = path_1.default.resolve(parentDir);
            const resolvedFolder = path_1.default.resolve(folderPath);
            if (resolvedParent.startsWith(resolvedFolder)) {
                await promises_1.default.mkdir(parentDir, { recursive: true });
            }
            else {
                throw new Error('Invalid parent directory');
            }
        }
        // Write the file
        await promises_1.default.writeFile(filePath, content, 'utf-8');
        logger_1.logger.info(`Wrote Auto Run doc: ${fullFilename}`, LOG_CONTEXT);
        return {};
    }));
    // Save image to Auto Run folder
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:saveImage', (0, ipcHandler_1.createIpcHandler)(handlerOpts('saveImage'), async (folderPath, docName, base64Data, extension, sshRemoteId) => {
        // Sanitize docName to prevent directory traversal
        const sanitizedDocName = path_1.default.basename(docName).replace(/\.md$/i, '');
        if (sanitizedDocName.includes('..') || sanitizedDocName.includes('/')) {
            throw new Error('Invalid document name');
        }
        // Validate extension (only allow common image formats)
        const allowedExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
        const sanitizedExtension = extension.toLowerCase().replace(/[^a-z]/g, '');
        if (!allowedExtensions.includes(sanitizedExtension)) {
            throw new Error('Invalid image extension');
        }
        // Generate filename: {docName}-{timestamp}.{ext}
        const timestamp = Date.now();
        const filename = `${sanitizedDocName}-${timestamp}.${sanitizedExtension}`;
        const relativePath = `images/${filename}`;
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote paths (use forward slashes)
            const remoteImagesDir = `${folderPath}/images`;
            const remotePath = `${folderPath}/${relativePath}`;
            // Create images subdirectory on remote if it doesn't exist
            const dirExists = await (0, remote_fs_1.existsRemote)(remoteImagesDir, sshConfig);
            if (!dirExists.success || !dirExists.data) {
                const mkdirResult = await (0, remote_fs_1.mkdirRemote)(remoteImagesDir, sshConfig, true);
                if (!mkdirResult.success) {
                    throw new Error(mkdirResult.error || 'Failed to create remote images directory');
                }
            }
            logger_1.logger.debug(`${LOG_CONTEXT} saveImage via SSH: ${remotePath}`, LOG_CONTEXT);
            // Decode base64 and write as buffer - writeFileRemote handles binary via Buffer
            const imageBuffer = Buffer.from(base64Data, 'base64');
            const result = await (0, remote_fs_1.writeFileRemote)(remotePath, imageBuffer, sshConfig);
            if (!result.success) {
                throw new Error(result.error || 'Failed to write remote image file');
            }
            logger_1.logger.info(`Saved remote Auto Run image: ${relativePath}`, LOG_CONTEXT);
            return { relativePath };
        }
        // Local: Create images subdirectory if it doesn't exist
        const imagesDir = path_1.default.join(folderPath, 'images');
        try {
            await promises_1.default.mkdir(imagesDir, { recursive: true });
        }
        catch {
            // Directory might already exist, that's fine
        }
        const filePath = path_1.default.join(imagesDir, filename);
        // Validate the file is within the folder path (prevent traversal)
        const resolvedPath = path_1.default.resolve(filePath);
        const resolvedFolder = path_1.default.resolve(folderPath);
        if (!resolvedPath.startsWith(resolvedFolder)) {
            throw new Error('Invalid file path');
        }
        // Decode and write the image
        const buffer = Buffer.from(base64Data, 'base64');
        await promises_1.default.writeFile(filePath, buffer);
        // Return the relative path for markdown insertion
        logger_1.logger.info(`Saved Auto Run image: ${relativePath}`, LOG_CONTEXT);
        return { relativePath };
    }));
    // Delete image from Auto Run folder
    electron_1.ipcMain.handle('autorun:deleteImage', (0, ipcHandler_1.createIpcHandler)(handlerOpts('deleteImage'), async (folderPath, relativePath, sshRemoteId) => {
        // Sanitize relativePath to prevent directory traversal
        const normalizedPath = path_1.default.normalize(relativePath);
        const normalizedPathPosix = normalizedPath.replace(/\\/g, '/');
        if (normalizedPath.includes('..') ||
            path_1.default.isAbsolute(normalizedPath) ||
            !normalizedPathPosix.startsWith('images/')) {
            throw new Error('Invalid image path');
        }
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote path (use forward slashes)
            const remotePath = `${folderPath}/${normalizedPathPosix}`;
            logger_1.logger.debug(`${LOG_CONTEXT} deleteImage via SSH: ${remotePath}`, LOG_CONTEXT);
            // Delete the remote file
            const result = await (0, remote_fs_1.deleteRemote)(remotePath, sshConfig, false);
            if (!result.success) {
                throw new Error(result.error || 'Failed to delete remote image file');
            }
            logger_1.logger.info(`Deleted remote Auto Run image: ${relativePath}`, LOG_CONTEXT);
            return {};
        }
        // Local: Build full path
        const filePath = path_1.default.join(folderPath, normalizedPath);
        // Validate the file is within the folder path (prevent traversal)
        const resolvedPath = path_1.default.resolve(filePath);
        const resolvedFolder = path_1.default.resolve(folderPath);
        if (!resolvedPath.startsWith(resolvedFolder)) {
            throw new Error('Invalid file path');
        }
        // Check if file exists
        try {
            await promises_1.default.access(filePath);
        }
        catch {
            throw new Error('Image file not found');
        }
        // Delete the file
        await promises_1.default.unlink(filePath);
        logger_1.logger.info(`Deleted Auto Run image: ${relativePath}`, LOG_CONTEXT);
        return {};
    }));
    // Replace an existing image at relativePath by overwriting it in place.
    // Used by the image annotator to save edits back to the original file.
    electron_1.ipcMain.handle('autorun:replaceImage', (0, ipcHandler_1.createIpcHandler)(handlerOpts('replaceImage'), async (folderPath, relativePath, base64Data, sshRemoteId) => {
        // Sanitize relativePath to prevent directory traversal
        const normalizedPath = path_1.default.normalize(relativePath);
        const normalizedPathPosix = normalizedPath.replace(/\\/g, '/');
        if (normalizedPath.includes('..') ||
            path_1.default.isAbsolute(normalizedPath) ||
            !normalizedPathPosix.startsWith('images/')) {
            throw new Error('Invalid image path');
        }
        const imageBuffer = Buffer.from(base64Data, 'base64');
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            const remotePath = `${folderPath}/${normalizedPathPosix}`;
            logger_1.logger.debug(`${LOG_CONTEXT} replaceImage via SSH: ${remotePath}`, LOG_CONTEXT);
            // Mirror the local branch's "overwrite only" contract - without
            // the existence check, a stale annotator save could silently
            // recreate a file that was deleted on the remote.
            const stat = await (0, remote_fs_1.statRemote)(remotePath, sshConfig);
            if (!stat.success) {
                throw new Error('Image file not found');
            }
            const result = await (0, remote_fs_1.writeFileRemote)(remotePath, imageBuffer, sshConfig);
            if (!result.success) {
                throw new Error(result.error || 'Failed to write remote image file');
            }
            logger_1.logger.info(`Replaced remote Auto Run image: ${relativePath}`, LOG_CONTEXT);
            return { relativePath: normalizedPathPosix };
        }
        const filePath = path_1.default.join(folderPath, normalizedPath);
        const resolvedPath = path_1.default.resolve(filePath);
        const resolvedFolder = path_1.default.resolve(folderPath);
        if (!resolvedPath.startsWith(resolvedFolder)) {
            throw new Error('Invalid file path');
        }
        try {
            await promises_1.default.access(filePath);
        }
        catch {
            throw new Error('Image file not found');
        }
        await promises_1.default.writeFile(filePath, imageBuffer);
        logger_1.logger.info(`Replaced Auto Run image: ${relativePath}`, LOG_CONTEXT);
        return { relativePath: normalizedPathPosix };
    }));
    // List images for a document (by prefix match)
    electron_1.ipcMain.handle('autorun:listImages', (0, ipcHandler_1.createIpcHandler)(handlerOpts('listImages', false), async (folderPath, docName, sshRemoteId) => {
        // Sanitize docName to prevent directory traversal
        const sanitizedDocName = path_1.default.basename(docName).replace(/\.md$/i, '');
        if (sanitizedDocName.includes('..') || sanitizedDocName.includes('/')) {
            throw new Error('Invalid document name');
        }
        const imageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote images directory path (use forward slashes)
            const remoteImagesDir = `${folderPath}/images`;
            logger_1.logger.debug(`${LOG_CONTEXT} listImages via SSH: ${remoteImagesDir}`, LOG_CONTEXT);
            // Check if images directory exists on remote
            const existsResult = await (0, remote_fs_1.existsRemote)(remoteImagesDir, sshConfig);
            if (!existsResult.success || !existsResult.data) {
                // No images directory means no images
                return { images: [] };
            }
            // Read remote directory contents
            const dirResult = await (0, remote_fs_1.readDirRemote)(remoteImagesDir, sshConfig);
            if (!dirResult.success || !dirResult.data) {
                throw new Error(dirResult.error || 'Failed to read remote images directory');
            }
            // Filter files that start with the docName prefix
            const images = dirResult.data
                .filter((entry) => {
                // Only include files (not directories)
                if (entry.isDirectory) {
                    return false;
                }
                // Check if filename starts with docName-
                if (!entry.name.startsWith(`${sanitizedDocName}-`)) {
                    return false;
                }
                // Check if it has a valid image extension
                const ext = entry.name.split('.').pop()?.toLowerCase();
                return ext && imageExtensions.includes(ext);
            })
                .map((entry) => ({
                filename: entry.name,
                relativePath: `images/${entry.name}`,
            }));
            return { images };
        }
        // Local: Build images directory path
        const imagesDir = path_1.default.join(folderPath, 'images');
        // Check if images directory exists
        try {
            await promises_1.default.access(imagesDir);
        }
        catch {
            // No images directory means no images
            return { images: [] };
        }
        // Read directory contents
        const files = await promises_1.default.readdir(imagesDir);
        // Filter files that start with the docName prefix
        const images = files
            .filter((file) => {
            // Check if filename starts with docName-
            if (!file.startsWith(`${sanitizedDocName}-`)) {
                return false;
            }
            // Check if it has a valid image extension
            const ext = file.split('.').pop()?.toLowerCase();
            return ext && imageExtensions.includes(ext);
        })
            .map((file) => ({
            filename: file,
            relativePath: `images/${file}`,
        }));
        return { images };
    }));
    // Delete the playbooks folder (for wizard "start fresh" feature)
    // Checks canonical .maestro/playbooks first, then legacy Auto Run Docs
    electron_1.ipcMain.handle('autorun:deleteFolder', (0, ipcHandler_1.createIpcHandler)(handlerOpts('deleteFolder'), async (projectPath) => {
        // Validate input
        if (!projectPath || typeof projectPath !== 'string') {
            throw new Error('Invalid project path');
        }
        // Allowed playbook folder names (canonical + legacy)
        const ALLOWED_FOLDER_NAMES = new Set(['playbooks', 'Auto Run Docs']);
        // Try canonical path first, then legacy
        const canonicalFolder = path_1.default.join(projectPath, maestro_paths_1.PLAYBOOKS_DIR);
        const legacyFolder = path_1.default.join(projectPath, maestro_paths_1.LEGACY_PLAYBOOKS_DIR);
        for (const autoRunFolder of [canonicalFolder, legacyFolder]) {
            try {
                const stat = await promises_1.default.stat(autoRunFolder);
                if (!stat.isDirectory())
                    continue;
            }
            catch {
                continue;
            }
            // Safety check: ensure we're only deleting known playbook folders
            const folderName = path_1.default.basename(autoRunFolder);
            if (!ALLOWED_FOLDER_NAMES.has(folderName)) {
                throw new Error('Safety check failed: not a playbooks folder');
            }
            await promises_1.default.rm(autoRunFolder, { recursive: true, force: true });
            logger_1.logger.info(`Deleted playbooks folder: ${autoRunFolder}`, LOG_CONTEXT);
        }
        return {};
    }));
    // Start watching an Auto Run folder for changes
    // Supports SSH remote execution via optional sshRemoteId parameter
    // For remote sessions, file watching is not supported (chokidar can't watch remote directories)
    // Returns isRemote: true to indicate the UI should poll using listDocs instead
    electron_1.ipcMain.handle('autorun:watchFolder', (0, ipcHandler_1.createIpcHandler)(handlerOpts('watchFolder'), async (folderPath, sshRemoteId) => {
        // SSH remote: Cannot use chokidar for remote directories
        // Return success with isRemote flag so UI can fall back to polling
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Ensure remote folder exists (create if not)
            const folderExists = await (0, remote_fs_1.existsRemote)(folderPath, sshConfig);
            if (!folderExists.success || !folderExists.data) {
                const mkdirResult = await (0, remote_fs_1.mkdirRemote)(folderPath, sshConfig, true);
                if (!mkdirResult.success) {
                    throw new Error(mkdirResult.error || 'Failed to create remote Auto Run folder');
                }
                logger_1.logger.info(`Created remote Auto Run folder: ${folderPath}`, LOG_CONTEXT);
            }
            logger_1.logger.info(`Remote Auto Run folder ready (polling mode): ${folderPath}`, LOG_CONTEXT);
            return {
                isRemote: true,
                message: 'File watching not available for remote sessions. Use polling.',
            };
        }
        // Local: Stop any existing watcher for this folder
        if (autoRunWatchers.has(folderPath)) {
            autoRunWatchers.get(folderPath)?.close();
            autoRunWatchers.delete(folderPath);
            clearPendingChangesForFolder(folderPath);
        }
        // Create folder if it doesn't exist (agent will create files in it)
        try {
            await promises_1.default.stat(folderPath);
        }
        catch {
            // Folder doesn't exist, create it
            await promises_1.default.mkdir(folderPath, { recursive: true });
            logger_1.logger.info(`Created Auto Run folder for watching: ${folderPath}`, LOG_CONTEXT);
        }
        // Validate folder exists
        const folderStat = await promises_1.default.stat(folderPath);
        if (!folderStat.isDirectory()) {
            throw new Error('Path is not a directory');
        }
        // Start watching the folder recursively using chokidar (cross-platform)
        const watcher = chokidar_1.default.watch(folderPath, {
            ignored: [
                // Below the root only (it usually sits inside `.maestro`): dotfiles,
                // dependency trees, and any file that is not `.md`, which the
                // handlers below would discard anyway. See ignoreUnderRoot.
                (0, watcher_ignore_1.ignoreUnderRoot)(folderPath, {
                    skipDirNames: globUtils_1.LOCAL_IGNORE_DEFAULTS,
                    onlyFileExtensions: ['.md'],
                }),
                watcher_ignore_1.WINDOWS_LOCKED_SYSTEM_FILES,
            ],
            persistent: true,
            ignoreInitial: true, // Don't emit events for existing files on startup
            depth: 99, // Recursive watching
        });
        // Handler for file changes - coalesces all pending changes for this folder
        // into a single debounced flush so a burst of writes produces one tick of work.
        const handleFileChange = (eventType) => (filePath) => {
            // Only care about .md files
            if (!filePath.toLowerCase().endsWith('.md')) {
                return;
            }
            const filename = path_1.default.relative(folderPath, filePath);
            const existing = autoRunWatchPending.get(folderPath);
            if (existing) {
                clearTimeout(existing.timer);
            }
            const changes = existing?.changes ?? new Map();
            // 'rename' (add/unlink) takes precedence over 'change' for the same file.
            const prior = changes.get(filename);
            changes.set(filename, prior === 'rename' ? 'rename' : eventType);
            const timer = setTimeout(() => {
                autoRunWatchPending.delete(folderPath);
                for (const [name, evt] of changes) {
                    const filenameWithoutExt = name.replace(/\.md$/i, '');
                    safeSend('autorun:fileChanged', {
                        folderPath,
                        filename: filenameWithoutExt,
                        eventType: evt,
                    });
                }
                logger_1.logger.info(`Auto Run flushed ${changes.size} change(s) for ${folderPath}`, LOG_CONTEXT);
            }, 300);
            autoRunWatchPending.set(folderPath, { timer, changes });
        };
        watcher.on('add', handleFileChange('rename'));
        watcher.on('change', handleFileChange('change'));
        watcher.on('unlink', handleFileChange('rename'));
        autoRunWatchers.set(folderPath, watcher);
        watcher.on('error', (error) => {
            logger_1.logger.error(`Auto Run watcher error for ${folderPath}`, LOG_CONTEXT, error);
        });
        logger_1.logger.info(`Started watching Auto Run folder: ${folderPath}`, LOG_CONTEXT);
        return {};
    }));
    // Stop watching an Auto Run folder
    electron_1.ipcMain.handle('autorun:unwatchFolder', (0, ipcHandler_1.createIpcHandler)(handlerOpts('unwatchFolder', false), async (folderPath) => {
        if (autoRunWatchers.has(folderPath)) {
            autoRunWatchers.get(folderPath)?.close();
            autoRunWatchers.delete(folderPath);
            logger_1.logger.info(`Stopped watching Auto Run folder: ${folderPath}`, LOG_CONTEXT);
        }
        clearPendingChangesForFolder(folderPath);
        return {};
    }));
    // Create a backup copy of a document (for reset-on-completion)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:createBackup', (0, ipcHandler_1.createIpcHandler)(handlerOpts('createBackup'), async (folderPath, filename, sshRemoteId) => {
        // Reject obvious traversal attempts
        if (filename.includes('..')) {
            throw new Error('Invalid filename');
        }
        // Ensure filename has .md extension
        const fullFilename = filename.endsWith('.md') ? filename : `${filename}.md`;
        const backupFilename = fullFilename.replace(/\.md$/, '.backup.md');
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote paths (use forward slashes)
            const remoteSourcePath = `${folderPath}/${fullFilename}`;
            const remoteBackupPath = `${folderPath}/${backupFilename}`;
            logger_1.logger.debug(`${LOG_CONTEXT} createBackup via SSH: ${remoteSourcePath} -> ${remoteBackupPath}`, LOG_CONTEXT);
            // Read source file from remote
            const readResult = await (0, remote_fs_1.readFileRemote)(remoteSourcePath, sshConfig);
            if (!readResult.success || readResult.data === undefined) {
                throw new Error(readResult.error || 'Source file not found');
            }
            // Write backup file to remote
            const writeResult = await (0, remote_fs_1.writeFileRemote)(remoteBackupPath, readResult.data, sshConfig);
            if (!writeResult.success) {
                throw new Error(writeResult.error || 'Failed to write backup file');
            }
            logger_1.logger.info(`Created remote Auto Run backup: ${backupFilename}`, LOG_CONTEXT);
            return { backupFilename };
        }
        // Local: Construct paths
        const sourcePath = path_1.default.join(folderPath, fullFilename);
        const backupPath = path_1.default.join(folderPath, backupFilename);
        // Validate paths are within folder
        if (!validatePathWithinFolder(sourcePath, folderPath) ||
            !validatePathWithinFolder(backupPath, folderPath)) {
            throw new Error('Invalid file path');
        }
        // Check if source file exists
        try {
            await promises_1.default.access(sourcePath);
        }
        catch {
            throw new Error('Source file not found');
        }
        // Copy the file to backup
        await promises_1.default.copyFile(sourcePath, backupPath);
        logger_1.logger.info(`Created Auto Run backup: ${backupFilename}`, LOG_CONTEXT);
        return { backupFilename };
    }));
    // Restore a document from its backup (for reset-on-completion)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:restoreBackup', (0, ipcHandler_1.createIpcHandler)(handlerOpts('restoreBackup'), async (folderPath, filename, sshRemoteId) => {
        // Reject obvious traversal attempts
        if (filename.includes('..')) {
            throw new Error('Invalid filename');
        }
        // Ensure filename has .md extension
        const fullFilename = filename.endsWith('.md') ? filename : `${filename}.md`;
        const backupFilename = fullFilename.replace(/\.md$/, '.backup.md');
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote paths (use forward slashes)
            const remoteTargetPath = `${folderPath}/${fullFilename}`;
            const remoteBackupPath = `${folderPath}/${backupFilename}`;
            logger_1.logger.debug(`${LOG_CONTEXT} restoreBackup via SSH: ${remoteBackupPath} -> ${remoteTargetPath}`, LOG_CONTEXT);
            // Check if backup file exists by reading it
            const readResult = await (0, remote_fs_1.readFileRemote)(remoteBackupPath, sshConfig);
            if (!readResult.success || readResult.data === undefined) {
                throw new Error('Backup file not found');
            }
            // Write backup content to original file
            const writeResult = await (0, remote_fs_1.writeFileRemote)(remoteTargetPath, readResult.data, sshConfig);
            if (!writeResult.success) {
                throw new Error(writeResult.error || 'Failed to restore backup');
            }
            // Delete the backup file
            const deleteResult = await (0, remote_fs_1.deleteRemote)(remoteBackupPath, sshConfig, false);
            if (!deleteResult.success) {
                // Log but don't fail - the restore was successful
                logger_1.logger.warn(`${LOG_CONTEXT} Failed to delete remote backup file: ${deleteResult.error}`, LOG_CONTEXT);
            }
            logger_1.logger.info(`Restored remote Auto Run backup: ${fullFilename}`, LOG_CONTEXT);
            return {};
        }
        // Local: Construct paths
        const targetPath = path_1.default.join(folderPath, fullFilename);
        const backupPath = path_1.default.join(folderPath, backupFilename);
        // Validate paths are within folder
        if (!validatePathWithinFolder(targetPath, folderPath) ||
            !validatePathWithinFolder(backupPath, folderPath)) {
            throw new Error('Invalid file path');
        }
        // Check if backup file exists
        try {
            await promises_1.default.access(backupPath);
        }
        catch {
            throw new Error('Backup file not found');
        }
        // Copy backup back to original
        await promises_1.default.copyFile(backupPath, targetPath);
        // Delete the backup
        await promises_1.default.unlink(backupPath);
        logger_1.logger.info(`Restored Auto Run backup: ${fullFilename}`, LOG_CONTEXT);
        return {};
    }));
    // Create a working copy of a document for reset-on-completion loops
    // Working copies are stored in /Runs/ subdirectory with format: {name}-{timestamp}-loop-{N}.md
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:createWorkingCopy', (0, ipcHandler_1.createIpcHandler)(handlerOpts('createWorkingCopy'), async (folderPath, filename, loopNumber, sshRemoteId) => {
        // Reject obvious traversal attempts
        if (filename.includes('..')) {
            throw new Error('Invalid filename');
        }
        // Ensure filename has .md extension for source, remove for naming
        const fullFilename = filename.endsWith('.md') ? filename : `${filename}.md`;
        const baseName = filename.endsWith('.md') ? filename.slice(0, -3) : filename;
        // Handle subdirectory paths (e.g., "Ingest-Loop/0_DISCOVER_NEW")
        const pathParts = baseName.split('/');
        const docName = pathParts[pathParts.length - 1];
        const subDir = pathParts.length > 1 ? pathParts.slice(0, -1).join('/') : '';
        // Generate working copy filename: {name}-{timestamp}-loop-{N}.md
        const timestamp = Date.now();
        const workingCopyName = `${docName}-${timestamp}-loop-${loopNumber}.md`;
        // Return the relative path (without .md for consistency with other APIs)
        const relativePath = subDir
            ? `runs/${subDir}/${workingCopyName.slice(0, -3)}`
            : `runs/${workingCopyName.slice(0, -3)}`;
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            // Construct remote paths (use forward slashes)
            const remoteSourcePath = `${folderPath}/${fullFilename}`;
            const remoteRunsDir = subDir ? `${folderPath}/runs/${subDir}` : `${folderPath}/runs`;
            const remoteWorkingCopyPath = `${remoteRunsDir}/${workingCopyName}`;
            logger_1.logger.debug(`${LOG_CONTEXT} createWorkingCopy via SSH: ${remoteSourcePath} -> ${remoteWorkingCopyPath}`, LOG_CONTEXT);
            // Read source file from remote
            const readResult = await (0, remote_fs_1.readFileRemote)(remoteSourcePath, sshConfig);
            if (!readResult.success || readResult.data === undefined) {
                throw new Error(readResult.error || 'Source file not found');
            }
            // Create Runs directory on remote (with subdirectory if needed)
            const mkdirResult = await (0, remote_fs_1.mkdirRemote)(remoteRunsDir, sshConfig, true);
            if (!mkdirResult.success) {
                throw new Error(mkdirResult.error || 'Failed to create Runs directory');
            }
            // Write working copy to remote
            const writeResult = await (0, remote_fs_1.writeFileRemote)(remoteWorkingCopyPath, readResult.data, sshConfig);
            if (!writeResult.success) {
                throw new Error(writeResult.error || 'Failed to write working copy');
            }
            logger_1.logger.info(`Created remote Auto Run working copy: ${relativePath}`, LOG_CONTEXT);
            return { workingCopyPath: relativePath, originalPath: baseName };
        }
        // Local: Construct paths
        const sourcePath = path_1.default.join(folderPath, fullFilename);
        // Validate source path is within folder
        if (!validatePathWithinFolder(sourcePath, folderPath)) {
            throw new Error('Invalid file path');
        }
        // Check if source file exists
        try {
            await promises_1.default.access(sourcePath);
        }
        catch {
            throw new Error('Source file not found');
        }
        // Create Runs directory (with subdirectory if needed)
        const runsDir = subDir
            ? path_1.default.join(folderPath, 'runs', subDir)
            : path_1.default.join(folderPath, 'runs');
        await promises_1.default.mkdir(runsDir, { recursive: true });
        const workingCopyPath = path_1.default.join(runsDir, workingCopyName);
        // Validate working copy path is within folder
        if (!validatePathWithinFolder(workingCopyPath, folderPath)) {
            throw new Error('Invalid working copy path');
        }
        // Copy the source to working copy
        await promises_1.default.copyFile(sourcePath, workingCopyPath);
        logger_1.logger.info(`Created Auto Run working copy: ${relativePath}`, LOG_CONTEXT);
        return { workingCopyPath: relativePath, originalPath: baseName };
    }));
    // Delete all backup files in a folder
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('autorun:deleteBackups', (0, ipcHandler_1.createIpcHandler)(handlerOpts('deleteBackups'), async (folderPath, sshRemoteId) => {
        // SSH remote: dispatch to remote operations
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${LOG_CONTEXT} deleteBackups via SSH: ${folderPath}`, LOG_CONTEXT);
            // Recursive function to find and delete .backup.md files on remote
            const deleteBackupsRemoteRecursive = async (dirPath) => {
                let deleted = 0;
                // Read remote directory contents
                const dirResult = await (0, remote_fs_1.readDirRemote)(dirPath, sshConfig);
                if (!dirResult.success || !dirResult.data) {
                    // Directory doesn't exist or can't be read - skip
                    logger_1.logger.debug(`${LOG_CONTEXT} Skipping remote directory: ${dirPath} - ${dirResult.error}`, LOG_CONTEXT);
                    return 0;
                }
                for (const entry of dirResult.data) {
                    const entryPath = `${dirPath}/${entry.name}`;
                    if (entry.isDirectory) {
                        // Recurse into subdirectory (including symlinked dirs)
                        deleted += await deleteBackupsRemoteRecursive(entryPath);
                    }
                    else if (!entry.isDirectory && entry.name.endsWith('.backup.md')) {
                        // Delete backup file
                        const deleteResult = await (0, remote_fs_1.deleteRemote)(entryPath, sshConfig, false);
                        if (deleteResult.success) {
                            deleted++;
                            logger_1.logger.info(`Deleted remote Auto Run backup: ${entry.name}`, LOG_CONTEXT);
                        }
                        else {
                            logger_1.logger.warn(`${LOG_CONTEXT} Failed to delete remote backup ${entry.name}: ${deleteResult.error}`, LOG_CONTEXT);
                        }
                    }
                }
                return deleted;
            };
            const deletedCount = await deleteBackupsRemoteRecursive(folderPath);
            logger_1.logger.info(`Deleted ${deletedCount} remote Auto Run backup(s) in ${folderPath}`, LOG_CONTEXT);
            return { deletedCount };
        }
        // Local: Validate folder exists
        const folderStat = await promises_1.default.stat(folderPath);
        if (!folderStat.isDirectory()) {
            throw new Error('Path is not a directory');
        }
        // Find and delete all .backup.md files recursively
        const deleteBackupsRecursive = async (dirPath) => {
            let deleted = 0;
            const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
            for (const entry of entries) {
                const entryPath = path_1.default.join(dirPath, entry.name);
                if (entry.isDirectory()) {
                    // Recurse into subdirectory
                    deleted += await deleteBackupsRecursive(entryPath);
                }
                else if (entry.isFile() && entry.name.endsWith('.backup.md')) {
                    // Delete backup file
                    await promises_1.default.unlink(entryPath);
                    deleted++;
                    logger_1.logger.info(`Deleted Auto Run backup: ${entry.name}`, LOG_CONTEXT);
                }
            }
            return deleted;
        };
        const deletedCount = await deleteBackupsRecursive(folderPath);
        logger_1.logger.info(`Deleted ${deletedCount} Auto Run backup(s) in ${folderPath}`, LOG_CONTEXT);
        return { deletedCount };
    }));
    // Read and broadcast the current STATUS.json for a project. Malformed JSON is
    // an expected, recoverable failure (a playbook may write mid-flush): we log,
    // report to Sentry for visibility, and skip without crashing the watcher. A
    // missing file is normal and stays silent.
    const readAndBroadcastStatus = async (projectPath, statusFilePath) => {
        let content;
        try {
            content = await promises_1.default.readFile(statusFilePath, 'utf-8');
        }
        catch (err) {
            // ENOENT: file was removed between the event and the read - nothing to send.
            if (err?.code !== 'ENOENT')
                throw err;
            return;
        }
        let status;
        try {
            status = JSON.parse(content);
        }
        catch (err) {
            logger_1.logger.warn(`${LOG_CONTEXT} Malformed STATUS.json in ${projectPath}: ${err}`, LOG_CONTEXT);
            await (0, sentry_1.captureException)(err, { operation: 'watchStatus:parse', projectPath });
            return;
        }
        safeSend('autorun:statusChanged', { projectPath, status });
    };
    // Watch for .maestro/STATUS.json changes in a project directory. This is a
    // read-only watcher: it never creates the .maestro directory. chokidar watches
    // the path even if it does not exist yet and fires once the playbook writes it.
    electron_1.ipcMain.handle('autorun:watchStatus', (0, ipcHandler_1.createIpcHandler)(handlerOpts('watchStatus'), async (projectPath, subscriberId, isRemote) => {
        // An SSH agent writes STATUS.json on the REMOTE host. chokidar only
        // sees the local filesystem, so watching here would either report
        // nothing forever or - worse - report a same-named local file from an
        // unrelated project. Decline explicitly, matching `watchFolder`, rather
        // than arm a watcher that silently watches the wrong machine.
        if (isRemote) {
            logger_1.logger.info(`STATUS.json watching not available for remote session: ${projectPath}`, LOG_CONTEXT);
            return {
                status: null,
                watching: false,
                isRemote: true,
                message: 'STATUS.json watching is not available for remote sessions.',
            };
        }
        // Join an existing watcher rather than replacing it: a sibling agent
        // running Auto Run on the same project is relying on it.
        const existing = statusWatchers.get(projectPath);
        const statusFilePath = path_1.default.join(projectPath, maestro_paths_1.STATUS_PATH);
        // Read the current status once so the panel populates immediately.
        let initialStatus = null;
        try {
            const content = await promises_1.default.readFile(statusFilePath, 'utf-8');
            initialStatus = JSON.parse(content);
        }
        catch {
            // Missing or malformed on first read: start blank, the watcher will catch up.
        }
        if (existing) {
            existing.subscribers.add(subscriberId);
            return { status: initialStatus, watching: true };
        }
        const watcher = chokidar_1.default.watch(statusFilePath, {
            persistent: true,
            ignoreInitial: true,
        });
        const scheduleRead = () => {
            const pending = statusWatchDebounceTimers.get(projectPath);
            if (pending)
                clearTimeout(pending);
            statusWatchDebounceTimers.set(projectPath, setTimeout(() => {
                statusWatchDebounceTimers.delete(projectPath);
                // Let unexpected read errors bubble to Sentry; parse errors are handled inside.
                void readAndBroadcastStatus(projectPath, statusFilePath);
            }, 300));
        };
        watcher.on('add', scheduleRead);
        watcher.on('change', scheduleRead);
        watcher.on('unlink', () => {
            // File deleted: clear the status in the renderer.
            const pending = statusWatchDebounceTimers.get(projectPath);
            if (pending) {
                clearTimeout(pending);
                statusWatchDebounceTimers.delete(projectPath);
            }
            safeSend('autorun:statusChanged', { projectPath, status: null });
        });
        watcher.on('error', (error) => {
            logger_1.logger.error(`${LOG_CONTEXT} STATUS.json watcher error for ${projectPath}`, LOG_CONTEXT, error);
        });
        statusWatchers.set(projectPath, {
            watcher,
            subscribers: new Set([subscriberId]),
        });
        logger_1.logger.info(`Started watching STATUS.json in: ${projectPath}`, LOG_CONTEXT);
        return { status: initialStatus, watching: true };
    }));
    // Stop watching STATUS.json for a project. The watcher only closes once the
    // LAST subscriber releases it, so one agent finishing cannot blind a sibling
    // agent still running Auto Run against the same project.
    electron_1.ipcMain.handle('autorun:unwatchStatus', (0, ipcHandler_1.createIpcHandler)(handlerOpts('unwatchStatus', false), async (projectPath, subscriberId) => {
        const entry = statusWatchers.get(projectPath);
        if (!entry)
            return {};
        entry.subscribers.delete(subscriberId);
        if (entry.subscribers.size > 0) {
            logger_1.logger.debug(`Released STATUS.json watch for ${projectPath} (${entry.subscribers.size} subscriber(s) remain)`, LOG_CONTEXT);
            return {};
        }
        await entry.watcher.close();
        statusWatchers.delete(projectPath);
        const pending = statusWatchDebounceTimers.get(projectPath);
        if (pending) {
            clearTimeout(pending);
            statusWatchDebounceTimers.delete(projectPath);
        }
        logger_1.logger.info(`Stopped watching STATUS.json in: ${projectPath}`, LOG_CONTEXT);
        return {};
    }));
    // Clean up all watchers on app quit
    app.on('before-quit', () => {
        for (const [folderPath, watcher] of autoRunWatchers) {
            watcher.close();
            logger_1.logger.info(`Cleaned up Auto Run watcher for: ${folderPath}`, LOG_CONTEXT);
        }
        autoRunWatchers.clear();
        for (const [projectPath, entry] of statusWatchers) {
            entry.watcher.close();
            logger_1.logger.info(`Cleaned up STATUS.json watcher for: ${projectPath}`, LOG_CONTEXT);
        }
        statusWatchers.clear();
        for (const timer of statusWatchDebounceTimers.values()) {
            clearTimeout(timer);
        }
        statusWatchDebounceTimers.clear();
    });
    logger_1.logger.debug(`${LOG_CONTEXT} Auto Run IPC handlers registered`);
}
