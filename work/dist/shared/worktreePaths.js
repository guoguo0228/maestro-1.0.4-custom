"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeWorktreePath = normalizeWorktreePath;
exports.isPathAtOrUnderRoot = isPathAtOrUnderRoot;
/**
 * Normalize a worktree path for equality checks across process and platform
 * boundaries. This does not resolve relative paths; callers that operate on a
 * local filesystem must resolve them against the same cwd used by Git first.
 */
function normalizeWorktreePath(path, posix = false) {
    // SSH paths preserve literal backslashes. Local UNC paths retain their
    // semantic double separator; ordinary redundant separators collapse.
    const hasUncPrefix = !posix && /^[\\/]{2}[^\\/]/.test(path);
    const separated = posix ? path : path.replace(/\\/g, '/');
    const collapsed = separated.replace(/\/+/g, '/');
    const normalized = hasUncPrefix ? `/${collapsed}` : collapsed;
    if (normalized === '/' || (!posix && /^[A-Za-z]:\/$/.test(normalized)))
        return normalized;
    return normalized.replace(/\/+$/, '');
}
/** Compare POSIX worktree prefixes without matching similarly named siblings. */
function isPathAtOrUnderRoot(path, root) {
    const candidate = normalizeWorktreePath(path, true);
    const base = normalizeWorktreePath(root, true);
    return candidate === base || candidate.startsWith(base === '/' ? '/' : `${base}/`);
}
