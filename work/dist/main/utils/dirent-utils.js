"use strict";
/**
 * Dirent helpers for working with `fs.readdir({ withFileTypes: true })` entries.
 *
 * `Dirent.isDirectory()` and `Dirent.isFile()` return `false` for symbolic links,
 * so symlinks are silently dropped when callers filter on those flags. These
 * helpers resolve the link target via `fs.stat()` so symlinks get classified as
 * the kind of entry they point to.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveDirentType = resolveDirentType;
exports.readDirWithResolvedTypes = readDirWithResolvedTypes;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
/**
 * Resolve a Dirent's type, following symlinks so symlinked files/directories
 * are classified by their target rather than being dropped.
 *
 * @param entry A Dirent from `fs.readdir(dir, { withFileTypes: true })`
 * @param fullPath The absolute path to the entry (needed to stat the target)
 */
async function resolveDirentType(entry, fullPath) {
    if (!entry.isSymbolicLink()) {
        return {
            isDirectory: entry.isDirectory(),
            isFile: entry.isFile(),
            isBrokenSymlink: false,
        };
    }
    try {
        const targetStat = await promises_1.default.stat(fullPath);
        return {
            isDirectory: targetStat.isDirectory(),
            isFile: targetStat.isFile(),
            isBrokenSymlink: false,
        };
    }
    catch {
        return {
            isDirectory: false,
            isFile: false,
            isBrokenSymlink: true,
        };
    }
}
/**
 * Read a directory and return entries with symlink-resolved type info.
 * Convenience wrapper that combines `fs.readdir` with `resolveDirentType`.
 *
 * @param dirPath Directory to read
 */
async function readDirWithResolvedTypes(dirPath) {
    const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
    return Promise.all(entries.map(async (entry) => {
        const fullPath = path_1.default.join(dirPath, entry.name);
        const resolved = await resolveDirentType(entry, fullPath);
        return { name: entry.name, fullPath, ...resolved };
    }));
}
