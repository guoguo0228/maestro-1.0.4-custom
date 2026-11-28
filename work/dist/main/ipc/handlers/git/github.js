"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerGithubHandlers = registerGithubHandlers;
const electron_1 = require("electron");
const execFile_1 = require("../../../utils/execFile");
const logger_1 = require("../../../utils/logger");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const cliDetection_1 = require("../../../utils/cliDetection");
const getShellPath_1 = require("../../../runtime/getShellPath");
const sentry_1 = require("../../../utils/sentry");
const stores_1 = require("../../../stores");
const remote_git_1 = require("../../../utils/remote-git");
const ssh_command_builder_1 = require("../../../utils/ssh-command-builder");
const shared_1 = require("./shared");
/**
 * Register GitHub CLI integration Git IPC handlers: createPR, checkGhCli, createGist.
 */
function registerGithubHandlers() {
    // Create a PR from the worktree branch to a base branch
    // ghPath parameter allows specifying custom path to gh binary
    // sshRemoteId runs the push and `gh pr create` on that remote, where the worktree lives
    electron_1.ipcMain.handle('git:createPR', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('createPR'), async (worktreePath, baseBranch, title, body, ghPath, sshRemoteId) => {
        if (sshRemoteId) {
            const sshRemote = (0, stores_1.getSshRemoteById)(sshRemoteId);
            if (!sshRemote) {
                return { success: false, error: `SSH remote not found: ${sshRemoteId}` };
            }
            const pushResult = await (0, remote_git_1.execGitRemote)(['push', '-u', 'origin', 'HEAD'], {
                sshRemote,
                remoteCwd: worktreePath,
            });
            if (pushResult.exitCode !== 0) {
                return { success: false, error: `Failed to push branch: ${pushResult.stderr}` };
            }
            // ghPath points at the local binary, so the remote resolves gh from its own PATH.
            // The body goes through stdin: the SSH command line is logged.
            const ghRemote = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, {
                command: 'gh',
                args: ['pr', 'create', '--base', baseBranch, '--title', title, '--body-file', '-'],
                cwd: worktreePath,
            });
            const prResult = await (0, execFile_1.execFileNoThrow)(ghRemote.command, ghRemote.args, undefined, {
                input: body,
            });
            if (prResult.exitCode !== 0) {
                if (prResult.stderr.includes('command not found')) {
                    return {
                        success: false,
                        error: `GitHub CLI (gh) is not installed on ${sshRemote.name || sshRemote.host}. Please install it there to create PRs.`,
                    };
                }
                return { success: false, error: prResult.stderr || 'Failed to create PR' };
            }
            return { success: true, prUrl: prResult.stdout.trim() };
        }
        // Resolve gh CLI path (uses cached detection or custom path)
        const ghCommand = await (0, cliDetection_1.resolveGhPath)(ghPath);
        logger_1.logger.debug(`Using gh CLI at: ${ghCommand}`, shared_1.LOG_CONTEXT);
        // Build env with the user's full shell PATH so git hooks
        // (e.g. Husky pre-push running npm) can find Node/npm binaries
        let shellEnv;
        try {
            const shellPath = await (0, getShellPath_1.getShellPath)();
            if (shellPath) {
                shellEnv = { ...process.env, PATH: shellPath };
            }
        }
        catch (error) {
            (0, sentry_1.captureMessage)(`git:createPR falling back to default PATH: ${error instanceof Error ? error.message : String(error)}`, 'warning');
        }
        // First, push the current branch to origin
        const pushResult = await (0, execFile_1.execFileNoThrow)('git', ['push', '-u', 'origin', 'HEAD'], worktreePath, shellEnv);
        if (pushResult.exitCode !== 0) {
            return { success: false, error: `Failed to push branch: ${pushResult.stderr}` };
        }
        // Create the PR using gh CLI
        const prResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['pr', 'create', '--base', baseBranch, '--title', title, '--body', body], worktreePath, shellEnv);
        if (prResult.exitCode !== 0) {
            // Check if gh CLI is not installed
            if (prResult.stderr.includes('command not found') ||
                prResult.stderr.includes('not recognized')) {
                return {
                    success: false,
                    error: 'GitHub CLI (gh) is not installed. Please install it to create PRs.',
                };
            }
            return { success: false, error: prResult.stderr || 'Failed to create PR' };
        }
        // The PR URL is typically in stdout
        const prUrl = prResult.stdout.trim();
        return { success: true, prUrl };
    }));
    // Check if GitHub CLI (gh) is installed and authenticated
    // ghPath parameter allows specifying custom path to gh binary (e.g., /opt/homebrew/bin/gh)
    // Results are cached for 1 minute to avoid repeated subprocess calls
    electron_1.ipcMain.handle('git:checkGhCli', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('checkGhCli'), async (ghPath) => {
        // Resolve gh CLI path (uses cached detection or custom path). This comes
        // before the cache read because the cached verdict is keyed by the command
        // it was reached against.
        const ghCommand = await (0, cliDetection_1.resolveGhPath)(ghPath);
        // Check cache first (skip if custom path provided)
        if (!ghPath) {
            const cached = (0, cliDetection_1.getCachedGhStatus)(ghCommand);
            if (cached !== null) {
                logger_1.logger.debug(`Using cached gh CLI status: installed=${cached.installed}, authenticated=${cached.authenticated}`, shared_1.LOG_CONTEXT);
                return cached;
            }
        }
        logger_1.logger.debug(`Checking gh CLI at: ${ghCommand}`, shared_1.LOG_CONTEXT);
        // Check if gh is installed by running gh --version.
        // The expanded env is required, not optional: gh is frequently a shim
        // (asdf, mise, rbenv-style) that re-execs its parent tool, so it only runs
        // if that parent is on PATH. A GUI-launched Electron process does not
        // inherit the user's shell PATH, so probing without it reports a perfectly
        // good install as missing.
        const env = (0, cliDetection_1.getExpandedEnv)();
        const versionResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['--version'], undefined, env);
        if (versionResult.exitCode !== 0) {
            logger_1.logger.warn(`gh CLI not found at ${ghCommand}: exit=${versionResult.exitCode}, stderr=${versionResult.stderr}`, shared_1.LOG_CONTEXT);
            const result = { installed: false, authenticated: false };
            if (!ghPath)
                (0, cliDetection_1.setCachedGhStatus)(ghCommand, false, false);
            return result;
        }
        logger_1.logger.debug(`gh CLI found: ${versionResult.stdout.trim().split('\n')[0]}`, shared_1.LOG_CONTEXT);
        // Check if gh is authenticated by running gh auth status
        const authResult = await (0, execFile_1.execFileNoThrow)(ghCommand, ['auth', 'status'], undefined, env);
        const authenticated = authResult.exitCode === 0;
        logger_1.logger.debug(`gh auth status: ${authenticated ? 'authenticated' : 'not authenticated'}`, shared_1.LOG_CONTEXT);
        // Cache the result (only if not using custom path)
        if (!ghPath) {
            (0, cliDetection_1.setCachedGhStatus)(ghCommand, true, authenticated);
        }
        return { installed: true, authenticated };
    }));
    // Create a GitHub Gist from file content
    // Returns the gist URL on success
    electron_1.ipcMain.handle('git:createGist', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('createGist'), async (filename, content, description, isPublic, ghPath) => {
        // Resolve gh CLI path (uses cached detection or custom path)
        const ghCommand = await (0, cliDetection_1.resolveGhPath)(ghPath);
        logger_1.logger.debug(`Using gh CLI for gist creation at: ${ghCommand}`, shared_1.LOG_CONTEXT);
        // Create gist using gh CLI with stdin for content
        // gh gist create --filename <name> --desc <desc> [--public] -
        const args = ['gist', 'create', '--filename', filename];
        if (description) {
            args.push('--desc', description);
        }
        if (isPublic) {
            args.push('--public');
        }
        args.push('-'); // Read from stdin
        const gistResult = await (0, execFile_1.execFileNoThrow)(ghCommand, args, undefined, {
            input: content,
            env: (0, cliDetection_1.getExpandedEnv)(),
        });
        if (gistResult.exitCode !== 0) {
            // Check if gh CLI is not installed
            if (gistResult.stderr.includes('command not found') ||
                gistResult.stderr.includes('not recognized')) {
                return {
                    success: false,
                    error: 'GitHub CLI (gh) is not installed. Please install it to create gists.',
                };
            }
            // Check for authentication issues
            if (gistResult.stderr.includes('not logged') ||
                gistResult.stderr.includes('authentication')) {
                return {
                    success: false,
                    error: 'GitHub CLI is not authenticated. Please run "gh auth login" first.',
                };
            }
            return { success: false, error: gistResult.stderr || 'Failed to create gist' };
        }
        // The gist URL is typically in stdout
        const gistUrl = gistResult.stdout.trim();
        logger_1.logger.info(`${shared_1.LOG_CONTEXT} Created gist: ${gistUrl}`);
        return { success: true, gistUrl };
    }));
}
