"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerBranchHandlers = registerBranchHandlers;
const electron_1 = require("electron");
const execFile_1 = require("../../../utils/execFile");
const remote_git_1 = require("../../../utils/remote-git");
const stores_1 = require("../../../stores");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const gitUtils_1 = require("../../../../shared/gitUtils");
const branch_switch_guard_1 = require("../../../utils/branch-switch-guard");
const shared_1 = require("./shared");
/**
 * Register branch/tag/repo-mutation Git IPC handlers: init, commitAll, branch,
 * branches, tags, switch, checkoutBranch, getDefaultBranch.
 */
function registerBranchHandlers(deps) {
    // Initialize a new git repository at the given directory.
    // Returns { success, error? }. Used by the agent-create UI to offer
    // `git init` when a chosen working directory isn't already a repo.
    electron_1.ipcMain.handle('git:init', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('init'), async (cwd, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        // Fail fast if an SSH remote was requested but can't be resolved -
        // otherwise we'd silently `git init` the wrong (local) directory.
        if (sshRemoteId && !sshRemote) {
            return {
                success: false,
                error: `SSH remote not found: ${sshRemoteId}`,
            };
        }
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const result = await (0, remote_git_1.execGit)(['init'], cwd, sshRemote, effectiveRemoteCwd);
        if (result.exitCode !== 0) {
            return {
                success: false,
                error: result.stderr?.trim() || 'git init failed',
            };
        }
        return { success: true };
    }));
    // Stage every change (new, modified, deleted) and commit it in one shot.
    // Used by Auto Run to checkpoint each iteration. Returns
    // { success, committed, commitHash?, error? }. A clean tree is NOT an error:
    // it resolves { success: true, committed: false } so callers can no-op
    // quietly. Commit failures (e.g. missing git identity, failing hooks) surface
    // as { success: false } so the caller can log without aborting its run.
    electron_1.ipcMain.handle('git:commitAll', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('commitAll'), async (cwd, message, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        // Fail fast if an SSH remote was requested but can't be resolved -
        // otherwise we'd silently commit in the wrong (local) directory.
        if (sshRemoteId && !sshRemote) {
            return {
                success: false,
                committed: false,
                error: `SSH remote not found: ${sshRemoteId}`,
            };
        }
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        // Stage everything first so the porcelain check below reflects the
        // full pending change set (including untracked files).
        const addResult = await (0, remote_git_1.execGit)(['add', '-A'], cwd, sshRemote, effectiveRemoteCwd);
        if (addResult.exitCode !== 0) {
            return {
                success: false,
                committed: false,
                error: addResult.stderr?.trim() || 'git add failed',
            };
        }
        // Nothing staged → clean tree, nothing to commit. Report success.
        const statusResult = await (0, remote_git_1.execGit)(['status', '--porcelain'], cwd, sshRemote, effectiveRemoteCwd);
        if (statusResult.exitCode === 0 && statusResult.stdout.trim() === '') {
            return { success: true, committed: false };
        }
        const commitResult = await (0, remote_git_1.execGit)(['commit', '-m', message], cwd, sshRemote, effectiveRemoteCwd);
        if (commitResult.exitCode !== 0) {
            return {
                success: false,
                committed: false,
                error: commitResult.stderr?.trim() || commitResult.stdout?.trim() || 'git commit failed',
            };
        }
        // Best-effort short hash for feedback/logging; absence is non-fatal.
        const hashResult = await (0, remote_git_1.execGit)(['rev-parse', '--short', 'HEAD'], cwd, sshRemote, effectiveRemoteCwd);
        const commitHash = hashResult.exitCode === 0 ? hashResult.stdout.trim() : undefined;
        return { success: true, committed: true, commitHash };
    }));
    electron_1.ipcMain.handle('git:branch', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('branch'), async (cwd, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const result = await (0, remote_git_1.execGitReadOnly)(['rev-parse', '--abbrev-ref', 'HEAD'], cwd, sshRemote, effectiveRemoteCwd);
        return (0, shared_1.readOnlyGitReply)(result, { trim: true });
    }));
    electron_1.ipcMain.handle('git:branches', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('branches'), async (cwd, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const result = await (0, remote_git_1.execGit)(['branch', '-a', '--format=%(refname:short)'], cwd, sshRemote, effectiveRemoteCwd);
        if (result.exitCode !== 0) {
            return { branches: [], stderr: result.stderr };
        }
        // Use shared parsing function
        const branches = (0, gitUtils_1.parseGitBranches)(result.stdout);
        return { branches };
    }));
    electron_1.ipcMain.handle('git:tags', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('tags'), async (cwd, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const result = await (0, remote_git_1.execGit)(['tag', '--list'], cwd, sshRemote, effectiveRemoteCwd);
        if (result.exitCode !== 0) {
            return { tags: [], stderr: result.stderr };
        }
        // Use shared parsing function
        const tags = (0, gitUtils_1.parseGitTags)(result.stdout);
        return { tags };
    }));
    // Switch to an existing branch in the current working tree.
    // Returns success=false with stderr text on failure (e.g., dirty working tree).
    electron_1.ipcMain.handle('git:switch', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('switch'), async (cwd, branchName, sshRemoteId, remoteCwd) => {
        // Reject flag-like names so a caller can't pass e.g. "-c new-branch" or "-C"
        // and have git interpret it as a switch flag. execFile blocks shell
        // injection but not flag injection.
        if (typeof branchName !== 'string' ||
            branchName.length === 0 ||
            branchName.startsWith('-')) {
            return {
                success: false,
                stdout: '',
                stderr: `Invalid branch name: ${branchName}`,
            };
        }
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const result = await (0, remote_git_1.execGit)(['switch', branchName], cwd, sshRemote, effectiveRemoteCwd);
        return {
            success: result.exitCode === 0,
            stdout: result.stdout,
            stderr: result.stderr,
        };
    }));
    // Switch the working tree to another branch. `createTracking` checks out a
    // remote-only branch (`git checkout -b <name> --track origin/<name>`), which
    // is what the branch switcher needs for branches that exist only on origin.
    electron_1.ipcMain.handle('git:checkoutBranch', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('checkoutBranch'), async (cwd, branch, createTracking, sshRemoteId, remoteCwd) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        // The user opted into SSH; silently checking out the local repo
        // instead would switch the wrong working tree.
        if (sshRemoteId && !sshRemote) {
            return { success: false, error: `SSH remote not found: ${sshRemoteId}` };
        }
        const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
        const blocker = await (0, branch_switch_guard_1.branchSwitchBlocker)(deps, cwd, sshRemote, effectiveRemoteCwd);
        if (blocker)
            return { success: false, error: blocker };
        const args = createTracking
            ? ['checkout', '-b', branch, '--track', `origin/${branch}`]
            : ['checkout', branch];
        const result = await (0, remote_git_1.execGit)(args, cwd, sshRemote, effectiveRemoteCwd);
        if (result.exitCode !== 0) {
            return {
                success: false,
                error: result.stderr?.trim() || result.stdout?.trim() || 'git checkout failed',
            };
        }
        // git checkout reports "Switched to branch 'x'" on stderr.
        return { success: true, output: (result.stderr || result.stdout).trim() };
    }));
    // Get the default branch name (main or master)
    electron_1.ipcMain.handle('git:getDefaultBranch', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getDefaultBranch'), async (cwd, sshRemoteId) => {
        const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
        if (sshRemoteId && !sshRemote) {
            throw new Error(`SSH remote not found: ${sshRemoteId}`);
        }
        const git = (args) => sshRemote ? (0, remote_git_1.execGit)(args, cwd, sshRemote, cwd) : (0, execFile_1.execFileNoThrow)('git', args, cwd);
        // First try to get the default branch from remote
        const remoteResult = await git(['remote', 'show', 'origin']);
        if (remoteResult.exitCode === 0) {
            // Parse "HEAD branch: main" from the output
            const match = remoteResult.stdout.match(/HEAD branch:\s*(\S+)/);
            if (match) {
                return { branch: match[1] };
            }
        }
        // Fallback: check if main or master exists locally
        const mainResult = await git(['rev-parse', '--verify', 'main']);
        if (mainResult.exitCode === 0) {
            return { branch: 'main' };
        }
        const masterResult = await git(['rev-parse', '--verify', 'master']);
        if (masterResult.exitCode === 0) {
            return { branch: 'master' };
        }
        throw new Error('Could not determine default branch');
    }));
}
