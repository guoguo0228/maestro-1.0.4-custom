"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerWorktreeHandlers = registerWorktreeHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const execFile_1 = require("../../../utils/execFile");
const logger_1 = require("../../../utils/logger");
const stores_1 = require("../../../stores");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const gitUtils_1 = require("../../../../shared/gitUtils");
const worktreePaths_1 = require("../../../../shared/worktreePaths");
const remote_git_1 = require("../../../utils/remote-git");
const worktree_stale_1 = require("../../../agent-run/worktree-stale");
const worktree_setup_script_1 = require("../../../utils/worktree-setup-script");
const branch_switch_guard_1 = require("../../../utils/branch-switch-guard");
const shared_1 = require("./shared");
const worktreeCreationMarks_1 = require("./worktreeCreationMarks");
/**
 * Look up the worktree path currently checked out on the given branch
 * by running `git worktree list --porcelain` against the local repo.
 *
 * Used to recover from `git worktree add` failures with the "already used /
 * already checked out" error: instead of bubbling up an opaque error, we
 * return the existing worktree path so callers can open it as a session.
 *
 * Stale registrations (where the directory was deleted manually without
 * `git worktree prune`) are filtered out by an `fs.access` check so callers
 * never get a path that points at nothing.
 *
 * @returns Absolute worktree path, or null if not found / stale
 */
async function findLocalWorktreeForBranch(mainRepoCwd, branchName) {
    const result = await (0, execFile_1.execFileNoThrow)('git', ['worktree', 'list', '--porcelain'], mainRepoCwd);
    if (result.exitCode !== 0)
        return null;
    const existingPath = (0, gitUtils_1.parseWorktreePathForBranch)(result.stdout, branchName);
    if (!existingPath)
        return null;
    try {
        await promises_1.default.access(existingPath);
        return existingPath;
    }
    catch {
        return null;
    }
}
/**
 * Mark both the caller-facing path and the spelling a filesystem watcher may
 * report when the parent traverses a symlink or Windows junction. The target
 * itself may not exist yet, so canonicalize its existing parent and append the
 * unchanged basename rather than calling realpath on the full target.
 *
 * @returns Every spelling marked, for callers that must release them on failure.
 */
async function markWorktreeCreationAliases(worktreePath) {
    const markedPaths = [worktreePath];
    (0, worktreeCreationMarks_1.markWorktreeCreatedByMaestro)(worktreePath);
    try {
        const physicalParent = await promises_1.default.realpath(path_1.default.dirname(worktreePath));
        const physicalAlias = path_1.default.join(physicalParent, path_1.default.basename(worktreePath));
        markedPaths.push(physicalAlias);
        (0, worktreeCreationMarks_1.markWorktreeCreatedByMaestro)(physicalAlias);
    }
    catch {
        // The lexical mark is still useful when the parent cannot be resolved.
    }
    return markedPaths;
}
/**
 * Register worktree lifecycle Git IPC handlers: worktreeInfo, worktreeSetup,
 * worktreeCheckout, listWorktrees, removeWorktree.
 *
 * Filesystem watching (scanWorktreeDirectory, watchWorktreeDirectory,
 * unwatchWorktreeDirectory) lives in ./worktreeWatch.ts instead - it carries
 * its own module-level watcher state and is a distinct concern from
 * create/checkout/list/remove.
 */
function registerWorktreeHandlers(deps) {
    // Git worktree operations for Auto Run parallelization
    // Get information about a worktree at a given path
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('git:worktreeInfo', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('worktreeInfo'), async (worktreePath, sshRemoteId) => {
        // SSH remote: dispatch to remote git operations
        if (sshRemoteId) {
            const sshConfig = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${shared_1.LOG_CONTEXT} worktreeInfo via SSH: ${worktreePath}`, shared_1.LOG_CONTEXT);
            const result = await (0, remote_git_1.worktreeInfoRemote)(worktreePath, sshConfig);
            if (!result.success || !result.data) {
                throw new Error(result.error || 'Remote worktreeInfo failed');
            }
            return result.data;
        }
        // Local execution (existing code)
        // Check if the path exists
        try {
            await promises_1.default.access(worktreePath);
        }
        catch {
            return { exists: false, isWorktree: false };
        }
        // Check if it's a git directory (could be main repo or worktree)
        const isInsideWorkTree = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--is-inside-work-tree'], worktreePath);
        if (isInsideWorkTree.exitCode !== 0) {
            return { exists: true, isWorktree: false };
        }
        // Run git queries in parallel to reduce latency
        const [gitDirResult, gitCommonDirResult, branchResult, repoRootResult] = await Promise.all([
            (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--git-dir'], worktreePath),
            (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--git-common-dir'], worktreePath),
            (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], worktreePath),
            (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--show-toplevel'], worktreePath),
        ]);
        if (gitDirResult.exitCode !== 0) {
            throw new Error('Failed to get git directory');
        }
        const gitDir = gitDirResult.stdout.trim();
        const gitCommonDir = gitCommonDirResult.exitCode === 0 ? gitCommonDirResult.stdout.trim() : gitDir;
        // If git-dir and git-common-dir are different, this is a worktree
        const isWorktree = gitDir !== gitCommonDir;
        const currentBranch = branchResult.exitCode === 0 ? branchResult.stdout.trim() : undefined;
        let repoRoot;
        if (isWorktree && gitCommonDir) {
            // For worktrees, we need to find the main repo root from the common dir
            // The common dir points to the .git folder of the main repo
            // The main repo root is the parent of the .git folder
            const commonDirAbs = path_1.default.isAbsolute(gitCommonDir)
                ? gitCommonDir
                : path_1.default.resolve(worktreePath, gitCommonDir);
            repoRoot = path_1.default.dirname(commonDirAbs);
        }
        else if (repoRootResult.exitCode === 0) {
            repoRoot = repoRootResult.stdout.trim();
        }
        return {
            exists: true,
            isWorktree,
            currentBranch,
            repoRoot,
        };
    }));
    // Create or reuse a worktree
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('git:worktreeSetup', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('worktreeSetup'), async (mainRepoCwd, worktreePath, branchName, sshRemoteId, baseBranch) => {
        // SSH remote: dispatch to remote git operations
        if (sshRemoteId) {
            const sshConfig = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${shared_1.LOG_CONTEXT} worktreeSetup via SSH: ${JSON.stringify({ mainRepoCwd, worktreePath, branchName, baseBranch })}`, shared_1.LOG_CONTEXT);
            const result = await (0, remote_git_1.worktreeSetupRemote)(mainRepoCwd, worktreePath, branchName, sshConfig, baseBranch);
            if (!result.success) {
                throw new Error(result.error || 'Remote worktreeSetup failed');
            }
            return result.data;
        }
        // Local execution (existing code)
        logger_1.logger.debug(`worktreeSetup called with: ${JSON.stringify({ mainRepoCwd, worktreePath, branchName, baseBranch })}`, shared_1.LOG_CONTEXT);
        // Resolve relative worktree paths from the same cwd Git uses. Resolving
        // from the Maestro process cwd would mark a different directory and let
        // the watcher broadcast the real one to every renderer (issue #1506).
        const resolvedMainRepo = path_1.default.resolve(mainRepoCwd);
        const resolvedWorktree = path_1.default.resolve(resolvedMainRepo, worktreePath);
        logger_1.logger.debug(`Resolved paths: ${JSON.stringify({ resolvedMainRepo, resolvedWorktree })}`, shared_1.LOG_CONTEXT);
        // Claim the path BEFORE `git worktree add` runs. The directory watcher
        // fires as soon as the directory appears, and the requesting renderer is
        // already creating the child session directly. Keep the mark only when
        // setup returns a usable worktree; otherwise an external retry during the
        // TTL must still be discoverable.
        const requestedMarks = await markWorktreeCreationAliases(resolvedWorktree);
        const retainedMarks = new Set();
        let keepRequestedMark = false;
        try {
            // Check if worktree path is inside the main repo (nested worktree)
            // This can cause issues because git and Claude Code search upward for .git
            // and may resolve to the parent repo instead of the worktree
            if (resolvedWorktree.startsWith(resolvedMainRepo + path_1.default.sep)) {
                return {
                    success: false,
                    error: 'Worktree path cannot be inside the main repository. Please use a sibling directory (e.g., ../my-worktree) instead.',
                };
            }
            // First check if the worktree path already exists
            let pathExists = true;
            try {
                await promises_1.default.access(resolvedWorktree);
                logger_1.logger.debug(`Path exists: ${resolvedWorktree}`, shared_1.LOG_CONTEXT);
            }
            catch {
                pathExists = false;
                logger_1.logger.debug(`Path does not exist: ${resolvedWorktree}`, shared_1.LOG_CONTEXT);
            }
            if (pathExists) {
                // Check if it's already a worktree of this repo
                const worktreeInfoResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--is-inside-work-tree'], resolvedWorktree);
                logger_1.logger.debug(`is-inside-work-tree result: ${JSON.stringify(worktreeInfoResult)}`, shared_1.LOG_CONTEXT);
                if (worktreeInfoResult.exitCode !== 0) {
                    // Path exists but isn't a git repo - check if it's empty and can be removed
                    const dirContents = await promises_1.default.readdir(resolvedWorktree);
                    logger_1.logger.debug(`Directory contents: ${JSON.stringify(dirContents)}`, shared_1.LOG_CONTEXT);
                    if (dirContents.length === 0) {
                        // Empty directory - remove it so we can create the worktree
                        logger_1.logger.debug(`Removing empty directory`, shared_1.LOG_CONTEXT);
                        await promises_1.default.rmdir(resolvedWorktree);
                        pathExists = false;
                    }
                    else {
                        logger_1.logger.debug(`Directory not empty, returning error`, shared_1.LOG_CONTEXT);
                        return {
                            success: false,
                            error: 'Path exists but is not a git worktree or repository (and is not empty)',
                        };
                    }
                }
            }
            if (pathExists) {
                // Get the common dir to check if it's the same repo (parallel)
                const [gitCommonDirResult, mainGitDirResult] = await Promise.all([
                    (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--git-common-dir'], resolvedWorktree),
                    (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--git-dir'], resolvedMainRepo),
                ]);
                if (gitCommonDirResult.exitCode === 0 && mainGitDirResult.exitCode === 0) {
                    const worktreeCommonDir = path_1.default.resolve(resolvedWorktree, gitCommonDirResult.stdout.trim());
                    const mainGitDir = path_1.default.resolve(resolvedMainRepo, mainGitDirResult.stdout.trim());
                    // Normalize paths for comparison
                    const normalizedWorktreeCommon = path_1.default.normalize(worktreeCommonDir);
                    const normalizedMainGit = path_1.default.normalize(mainGitDir);
                    if (normalizedWorktreeCommon !== normalizedMainGit) {
                        return { success: false, error: 'Worktree path belongs to a different repository' };
                    }
                }
                // Get current branch in the existing worktree
                const currentBranchResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], resolvedWorktree);
                const currentBranch = currentBranchResult.exitCode === 0 ? currentBranchResult.stdout.trim() : '';
                keepRequestedMark = true;
                return {
                    success: true,
                    created: false,
                    currentBranch,
                    requestedBranch: branchName,
                    branchMismatch: currentBranch !== branchName && branchName !== '',
                };
            }
            // Worktree doesn't exist, create it
            // First check if the branch exists
            const branchExistsResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--verify', branchName], mainRepoCwd);
            const branchExists = branchExistsResult.exitCode === 0;
            let createResult;
            if (branchExists) {
                // Branch exists, just add worktree pointing to it. baseBranch is
                // ignored here because the existing branch already has its own commit.
                createResult = await (0, execFile_1.execFileNoThrow)('git', ['worktree', 'add', worktreePath, branchName], mainRepoCwd);
            }
            else if (baseBranch) {
                // Branch doesn't exist; create it from the requested base branch.
                // `git worktree add -b <new> <path> <base>` is the explicit form.
                createResult = await (0, execFile_1.execFileNoThrow)('git', ['worktree', 'add', '-b', branchName, worktreePath, baseBranch], mainRepoCwd);
            }
            else {
                // Branch doesn't exist and no base specified; defaults to current HEAD
                // of the main repo (preserves pre-baseBranch behavior).
                createResult = await (0, execFile_1.execFileNoThrow)('git', ['worktree', 'add', '-b', branchName, worktreePath], mainRepoCwd);
            }
            if (createResult.exitCode !== 0) {
                // Recover from "already used / already checked out" - the branch is
                // already registered with another worktree on disk. Resolve that path
                // from `git worktree list --porcelain` so the caller can open it.
                const errMsg = createResult.stderr || '';
                if ((0, gitUtils_1.isWorktreeAlreadyUsedError)(errMsg)) {
                    const existingPath = await findLocalWorktreeForBranch(mainRepoCwd, branchName);
                    if (existingPath) {
                        // The caller opens this path instead of the one it requested, so
                        // it needs the same suppression the requested path already got.
                        const existingMarks = await markWorktreeCreationAliases(existingPath);
                        for (const existingMark of existingMarks) {
                            retainedMarks.add((0, worktreePaths_1.normalizeWorktreePath)(existingMark));
                        }
                        return {
                            success: true,
                            created: false,
                            alreadyExisted: true,
                            existingPath,
                            currentBranch: branchName,
                            requestedBranch: branchName,
                            branchMismatch: false,
                        };
                    }
                }
                return { success: false, error: createResult.stderr || 'Failed to create worktree' };
            }
            keepRequestedMark = true;
            return {
                success: true,
                created: true,
                currentBranch: branchName,
                requestedBranch: branchName,
                branchMismatch: false,
            };
        }
        finally {
            if (!keepRequestedMark) {
                for (const markedPath of requestedMarks) {
                    if (!retainedMarks.has((0, worktreePaths_1.normalizeWorktreePath)(markedPath))) {
                        (0, worktreeCreationMarks_1.clearWorktreeCreatedByMaestro)(markedPath);
                    }
                }
            }
        }
    }));
    // Run the agent's configured post-create setup script inside a new worktree.
    // Callers invoke this right after `worktreeSetup` reports a freshly created
    // worktree; a blank script is a no-op (ran: false).
    // Supports SSH remote execution via optional sshRemoteId parameter.
    electron_1.ipcMain.handle('git:worktreeRunSetup', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('worktreeRunSetup'), async (script, context, sshRemoteId) => {
        let sshConfig;
        if (sshRemoteId) {
            sshConfig = (0, stores_1.getSshRemoteById)(sshRemoteId);
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
        }
        return (0, worktree_setup_script_1.runWorktreeSetupScript)(script, context, sshConfig);
    }));
    // Checkout a branch in a worktree (with uncommitted changes check)
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('git:worktreeCheckout', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('worktreeCheckout'), async (worktreePath, branchName, createIfMissing, sshRemoteId) => {
        const guardRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        const blocker = await (0, branch_switch_guard_1.branchSwitchBlocker)(deps, worktreePath, guardRemote, guardRemote ? worktreePath : undefined);
        if (blocker)
            return { success: false, hasUncommittedChanges: false, error: blocker };
        // SSH remote: dispatch to remote git operations
        if (sshRemoteId) {
            const sshConfig = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${shared_1.LOG_CONTEXT} worktreeCheckout via SSH: ${JSON.stringify({ worktreePath, branchName, createIfMissing })}`, shared_1.LOG_CONTEXT);
            const result = await (0, remote_git_1.worktreeCheckoutRemote)(worktreePath, branchName, createIfMissing, sshConfig);
            if (!result.success) {
                throw new Error(result.error || 'Remote worktreeCheckout failed');
            }
            return result.data;
        }
        // Local execution (existing code)
        // Check for uncommitted changes
        const statusResult = await (0, execFile_1.execFileNoThrow)('git', ['status', '--porcelain'], worktreePath);
        if (statusResult.exitCode !== 0) {
            return {
                success: false,
                hasUncommittedChanges: false,
                error: 'Failed to check git status',
            };
        }
        const uncommittedChanges = statusResult.stdout.trim().length > 0;
        if (uncommittedChanges) {
            return {
                success: false,
                hasUncommittedChanges: true,
                error: 'Worktree has uncommitted changes. Please commit or stash them first.',
            };
        }
        // Check if branch exists
        const branchExistsResult = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--verify', branchName], worktreePath);
        const branchExists = branchExistsResult.exitCode === 0;
        let checkoutResult;
        if (branchExists) {
            checkoutResult = await (0, execFile_1.execFileNoThrow)('git', ['checkout', branchName], worktreePath);
        }
        else if (createIfMissing) {
            checkoutResult = await (0, execFile_1.execFileNoThrow)('git', ['checkout', '-b', branchName], worktreePath);
        }
        else {
            return {
                success: false,
                hasUncommittedChanges: false,
                error: `Branch '${branchName}' does not exist`,
            };
        }
        if (checkoutResult.exitCode !== 0) {
            return {
                success: false,
                hasUncommittedChanges: false,
                error: checkoutResult.stderr || 'Checkout failed',
            };
        }
        return { success: true, hasUncommittedChanges: false };
    }));
    // List all worktrees for a git repository
    // Supports SSH remote execution via optional sshRemoteId parameter
    electron_1.ipcMain.handle('git:listWorktrees', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('listWorktrees'), async (cwd, sshRemoteId, basePath, sessionPaths) => {
        // SSH remote: dispatch to remote git operations
        if (sshRemoteId) {
            const sshConfig = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
            if (!sshConfig) {
                throw new Error(`SSH remote not found: ${sshRemoteId}`);
            }
            logger_1.logger.debug(`${shared_1.LOG_CONTEXT} listWorktrees via SSH: ${cwd}`, shared_1.LOG_CONTEXT);
            let resolvedPaths;
            if (basePath !== undefined) {
                const resolved = await (0, remote_git_1.resolveWorktreePathsRemote)(cwd, basePath, sshConfig, []);
                if (!resolved.success || !resolved.data) {
                    throw new Error(resolved.error || 'Could not resolve remote worktree paths');
                }
                resolvedPaths = {
                    resolvedCwd: resolved.data.resolvedCwd,
                    resolvedBasePath: resolved.data.resolvedBasePath,
                };
            }
            const result = await (0, remote_git_1.listWorktreesRemote)(resolvedPaths?.resolvedCwd || cwd, sshConfig);
            if (!result.success) {
                if (!resolvedPaths)
                    return { worktrees: [] };
                throw new Error(result.error || 'Remote listWorktrees failed');
            }
            if (!resolvedPaths)
                return { worktrees: result.data };
            // Resolve the registry's raw aliases through the same filesystem probe
            // as saved children, so a migrated group has one physical identity.
            const requestedPaths = new Set(sessionPaths ?? []);
            const aliases = await (0, remote_git_1.resolveWorktreeAliasesRemote)([
                ...new Set([
                    ...requestedPaths,
                    ...(result.data ?? []).filter((entry) => !entry.isBare).map((entry) => entry.path),
                ]),
            ], sshConfig);
            if (!aliases.success || !aliases.data) {
                throw new Error(aliases.error || 'Could not resolve remote worktree aliases');
            }
            const physicalPaths = aliases.data.resolvedSessionPaths ?? {};
            const missingPaths = new Set(aliases.data.missingSessionPaths ?? []);
            const unresolvedPaths = new Set(aliases.data.unresolvedSessionPaths ?? []);
            const resolvedSessionPaths = Object.fromEntries(Object.entries(physicalPaths).filter(([alias]) => requestedPaths.has(alias)));
            const missingSessionPaths = [...missingPaths].filter((alias) => requestedPaths.has(alias));
            const unresolvedSessionPaths = [...unresolvedPaths].filter((alias) => requestedPaths.has(alias));
            const worktrees = (result.data ?? []).map((entry) => {
                if (entry.isBare)
                    return entry;
                return {
                    ...entry,
                    ...(physicalPaths[entry.path] ? { resolvedPath: physicalPaths[entry.path] } : {}),
                    ...(missingPaths.has(entry.path) ? { pathMissing: true } : {}),
                    ...(unresolvedPaths.has(entry.path) ? { pathUnresolved: true } : {}),
                };
            });
            return {
                worktrees,
                ...resolvedPaths,
                ...(Object.keys(resolvedSessionPaths).length > 0 ? { resolvedSessionPaths } : {}),
                ...(missingSessionPaths.length > 0 ? { missingSessionPaths } : {}),
                ...(unresolvedSessionPaths.length > 0 ? { unresolvedSessionPaths } : {}),
            };
        }
        // Local execution (existing code)
        // Run git worktree list --porcelain for machine-readable output
        const result = await (0, execFile_1.execFileNoThrow)('git', ['worktree', 'list', '--porcelain'], cwd);
        if (result.exitCode !== 0) {
            // Not a git repo or no worktree support
            return { worktrees: [] };
        }
        // Parse porcelain output:
        // worktree /path/to/worktree
        // HEAD abc123
        // branch refs/heads/branch-name
        // (blank line separates entries)
        const worktrees = [];
        const lines = result.stdout.split('\n');
        let current = {};
        for (const line of lines) {
            if (line.startsWith('worktree ')) {
                current.path = line.substring(9);
            }
            else if (line.startsWith('HEAD ')) {
                current.head = line.substring(5);
            }
            else if (line.startsWith('branch ')) {
                // Extract branch name from refs/heads/branch-name
                const branchRef = line.substring(7);
                current.branch = branchRef.replace('refs/heads/', '');
            }
            else if (line === 'bare') {
                current.isBare = true;
            }
            else if (line === 'detached') {
                current.branch = null; // Detached HEAD
            }
            else if (line === '' && current.path) {
                // End of entry
                worktrees.push({
                    path: current.path,
                    head: current.head || '',
                    branch: current.branch ?? null,
                    isBare: current.isBare || false,
                });
                current = {};
            }
        }
        // Handle last entry if no trailing newline
        if (current.path) {
            worktrees.push({
                path: current.path,
                head: current.head || '',
                branch: current.branch ?? null,
                isBare: current.isBare || false,
            });
        }
        return { worktrees };
    }));
    // Remove a worktree directory from disk
    // Uses `git worktree remove` if it's a git worktree, or falls back to recursive delete
    electron_1.ipcMain.handle('git:removeWorktree', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('removeWorktree'), async (worktreePath, force = false) => {
        try {
            // First check if the directory exists
            await promises_1.default.access(worktreePath);
            // Try to use git worktree remove first (cleanest approach)
            const args = force
                ? ['worktree', 'remove', '--force', worktreePath]
                : ['worktree', 'remove', worktreePath];
            const gitResult = await (0, execFile_1.execFileNoThrow)('git', args, worktreePath);
            if (gitResult.exitCode === 0) {
                logger_1.logger.info(`${shared_1.LOG_CONTEXT} Removed worktree via git: ${worktreePath}`);
                (0, worktree_stale_1.markStaleForDeletedWorktreeUsingStore)(worktreePath);
                return { success: true };
            }
            // If git worktree remove failed (maybe not a worktree or has changes), try force removal
            if (!force) {
                // Check if there are uncommitted changes
                const statusResult = await (0, execFile_1.execFileNoThrow)('git', ['status', '--porcelain'], worktreePath);
                if (statusResult.exitCode === 0 && statusResult.stdout.trim().length > 0) {
                    return {
                        success: false,
                        error: 'Worktree has uncommitted changes. Use force option to delete anyway.',
                        hasUncommittedChanges: true,
                    };
                }
            }
            // Fall back to recursive directory removal
            await promises_1.default.rm(worktreePath, { recursive: true, force: true });
            logger_1.logger.info(`${shared_1.LOG_CONTEXT} Removed worktree directory: ${worktreePath}`);
            (0, worktree_stale_1.markStaleForDeletedWorktreeUsingStore)(worktreePath);
            return { success: true };
        }
        catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            logger_1.logger.error(`${shared_1.LOG_CONTEXT} Failed to remove worktree ${worktreePath}: ${errorMessage}`);
            return { success: false, error: errorMessage };
        }
    }));
}
