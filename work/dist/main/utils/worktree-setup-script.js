"use strict";
/**
 * Worktree post-create setup script runner.
 *
 * Runs a user-configured shell command inside a freshly created git worktree so
 * per-machine bootstrap work (copying `.env.local` in, running `setup.sh`,
 * installing dependencies) happens automatically instead of by hand.
 *
 * The command comes from the agent's own worktree configuration - the user typed
 * it in the Worktree Configuration modal - so shell interpretation is the point,
 * not an injection vector. Nothing is ever read from the repository itself.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WORKTREE_SETUP_TIMEOUT_MS = void 0;
exports.buildSetupScriptEnv = buildSetupScriptEnv;
exports.resolveSetupShell = resolveSetupShell;
exports.runWorktreeSetupScript = runWorktreeSetupScript;
const execFile_1 = require("./execFile");
const remote_git_1 = require("./remote-git");
const getShellPath_1 = require("../runtime/getShellPath");
const spawnPath_1 = require("./spawnPath");
const platformDetection_1 = require("../../shared/platformDetection");
const logger_1 = require("./logger");
const LOG_CONTEXT = '[WorktreeSetup]';
/**
 * Hard ceiling on script runtime. A setup script that blocks on input (or waits
 * on a lock forever) would otherwise leave the new agent wedged with no signal.
 */
exports.WORKTREE_SETUP_TIMEOUT_MS = 10 * 60 * 1000;
/** Longest stdout/stderr tail handed back to the renderer for toasts and logs. */
const MAX_OUTPUT_CHARS = 4000;
/** Trim long output to a tail - the last lines are the ones that explain a failure. */
function tail(output) {
    if (output.length <= MAX_OUTPUT_CHARS)
        return output;
    return `...(truncated)\n${output.slice(-MAX_OUTPUT_CHARS)}`;
}
/**
 * Environment variables exposed to the setup script, so a single script can
 * serve every worktree instead of hard-coding paths.
 */
function buildSetupScriptEnv(context) {
    const env = {
        MAESTRO_WORKTREE_PATH: context.worktreePath,
        MAESTRO_WORKTREE_BRANCH: context.branchName,
        MAESTRO_MAIN_REPO_PATH: context.mainRepoPath,
    };
    if (context.baseBranch) {
        env.MAESTRO_BASE_BRANCH = context.baseBranch;
    }
    return env;
}
/**
 * Shell used to interpret the configured command. `cmd.exe /d /s /c` on Windows,
 * the user's login shell (falling back to `/bin/sh`) everywhere else.
 */
function resolveSetupShell() {
    if ((0, platformDetection_1.isWindows)()) {
        return {
            command: process.env.ComSpec || 'cmd.exe',
            args: (script) => ['/d', '/s', '/c', script],
        };
    }
    return {
        command: process.env.SHELL || '/bin/sh',
        args: (script) => ['-c', script],
    };
}
/**
 * Run the configured post-create setup script in a worktree.
 *
 * @param script Shell command to run; blank/whitespace means "not configured"
 * @param context Worktree paths and branch names, exposed as MAESTRO_* env vars
 * @param sshRemote When set, the worktree lives on a remote host and the script
 *                  runs there over SSH instead of locally
 */
async function runWorktreeSetupScript(script, context, sshRemote) {
    const trimmed = (script ?? '').trim();
    if (!trimmed) {
        return { success: true, ran: false, stdout: '', stderr: '' };
    }
    const env = buildSetupScriptEnv(context);
    logger_1.logger.info(`Running worktree setup script in ${context.worktreePath}${sshRemote ? ' (remote)' : ''}`, LOG_CONTEXT);
    let result;
    if (sshRemote) {
        result = await (0, remote_git_1.execShellRemote)(trimmed, sshRemote, {
            cwd: context.worktreePath,
            env,
            timeoutMs: exports.WORKTREE_SETUP_TIMEOUT_MS,
        });
    }
    else {
        const shell = resolveSetupShell();
        result = await (0, execFile_1.execFileNoThrow)(shell.command, shell.args(trimmed), context.worktreePath, {
            timeout: exports.WORKTREE_SETUP_TIMEOUT_MS,
            // GUI-launched Electron gets a truncated PATH on macOS, so tools the
            // script expects (node, npm, pnpm) would be missing. Same treatment
            // git:createPR gives the gh CLI.
            env: { ...process.env, ...env, PATH: await resolveLocalPath() },
        });
    }
    const stdout = tail(result.stdout ?? '');
    const stderr = tail(result.stderr ?? '');
    if (result.exitCode === 0) {
        return { success: true, ran: true, exitCode: 0, stdout, stderr };
    }
    logger_1.logger.warn(`Worktree setup script failed (exit ${result.exitCode}) in ${context.worktreePath}`, LOG_CONTEXT);
    return {
        success: false,
        ran: true,
        exitCode: result.exitCode,
        stdout,
        stderr,
        error: result.exitCode === 'ETIMEDOUT'
            ? `Setup script timed out after ${exports.WORKTREE_SETUP_TIMEOUT_MS / 1000}s`
            : stderr.trim() || `Setup script exited with code ${result.exitCode}`,
    };
}
/**
 * Login-shell PATH, falling back to the expanded spawn PATH when the probe
 * fails. Never the bare process PATH: a Dock/Finder launch inherits launchd's
 * `/usr/bin:/bin:/usr/sbin:/sbin`, which has no Homebrew (#1573). A missing
 * PATH would break most setup scripts, so this never throws.
 */
async function resolveLocalPath() {
    try {
        const shellPath = await (0, getShellPath_1.getShellPath)();
        if (shellPath)
            return shellPath;
    }
    catch {
        // Probe failed or timed out - fall through to the expanded PATH.
    }
    return (0, spawnPath_1.buildSpawnPath)();
}
