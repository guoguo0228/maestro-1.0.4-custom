"use strict";
/**
 * Local file tree walker (main process).
 *
 * The renderer used to build the local file tree itself, recursing with one
 * `fs:readDir` IPC round-trip per directory. That is fine for a small project
 * and pathological for a large one: a 700-folder vault costs 700 sequential
 * round-trips, each of which has to be scheduled on a renderer main thread that
 * is also rendering a streaming agent transcript. The walk itself takes under
 * 100ms of real filesystem work, so the round-trips - not the disk - were the
 * entire cost, and the Files panel could sit on "Loading files..." for minutes.
 *
 * This module does the same walk in one call, mirroring what the SSH path
 * already gets from its batched `find` loader. `fs:directorySize` has always
 * walked the whole tree here in a single call, which is why the footer counts
 * appeared while the tree above them was still spinning.
 *
 * The traversal rules match the renderer's former implementation exactly:
 * ignore patterns, an optional root `.gitignore`, a depth cap, a soft entry cap
 * that folders are exempt from, and an always-visible `.maestro` subtree that
 * is loaded in full regardless of the cap.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.walkLocalFileTree = walkLocalFileTree;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const globUtils_1 = require("../../shared/globUtils");
const dirent_utils_1 = require("./dirent-utils");
const logger_1 = require("./logger");
/** Directories that are always loaded, whatever the ignore patterns or entry cap say. */
const ALWAYS_VISIBLE_FILES = new Set(['.maestro']);
/**
 * Walk a local directory tree and return it as a nested node list.
 *
 * A failure reading the root directory throws so the caller can surface it. A
 * failure reading any child directory is swallowed and that folder comes back
 * empty, so one unreadable subdirectory cannot cost the user the whole tree.
 */
async function walkLocalFileTree(rootPath, options) {
    let ignorePatterns = options.ignorePatterns ?? globUtils_1.LOCAL_IGNORE_DEFAULTS;
    if (options.honorGitignore) {
        try {
            const content = await promises_1.default.readFile(path_1.default.join(rootPath, '.gitignore'), 'utf-8');
            if (content) {
                ignorePatterns = [...ignorePatterns, ...(0, globUtils_1.parseGitignoreContent)(content)];
            }
        }
        catch {
            // .gitignore may not exist or be readable - not an error
        }
    }
    const maxEntries = typeof options.maxEntries === 'number' && options.maxEntries > 0
        ? options.maxEntries
        : Number.POSITIVE_INFINITY;
    const state = {
        ignorePatterns,
        maxDepth: options.maxDepth,
        expandedPaths: new Set(options.expandedPaths ?? []),
        maxEntries,
        budgetUsed: 0,
        filesFound: 0,
        directoriesScanned: 0,
        truncated: false,
    };
    const tree = await walkDirectory(rootPath, '', 0, state, false);
    return {
        tree,
        truncated: state.truncated,
        filesFound: state.filesFound,
        directoriesScanned: state.directoriesScanned,
    };
}
/**
 * @param relPath `/`-joined path from the scan root, matched against the
 *   expanded folders. Empty for the root itself.
 * @param unlimitedBudget When true this subtree and its descendants ignore the
 *   entry cap. Set for always-visible directories like `.maestro`, whose
 *   contents drive Cue and Auto Run and must never be truncated away.
 */
async function walkDirectory(dirPath, relPath, depth, state, unlimitedBudget) {
    if (depth >= state.maxDepth && !state.expandedPaths.has(relPath))
        return [];
    const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
    state.directoriesScanned++;
    // Read always-visible directories first so they are loaded before the entry
    // cap can be spent on bulk content elsewhere.
    const ordered = [...entries].sort((a, b) => {
        const aPriority = ALWAYS_VISIBLE_FILES.has(a.name) ? 0 : 1;
        const bPriority = ALWAYS_VISIBLE_FILES.has(b.name) ? 0 : 1;
        return aPriority - bPriority;
    });
    // Child paths are built by concatenation rather than `path.join`. join()
    // re-normalizes the whole string on every call, and a field trace measured
    // that normalization at ~650ms of main-process CPU across a single 58-second
    // window, purely from this loop. `dirPath` is already a real path and a
    // dirent name can never contain a separator, so there is nothing left for
    // join to fix - only the trailing-separator seam, handled once per directory
    // here instead of once per entry.
    const childPrefix = dirPath.endsWith(path_1.default.sep) ? dirPath : dirPath + path_1.default.sep;
    // Guards against an OS or filesystem edge case handing back the same entry twice.
    const seen = new Set();
    const tree = [];
    for (const entry of ordered) {
        const name = entry.name.normalize('NFC');
        if (seen.has(name)) {
            logger_1.logger.warn('readdir returned a duplicate entry', 'FileTreeWalk', { name, dirPath });
            continue;
        }
        seen.add(name);
        if (!ALWAYS_VISIBLE_FILES.has(entry.name) && (0, globUtils_1.shouldIgnore)(entry.name, state.ignorePatterns)) {
            continue;
        }
        const fullPath = childPrefix + entry.name;
        // Symlinks are classified by their target, so a linked directory is walked
        // rather than dropped.
        const resolved = await (0, dirent_utils_1.resolveDirentType)(entry, fullPath);
        const childUnlimited = unlimitedBudget || (resolved.isDirectory && ALWAYS_VISIBLE_FILES.has(entry.name));
        if (resolved.isDirectory) {
            let children = [];
            if (childUnlimited || state.budgetUsed < state.maxEntries) {
                try {
                    children = await walkDirectory(fullPath, relPath ? `${relPath}/${name}` : name, depth + 1, state, childUnlimited);
                }
                catch {
                    // Unreadable subdirectory (permissions, broken mount): keep the
                    // folder visible and empty rather than failing the whole walk.
                }
            }
            else {
                // Cap hit before we could descend: show the folder so the user knows
                // it exists, with nothing under it.
                state.truncated = true;
            }
            tree.push({ name, type: 'folder', children });
        }
        else if (resolved.isFile || resolved.isBrokenSymlink) {
            if (!childUnlimited && state.budgetUsed >= state.maxEntries) {
                state.truncated = true;
                continue;
            }
            if (!childUnlimited)
                state.budgetUsed++;
            state.filesFound++;
            tree.push({ name, type: 'file' });
        }
    }
    return tree.sort((a, b) => {
        if (a.type === 'folder' && b.type !== 'folder')
            return -1;
        if (a.type !== 'folder' && b.type === 'folder')
            return 1;
        return a.name.localeCompare(b.name);
    });
}
