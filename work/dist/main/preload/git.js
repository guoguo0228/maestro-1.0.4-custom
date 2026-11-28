"use strict";
/**
 * Preload API for git operations
 *
 * Provides the window.maestro.git namespace for:
 * - Git status, diff, branch operations
 * - Git log and commit viewing
 * - Git worktree operations for Auto Run parallelization
 * - GitHub CLI integration (PR creation, gists)
 * - SSH remote support for all operations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createGitApi = createGitApi;
const electron_1 = require("electron");
/**
 * Creates the git API object for preload exposure
 */
function createGitApi() {
    return {
        /**
         * Get git status for a repository
         */
        status: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:status', cwd, sshRemoteId, remoteCwd),
        /**
         * Get git diff for a repository or specific file
         */
        diff: (cwd, file, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:diff', cwd, file, sshRemoteId, remoteCwd),
        /**
         * Check if a directory is a git repository
         */
        isRepo: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:isRepo', cwd, sshRemoteId, remoteCwd),
        /**
         * Initialize a new git repository at the given directory.
         */
        init: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:init', cwd, sshRemoteId, remoteCwd),
        /**
         * Stage all changes and commit them. A clean tree returns
         * { success: true, committed: false } (not an error).
         */
        commitAll: (cwd, message, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:commitAll', cwd, message, sshRemoteId, remoteCwd),
        /**
         * Get git diff numstat
         */
        numstat: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:numstat', cwd, sshRemoteId, remoteCwd),
        /**
         * Get current branch name
         */
        branch: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:branch', cwd, sshRemoteId, remoteCwd),
        /**
         * Get list of all branches
         */
        branches: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:branches', cwd, sshRemoteId, remoteCwd),
        /**
         * Get list of tags
         */
        tags: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:tags', cwd, sshRemoteId, remoteCwd),
        /**
         * Get remote URL
         */
        remote: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:remote', cwd, sshRemoteId, remoteCwd),
        /**
         * Get comprehensive git info (branch, remote, ahead/behind, changes)
         */
        info: (cwd, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:info', cwd, sshRemoteId, remoteCwd),
        /**
         * Get git log with optional limit and search
         */
        log: (cwd, options, sshRemoteId) => electron_1.ipcRenderer.invoke('git:log', cwd, options, sshRemoteId),
        /**
         * Get topology graph data (commits with parent hashes) for graph rendering
         */
        graph: (cwd, options, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:graph', cwd, options, sshRemoteId, remoteCwd),
        /**
         * Switch the current working tree to an existing branch.
         * Returns success=false on dirty working tree (stderr contains git's message).
         */
        switchBranch: (cwd, branchName, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:switch', cwd, branchName, sshRemoteId, remoteCwd),
        /**
         * Run a network git operation (pull/push/fetch), streaming its output.
         *
         * Subscribe with `onCommandOutput` BEFORE calling this: chunks start
         * arriving as soon as the child process writes them.
         */
        runCommand: (options) => electron_1.ipcRenderer.invoke('git:runCommand', options),
        /**
         * Terminate an in-flight `runCommand`.
         */
        cancelCommand: (runId) => electron_1.ipcRenderer.invoke('git:cancelCommand', runId),
        /**
         * Subscribe to streamed output from `runCommand`. Returns an unsubscribe.
         */
        onCommandOutput: (callback) => {
            const handler = (_event, data) => callback(data);
            electron_1.ipcRenderer.on('git:commandOutput', handler);
            return () => electron_1.ipcRenderer.removeListener('git:commandOutput', handler);
        },
        /**
         * Check out a branch in the session's working tree.
         * Pass `createTracking` for a branch that only exists on origin.
         */
        checkoutBranch: (cwd, branch, createTracking, sshRemoteId, remoteCwd) => electron_1.ipcRenderer.invoke('git:checkoutBranch', cwd, branch, createTracking, sshRemoteId, remoteCwd),
        /**
         * Get commit count
         */
        commitCount: (cwd, sshRemoteId) => electron_1.ipcRenderer.invoke('git:commitCount', cwd, sshRemoteId),
        /**
         * Show a specific commit
         */
        show: (cwd, hash, sshRemoteId) => electron_1.ipcRenderer.invoke('git:show', cwd, hash, sshRemoteId),
        /**
         * Show file content at a specific ref
         */
        showFile: (cwd, ref, filePath) => electron_1.ipcRenderer.invoke('git:showFile', cwd, ref, filePath),
        // Git worktree operations for Auto Run parallelization
        // All worktree operations support SSH remote execution via optional sshRemoteId parameter
        /**
         * Get worktree information
         */
        worktreeInfo: (worktreePath, sshRemoteId) => electron_1.ipcRenderer.invoke('git:worktreeInfo', worktreePath, sshRemoteId),
        /**
         * Get the root of a git repository
         */
        getRepoRoot: (cwd, sshRemoteId) => electron_1.ipcRenderer.invoke('git:getRepoRoot', cwd, sshRemoteId),
        /**
         * Setup a worktree (create if needed).
         *
         * `baseBranch` is honored only when the named branch does not already exist;
         * it is forwarded as the third positional arg to `git worktree add -b`.
         * Omitting it preserves the historical behavior of branching from the main
         * repo's current HEAD.
         */
        worktreeSetup: (mainRepoCwd, worktreePath, branchName, sshRemoteId, baseBranch) => electron_1.ipcRenderer.invoke('git:worktreeSetup', mainRepoCwd, worktreePath, branchName, sshRemoteId, baseBranch),
        /**
         * Run the configured post-create setup script inside a new worktree.
         * A blank script resolves to `{ success: true, ran: false }`.
         */
        worktreeRunSetup: (script, context, sshRemoteId) => electron_1.ipcRenderer.invoke('git:worktreeRunSetup', script, context, sshRemoteId),
        /**
         * Checkout a branch in a worktree
         */
        worktreeCheckout: (worktreePath, branchName, createIfMissing, sshRemoteId) => electron_1.ipcRenderer.invoke('git:worktreeCheckout', worktreePath, branchName, createIfMissing, sshRemoteId),
        /**
         * Create a GitHub PR
         */
        createPR: (worktreePath, baseBranch, title, body, ghPath, sshRemoteId) => electron_1.ipcRenderer.invoke('git:createPR', worktreePath, baseBranch, title, body, ghPath, sshRemoteId),
        /**
         * Get the default branch of a repository
         */
        getDefaultBranch: (cwd, sshRemoteId) => electron_1.ipcRenderer.invoke('git:getDefaultBranch', cwd, sshRemoteId),
        /**
         * Check if GitHub CLI is installed and authenticated
         */
        checkGhCli: (ghPath) => electron_1.ipcRenderer.invoke('git:checkGhCli', ghPath),
        /**
         * Create a GitHub Gist from file content
         */
        createGist: (filename, content, description, isPublic, ghPath) => electron_1.ipcRenderer.invoke('git:createGist', filename, content, description, isPublic, ghPath),
        /**
         * List all worktrees for a git repository
         * Supports SSH remote execution via optional sshRemoteId parameter
         * Passing basePath resolves SSH directory aliases for safe reconciliation.
         */
        listWorktrees: (cwd, sshRemoteId, basePath, sessionPaths) => electron_1.ipcRenderer.invoke('git:listWorktrees', cwd, sshRemoteId, basePath, sessionPaths),
        /**
         * Scan a directory for subdirectories that are git repositories or worktrees
         * Supports SSH remote execution via optional sshRemoteId parameter
         */
        scanWorktreeDirectory: (parentPath, sshRemoteId) => electron_1.ipcRenderer.invoke('git:scanWorktreeDirectory', parentPath, sshRemoteId),
        /**
         * Watch a worktree directory for new worktrees
         * Note: File watching is not available for SSH remote sessions.
         * For remote sessions, returns isRemote: true indicating polling should be used instead.
         */
        watchWorktreeDirectory: (sessionId, worktreePath, sshRemoteId) => electron_1.ipcRenderer.invoke('git:watchWorktreeDirectory', sessionId, worktreePath, sshRemoteId),
        /**
         * Stop watching a worktree directory
         */
        unwatchWorktreeDirectory: (sessionId) => electron_1.ipcRenderer.invoke('git:unwatchWorktreeDirectory', sessionId),
        /**
         * Remove a worktree directory from disk
         */
        removeWorktree: (worktreePath, force) => electron_1.ipcRenderer.invoke('git:removeWorktree', worktreePath, force),
        /**
         * Subscribe to discovered worktrees
         */
        onWorktreeDiscovered: (callback) => {
            const handler = (_event, data) => callback(data);
            electron_1.ipcRenderer.on('worktree:discovered', handler);
            return () => electron_1.ipcRenderer.removeListener('worktree:discovered', handler);
        },
        onWorktreeRemoved: (callback) => {
            const handler = (_event, data) => callback(data);
            electron_1.ipcRenderer.on('worktree:removed', handler);
            return () => electron_1.ipcRenderer.removeListener('worktree:removed', handler);
        },
    };
}
