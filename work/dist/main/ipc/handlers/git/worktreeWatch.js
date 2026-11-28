"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerWorktreeWatchHandlers = registerWorktreeWatchHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const chokidar_1 = __importDefault(require("chokidar"));
const execFile_1 = require("../../../utils/execFile");
const remote_git_1 = require("../../../utils/remote-git");
const gitUtils_1 = require("../../../../shared/gitUtils");
const logger_1 = require("../../../utils/logger");
const stores_1 = require("../../../stores");
const safe_send_1 = require("../../../utils/safe-send");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const watcher_ignore_1 = require("../../../utils/watcher-ignore");
const remote_fs_1 = require("../../../utils/remote-fs");
const sentry_1 = require("../../../utils/sentry");
const worktree_stale_1 = require("../../../agent-run/worktree-stale");
const shared_1 = require("./shared");
const worktreeCreationMarks_1 = require("./worktreeCreationMarks");
/**
 * Directory-scan failures that are environmental rather than bugs: the path was
 * moved or deleted out from under us (ENOENT/ENOTDIR), or we don't hold read
 * permission on it (EACCES, or EPERM for macOS TCC-protected locations like
 * Documents and Desktop). The scan skips the directory and reports `scanFailed`;
 * none of these are worth a Sentry report.
 */
const EXPECTED_SCAN_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);
function isExpectedScanError(code) {
    return code !== undefined && EXPECTED_SCAN_ERROR_CODES.has(code);
}
// Worktree directory watchers keyed by session ID
const worktreeWatchers = new Map();
// Debounce timers keyed by "sessionId:dirPath" so each discovered directory
// gets its own independent timer (previously keyed by sessionId alone, which
// caused only the last of multiple near-simultaneous addDir events to fire).
const worktreeWatchDebounceTimers = new Map();
/**
 * Register worktree filesystem-watcher Git IPC handlers: scanWorktreeDirectory,
 * watchWorktreeDirectory, unwatchWorktreeDirectory.
 */
function registerWorktreeWatchHandlers(deps) {
    const safeSend = (0, safe_send_1.createSafeSend)(deps.getMainWindow);
    // Scan a directory for subdirectories that are git repositories or worktrees
    // This is used for auto-discovering worktrees in a parent directory
    // PERFORMANCE: Parallelized git operations to avoid blocking UI (was sequential before)
    // Supports SSH remote execution via optional sshRemoteId parameter
    //
    // Recurses one level into non-git subdirectories so worktrees created from
    // branch names with slashes (e.g. "fix/worktree-removal" → /worktrees/fix/worktree-removal)
    // are still discovered. Without recursion, those nested worktrees are absent
    // from the result and the renderer's stale-detection wrongly removes them.
    electron_1.ipcMain.handle('git:scanWorktreeDirectory', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('scanWorktreeDirectory'), async (parentPath, sshRemoteId) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        // Maximum recursion depth below the configured basePath. 1 covers the
        // common case `<basePath>/<group>/<branch>` from slash-named branches.
        // Going deeper would multiply git invocations without a real-world need
        // (git itself rejects nested worktrees inside the main repo).
        const MAX_DEPTH = 1;
        const unresolvedPaths = new Set();
        const joinPath = (parent, child) => sshRemote
            ? parent.endsWith('/')
                ? `${parent}${child}`
                : `${parent}/${child}`
            : path_1.default.join(parent, child);
        // Preserve saved sessions using either the configured alias or its
        // physical path. Only errored entries need these extra filesystem probes.
        const markUnresolvedPath = async (target) => {
            unresolvedPaths.add(target);
            if (sshRemote)
                return;
            const base = path_1.default.resolve(parentPath);
            let ancestor = target;
            while (true) {
                try {
                    const physicalAncestor = await promises_1.default.realpath(ancestor);
                    unresolvedPaths.add(path_1.default.join(physicalAncestor, path_1.default.relative(ancestor, target)));
                    return;
                }
                catch {
                    // A missing leaf can still be mapped through its closest
                    // reachable parent, including a separately symlinked group.
                    if (path_1.default.resolve(ancestor) === base)
                        return;
                    const next = path_1.default.dirname(ancestor);
                    const relative = path_1.default.relative(base, path_1.default.resolve(next));
                    if (next === ancestor ||
                        relative === '..' ||
                        relative.startsWith(`..${path_1.default.sep}`) ||
                        path_1.default.isAbsolute(relative)) {
                        return;
                    }
                    ancestor = next;
                }
            }
        };
        // Throws on read failure (matching local `fs.readdir` behavior) so the
        // outer try/catch can surface scanFailed: true at the top level. Nested
        // recursion records its root as unresolved to protect existing children.
        // Without this, an SSH `readDirRemote` failure would silently return []
        // and the renderer would bulk-remove every child session.
        const readSubdirs = async (dir) => {
            let entries;
            if (sshRemote) {
                const result = await (0, remote_fs_1.readDirRemote)(dir, sshRemote);
                if (!result.success || !result.data) {
                    const err = new Error(`Failed to read remote directory ${dir}: ${result.error || 'unknown error'}`);
                    // Tag as ENOENT so the outer catch's Sentry-quieting branch applies -
                    // remote read failures are typically "path no longer exists / not reachable",
                    // not bugs worth paging on.
                    err.code = 'ENOENT';
                    throw err;
                }
                entries = result.data;
            }
            else {
                entries = await promises_1.default.readdir(dir, { withFileTypes: true });
            }
            const subdirs = [];
            for (const entry of entries) {
                let name;
                try {
                    if (typeof entry?.name !== 'string' || !entry.name) {
                        throw new Error('Invalid directory entry name');
                    }
                    name = entry.name;
                    const isDirectory = typeof entry.isDirectory === 'function' ? entry.isDirectory() : entry.isDirectory;
                    if (typeof isDirectory !== 'boolean') {
                        throw new Error('Invalid directory entry type');
                    }
                    if (isDirectory && !name.startsWith('.'))
                        subdirs.push({ name, isDirectory: true });
                }
                catch (err) {
                    // An unidentifiable record protects this listing's root while
                    // healthy records can still be inspected and discovered.
                    await markUnresolvedPath(name ? joinPath(dir, name) : dir);
                    logger_1.logger.warn(`${shared_1.LOG_CONTEXT} Could not read directory entry in ${dir}: ${err}`);
                }
            }
            return subdirs;
        };
        // Inspect a single directory: returns the worktree entry if it IS a
        // git repo/worktree root, or null otherwise. Caller decides whether
        // to recurse into a null result.
        const inspectSubdir = async (subdirPath, name) => {
            try {
                const isInsideWorkTree = await (0, remote_git_1.execGit)(['rev-parse', '--is-inside-work-tree'], subdirPath, sshRemote, subdirPath);
                if (isInsideWorkTree.exitCode !== 0) {
                    if ((0, gitUtils_1.isNotAGitRepositoryError)(isInsideWorkTree.stderr))
                        return null;
                    throw new Error(isInsideWorkTree.stderr || 'Could not inspect candidate Git repository');
                }
                if (isInsideWorkTree.stdout.trim() === 'false')
                    return null;
                if (isInsideWorkTree.stdout.trim() !== 'true') {
                    throw new Error('Invalid candidate Git repository response');
                }
                // Verify this directory IS a worktree/repo root, not just a subdirectory inside one.
                // Without this check, subdirectories like "build/" or "src/" inside a worktree
                // would pass --is-inside-work-tree and be incorrectly treated as separate worktrees.
                const toplevelResult = await (0, remote_git_1.execGit)(['rev-parse', '--show-toplevel'], subdirPath, sshRemote, subdirPath);
                if (toplevelResult.exitCode !== 0 || !toplevelResult.stdout.trim()) {
                    throw new Error(toplevelResult.stderr || 'Could not resolve candidate Git root');
                }
                const toplevel = toplevelResult.stdout.trim();
                // For local paths, canonicalize via realpath so that symlinked base
                // paths (common on Linux: /home → /data/home; Windows junctions) match
                // what git rev-parse --show-toplevel returns. path.resolve alone does
                // NOT follow symlinks, which previously caused every subdir to be
                // rejected and the entire worktree set to be marked stale.
                const normalizedSubdir = sshRemote ? subdirPath : await promises_1.default.realpath(subdirPath);
                const normalizedToplevel = sshRemote ? toplevel : await promises_1.default.realpath(toplevel);
                if (normalizedSubdir !== normalizedToplevel) {
                    return null; // Subdirectory inside a repo, not a repo/worktree root
                }
                // Run remaining git commands in parallel for each subdirectory (SSH-aware via execGit)
                const [gitDirResult, gitCommonDirResult, branchResult] = await Promise.all([
                    (0, remote_git_1.execGit)(['rev-parse', '--git-dir'], subdirPath, sshRemote, subdirPath),
                    (0, remote_git_1.execGit)(['rev-parse', '--git-common-dir'], subdirPath, sshRemote, subdirPath),
                    (0, remote_git_1.execGit)(['rev-parse', '--abbrev-ref', 'HEAD'], subdirPath, sshRemote, subdirPath),
                ]);
                if (gitDirResult.exitCode !== 0 ||
                    gitCommonDirResult.exitCode !== 0 ||
                    !gitDirResult.stdout.trim() ||
                    !gitCommonDirResult.stdout.trim()) {
                    throw new Error(gitDirResult.stderr ||
                        gitCommonDirResult.stderr ||
                        'Could not read candidate Git identity');
                }
                const gitDir = gitDirResult.stdout.trim();
                const gitCommonDir = gitCommonDirResult.stdout.trim();
                const isWorktree = gitDir !== gitCommonDir;
                const branch = branchResult.exitCode === 0 ? branchResult.stdout.trim() : null;
                // Get repo root
                let repoRoot = null;
                if (isWorktree && gitCommonDir) {
                    // For SSH, use POSIX path operations
                    if (sshRemote) {
                        const commonDirAbs = gitCommonDir.startsWith('/')
                            ? gitCommonDir
                            : `${subdirPath}/${gitCommonDir}`.replace(/\/+/g, '/');
                        // Get parent directory (remove last path component)
                        repoRoot = commonDirAbs.split('/').slice(0, -1).join('/') || '/';
                    }
                    else {
                        const commonDirAbs = path_1.default.isAbsolute(gitCommonDir)
                            ? gitCommonDir
                            : path_1.default.resolve(subdirPath, gitCommonDir);
                        repoRoot = path_1.default.dirname(commonDirAbs);
                    }
                }
                else {
                    // For non-worktree git repos, the toplevel IS the repo root -
                    // reuse the value we already fetched above instead of re-running
                    // `git rev-parse --show-toplevel`.
                    repoRoot = toplevel;
                }
                return {
                    path: subdirPath,
                    name,
                    isWorktree,
                    branch,
                    repoRoot,
                };
            }
            catch (err) {
                await markUnresolvedPath(subdirPath);
                logger_1.logger.warn(`${shared_1.LOG_CONTEXT} Could not inspect ${subdirPath}: ${err}`);
                return null;
            }
        };
        // Walk a directory level: inspect each subdir, then recurse into any
        // non-git subdirs (up to MAX_DEPTH below the original parentPath).
        // Failures while reading a nested directory protect that group's
        // existing children without failing the entire scan. Top-level
        // failure propagates up to the outer
        // try/catch so scanFailed is surfaced and the renderer skips removal.
        const scanLevel = async (dir, depthRemaining) => {
            const subdirs = await readSubdirs(dir);
            const results = await Promise.all(subdirs.map(async (subdir) => {
                let subdirPath = dir;
                try {
                    subdirPath = joinPath(dir, subdir.name);
                    const entry = await inspectSubdir(subdirPath, subdir.name);
                    if (entry)
                        return [entry];
                    if (unresolvedPaths.has(subdirPath))
                        return [];
                    if (depthRemaining > 0) {
                        return await scanLevel(subdirPath, depthRemaining - 1);
                    }
                }
                catch (err) {
                    await markUnresolvedPath(subdirPath);
                    const code = err?.code;
                    if (!isExpectedScanError(code)) {
                        logger_1.logger.warn(`${shared_1.LOG_CONTEXT} Failed to inspect directory ${subdirPath}: ${err}`);
                    }
                }
                return [];
            }));
            return results.flat();
        };
        try {
            const gitSubdirs = await scanLevel(parentPath, MAX_DEPTH);
            return {
                gitSubdirs,
                ...(unresolvedPaths.size > 0 ? { unresolvedPaths: [...unresolvedPaths] } : {}),
            };
        }
        catch (err) {
            // The configured parent path is user-supplied, so failing to read it is
            // an environment condition rather than a bug: ENOENT when it's been moved
            // or deleted, and EPERM/EACCES when it sits behind macOS TCC (Documents,
            // Desktop) or has permissions we simply don't hold. Both surface to logs
            // and to `scanFailed` below; neither should pollute Sentry. (MAESTRO-VQ)
            const code = err?.code;
            if (!isExpectedScanError(code)) {
                void (0, sentry_1.captureException)(err);
            }
            logger_1.logger.error(`Failed to scan directory ${parentPath}: ${err}`, shared_1.LOG_CONTEXT);
            // Distinguish a failed scan from a successful "no subdirs" result so
            // the renderer doesn't bulk-flag every existing child session as removed.
            return { gitSubdirs: [], scanFailed: true };
        }
    }));
    // Watch a worktree directory for new worktrees
    // Note: File watching is not supported for SSH remote sessions.
    // Remote sessions will get success: true but isRemote: true flag indicating
    // watching is not active. The UI should periodically poll listWorktrees instead.
    electron_1.ipcMain.handle('git:watchWorktreeDirectory', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('watchWorktreeDirectory'), async (sessionId, worktreePath, sshRemoteId) => {
        // TODO: Remove debug logging after worktree detection is confirmed working
        logger_1.logger.warn(`[WT-DEBUG] watchWorktreeDirectory called: session=${sessionId} path=${worktreePath} ssh=${sshRemoteId}`);
        // SSH remote: file watching is not supported
        // Return success with isRemote flag so UI knows to poll instead
        if (sshRemoteId) {
            logger_1.logger.debug(`${shared_1.LOG_CONTEXT} Worktree watching not supported for SSH remote sessions. Session ${sessionId} should poll instead.`, shared_1.LOG_CONTEXT);
            return {
                success: true,
                isRemote: true,
                message: 'File watching not available for remote sessions. Use polling instead.',
            };
        }
        // Stop existing watcher if any - delete from map BEFORE awaiting close
        // to prevent race conditions with concurrent unwatch/watch IPC calls
        const existingWatcher = worktreeWatchers.get(sessionId);
        if (existingWatcher) {
            worktreeWatchers.delete(sessionId);
            await existingWatcher.close();
        }
        // Clear any pending debounce timers for this session
        for (const [key, timer] of worktreeWatchDebounceTimers) {
            if (key.startsWith(`${sessionId}:`)) {
                clearTimeout(timer);
                worktreeWatchDebounceTimers.delete(key);
            }
        }
        try {
            // Verify directory exists
            await promises_1.default.access(worktreePath);
            // Watch one level deep so worktrees from slash-named branches
            // (e.g. "fix/worktree-removal" → <basePath>/fix/worktree-removal)
            // also fire addDir/unlinkDir events. The addDir handler validates
            // every candidate via `is-inside-work-tree` + `show-toplevel`, so
            // the intermediate group directory (e.g. "fix") is rejected and
            // only the actual worktree is reported as discovered.
            const watcher = chokidar_1.default.watch(worktreePath, {
                ignored: [
                    (0, watcher_ignore_1.ignoreDotfilesUnder)(worktreePath), // Ignore dotfiles below the root, not above it
                    watcher_ignore_1.WINDOWS_LOCKED_SYSTEM_FILES,
                ],
                persistent: true,
                ignoreInitial: true,
                depth: 1,
            });
            // Handler for directory additions
            watcher.on('addDir', async (dirPath) => {
                // TODO: Remove debug logging after worktree detection is confirmed working
                logger_1.logger.warn(`[WT-DEBUG] addDir event: ${dirPath}`);
                // Skip the root directory itself
                if (dirPath === worktreePath)
                    return;
                // Per-directory debounce so multiple near-simultaneous worktree
                // additions each get their own validation pipeline
                const debounceKey = `${sessionId}:${dirPath}`;
                const existingTimer = worktreeWatchDebounceTimers.get(debounceKey);
                if (existingTimer) {
                    clearTimeout(existingTimer);
                }
                const timer = setTimeout(async () => {
                    try {
                        worktreeWatchDebounceTimers.delete(debounceKey);
                        // Maestro just created this worktree itself (`git:worktreeSetup`),
                        // and the renderer that asked for it is already building the child
                        // session. This event is broadcast to every renderer - each
                        // Electron window and every web-desktop bridge client - so letting
                        // it through has each of the others mint a rival child at the same
                        // path under the same parent (issue #1506). Suppress it here, at
                        // the one place all of them share.
                        if ((0, worktreeCreationMarks_1.isWorktreeCreatedByMaestro)(dirPath)) {
                            logger_1.logger.warn(`[WT-DEBUG] SKIPPED ${dirPath}: created by Maestro`);
                            return;
                        }
                        // Check if this new directory is a git worktree
                        const isInsideWorkTree = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--is-inside-work-tree'], dirPath);
                        if (isInsideWorkTree.exitCode !== 0) {
                            logger_1.logger.warn(`[WT-DEBUG] REJECTED ${dirPath}: not inside work tree (exit=${isInsideWorkTree.exitCode} stderr=${isInsideWorkTree.stderr})`);
                            return;
                        }
                        // Verify this IS a worktree/repo root, not a subdirectory inside one
                        const toplevelResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--show-toplevel'], dirPath);
                        if (toplevelResult.exitCode !== 0) {
                            logger_1.logger.warn(`[WT-DEBUG] REJECTED ${dirPath}: show-toplevel failed (exit=${toplevelResult.exitCode})`);
                            return;
                        }
                        // Use realpath so symlinked base paths (e.g. /home/user/work →
                        // /data/work on Linux, NTFS junctions on Windows) match git's
                        // canonical toplevel output.
                        const resolvedDir = await promises_1.default.realpath(dirPath).catch(() => path_1.default.resolve(dirPath));
                        const resolvedToplevel = await promises_1.default
                            .realpath(toplevelResult.stdout.trim())
                            .catch(() => path_1.default.resolve(toplevelResult.stdout.trim()));
                        if (resolvedDir !== resolvedToplevel) {
                            logger_1.logger.warn(`[WT-DEBUG] REJECTED ${dirPath}: not repo root (resolved=${resolvedDir} toplevel=${resolvedToplevel})`);
                            return;
                        }
                        // Re-check against the realpath: a symlinked basePath (or an
                        // NTFS junction) means the watcher's `dirPath` and the path the
                        // renderer asked `worktreeSetup` for can be spellings of the same
                        // directory, and only one of them is marked.
                        if ((0, worktreeCreationMarks_1.isWorktreeCreatedByMaestro)(resolvedDir)) {
                            logger_1.logger.warn(`[WT-DEBUG] SKIPPED ${dirPath}: created by Maestro (realpath)`);
                            return;
                        }
                        // Get branch name
                        const branchResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], dirPath);
                        const branch = branchResult.exitCode === 0 ? branchResult.stdout.trim() : null;
                        // Skip main/master/HEAD branches
                        if (branch === 'main' || branch === 'master' || branch === 'HEAD') {
                            logger_1.logger.warn(`[WT-DEBUG] REJECTED ${dirPath}: skippable branch ${branch}`);
                            return;
                        }
                        logger_1.logger.warn(`[WT-DEBUG] ACCEPTED ${dirPath}: branch=${branch}, emitting worktree:discovered`);
                        // Emit event to the renderer and web-desktop bridge clients
                        safeSend('worktree:discovered', {
                            sessionId,
                            worktree: {
                                path: dirPath,
                                name: path_1.default.basename(dirPath),
                                branch,
                            },
                        });
                        logger_1.logger.info(`${shared_1.LOG_CONTEXT} New worktree discovered: ${dirPath} (branch: ${branch})`);
                    }
                    catch (err) {
                        logger_1.logger.warn(`${shared_1.LOG_CONTEXT} Failed to inspect discovered worktree ${dirPath}: ${err}`);
                    }
                }, 500); // 500ms debounce
                worktreeWatchDebounceTimers.set(debounceKey, timer);
            });
            // Handler for directory removals (e.g., `git worktree remove` from CLI).
            //
            // With depth: 1 this can fire spuriously for an intermediate group
            // directory (e.g. <basePath>/fix) when its last nested worktree is
            // removed and the empty parent is cleaned up. We forward the event
            // regardless because (a) the dir is gone so we can't run git checks
            // to validate, and (b) the renderer's onWorktreeRemoved handler
            // already filters by registered child cwds - an unknown path is a
            // no-op, not a session removal. See useWorktreeHandlers.ts.
            watcher.on('unlinkDir', (dirPath) => {
                if (dirPath === worktreePath)
                    return;
                logger_1.logger.warn(`[WT-DEBUG] unlinkDir event: ${dirPath}`);
                logger_1.logger.info(`${shared_1.LOG_CONTEXT} Worktree directory removed: ${dirPath}`);
                // A deleted worktree is no longer a valid jump/diff target; flag
                // any non-terminal agent runs bound to it as stale (ISC-6.7/D12).
                (0, worktree_stale_1.markStaleForDeletedWorktreeUsingStore)(dirPath);
                safeSend('worktree:removed', {
                    sessionId,
                    worktreePath: dirPath,
                });
            });
            watcher.on('error', (error) => {
                logger_1.logger.error(`${shared_1.LOG_CONTEXT} Worktree watcher error for session ${sessionId}: ${error}`);
            });
            worktreeWatchers.set(sessionId, watcher);
            logger_1.logger.info(`${shared_1.LOG_CONTEXT} Started watching worktree directory: ${worktreePath} for session ${sessionId}`);
            return { success: true };
        }
        catch (err) {
            // ENOENT is expected when the worktree parent path has been moved
            // or deleted; the renderer surfaces this as "stale" - no need to
            // page Sentry on user filesystem state.
            const code = err?.code;
            if (code !== 'ENOENT') {
                void (0, sentry_1.captureException)(err);
            }
            logger_1.logger.error(`${shared_1.LOG_CONTEXT} Failed to watch worktree directory ${worktreePath}: ${err}`);
            return { success: false, error: String(err) };
        }
    }));
    // Stop watching a worktree directory
    electron_1.ipcMain.handle('git:unwatchWorktreeDirectory', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('unwatchWorktreeDirectory'), async (sessionId) => {
        // TODO: Remove debug logging after worktree detection is confirmed working
        logger_1.logger.warn(`[WT-DEBUG] unwatchWorktreeDirectory called: session=${sessionId} hasWatcher=${worktreeWatchers.has(sessionId)}`);
        const watcher = worktreeWatchers.get(sessionId);
        if (watcher) {
            // Delete from map BEFORE awaiting close to prevent a race condition:
            // React StrictMode double-fires effects, so unwatchWorktreeDirectory and
            // watchWorktreeDirectory can interleave. If we delete after await, the
            // unwatch can remove a NEW watcher that watchWorktreeDirectory just created.
            worktreeWatchers.delete(sessionId);
            await watcher.close();
            logger_1.logger.info(`${shared_1.LOG_CONTEXT} Stopped watching worktree directory for session ${sessionId}`);
        }
        // Clear any pending debounce timers for this session
        for (const [key, timer] of worktreeWatchDebounceTimers) {
            if (key.startsWith(`${sessionId}:`)) {
                clearTimeout(timer);
                worktreeWatchDebounceTimers.delete(key);
            }
        }
        return { success: true };
    }));
}
