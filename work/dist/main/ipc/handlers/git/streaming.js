"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerStreamingHandlers = registerStreamingHandlers;
const electron_1 = require("electron");
const execFile_1 = require("../../../utils/execFile");
const remote_git_1 = require("../../../utils/remote-git");
const ssh_command_builder_1 = require("../../../utils/ssh-command-builder");
const logger_1 = require("../../../utils/logger");
const stores_1 = require("../../../stores");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const getShellPath_1 = require("../../../runtime/getShellPath");
const sentry_1 = require("../../../utils/sentry");
const safe_send_1 = require("../../../utils/safe-send");
const stringUtils_1 = require("../../../../shared/stringUtils");
const branch_switch_guard_1 = require("../../../utils/branch-switch-guard");
const shared_1 = require("./shared");
// Cancel callbacks for in-flight streaming git commands, keyed by runId.
const streamingGitRuns = new Map();
/**
 * runIds cancelled before their process existed.
 *
 * Startup is not instant - resolving the shell PATH, building the SSH command
 * and reading the branch for `--set-upstream` all await first - and Cancel is
 * clickable that whole time. Without this, an early Cancel found no handle,
 * silently did nothing, and the command then ran to completion anyway.
 */
const pendingGitCancels = new Set();
/**
 * Build the argv for a streaming git operation.
 *
 * `--progress` is required because git suppresses transfer progress when stdout
 * isn't a TTY, which is exactly our case - without it the modal would sit blank
 * until the command finished.
 *
 * `-c color.ui=always` is the same story for color: git falls back to `auto`,
 * which means "only when stdout is a terminal", so a pipe gets plain text. The
 * runner modal renders ANSI, so forcing it on is what makes a rejected push read
 * red instead of reading like the rest of the transfer log.
 */
function buildStreamingGitArgs(operation, branch, setUpstream) {
    const color = ['-c', 'color.ui=always'];
    if (operation === 'push') {
        return setUpstream && branch
            ? [...color, 'push', '--progress', '--set-upstream', 'origin', branch]
            : [...color, 'push', '--progress'];
    }
    return [...color, operation, '--progress'];
}
/**
 * Turn a failed run's stderr into text a plain-text surface can show.
 *
 * The run itself is asked for color (`-c color.ui=always` above, FORCE_COLOR for
 * the hooks), because the console renders ANSI. The `error` field does not go to
 * that console: it goes to the failure toast and the modal footer, both of which
 * are plain `<div>`s, so the escape bytes surface as literal `[33m` in front of
 * every word a pre-push hook colored.
 *
 * Carriage returns get the same treatment. `--progress` draws a counter by
 * overwriting one line, and without a terminal to overwrite, every intermediate
 * percentage would be concatenated into the message.
 */
function plainGitErrorText(stderr) {
    return (0, stringUtils_1.processCarriageReturns)((0, stringUtils_1.stripAnsiCodes)(stderr))
        .split('\n')
        .map((line) => line.trimEnd())
        .join('\n')
        .trim();
}
/**
 * Run a network git operation, forwarding output to the requesting window as it
 * arrives and resolving once the process exits.
 */
async function runStreamingGitCommand(event, options) {
    const { runId, operation, cwd, sshRemoteId, remoteCwd, setUpstream = false } = options;
    const sshRemote = sshRemoteId ? (0, stores_1.getSshRemoteById)(sshRemoteId) : undefined;
    // The user explicitly opted into SSH - running against the local repo instead
    // would push/pull the wrong tree, so fail loudly.
    if (sshRemoteId && !sshRemote) {
        return {
            success: false,
            exitCode: 1,
            cancelled: false,
            error: `SSH remote not found: ${sshRemoteId}`,
        };
    }
    const effectiveRemoteCwd = sshRemote ? remoteCwd || cwd : undefined;
    // `--set-upstream` needs the branch name spelled out.
    let branch = null;
    if (operation === 'push' && setUpstream) {
        const branchResult = await (0, remote_git_1.execGit)(['rev-parse', '--abbrev-ref', 'HEAD'], cwd, sshRemote, effectiveRemoteCwd);
        branch = branchResult.exitCode === 0 ? branchResult.stdout.trim() : null;
        if (!branch) {
            return {
                success: false,
                exitCode: 1,
                cancelled: false,
                error: 'Could not determine the current branch to set upstream for',
            };
        }
    }
    const gitArgs = buildStreamingGitArgs(operation, branch, setUpstream);
    // Push and pull read (pre-push hook) or write (merge) the working tree, so a
    // branch switch must wait for them. Fetch only touches refs.
    const releaseSync = operation === 'fetch'
        ? () => { }
        : await (0, branch_switch_guard_1.beginRemoteSync)(operation, cwd, sshRemote, effectiveRemoteCwd);
    try {
        return await spawnStreamingGitCommand(event, {
            runId,
            operation,
            cwd,
            sshRemote,
            effectiveRemoteCwd,
            gitArgs,
        });
    }
    finally {
        releaseSync();
    }
}
async function spawnStreamingGitCommand(event, options) {
    const { runId, operation, cwd, sshRemote, effectiveRemoteCwd, gitArgs } = options;
    // Full shell PATH so git hooks (Husky pre-push running npm, etc.) resolve
    // their tooling, and GIT_TERMINAL_PROMPT=0 so a missing credential fails
    // fast with a readable error instead of hanging on a prompt nobody can see.
    //
    // FORCE_COLOR / CLICOLOR_FORCE are for what those hooks run. A pre-push suite
    // is usually the longest, densest thing in this console, and every one of
    // those tools checks `isTTY` before coloring - which we are not - so without
    // these the failing test is the same gray as the 400 passing ones.
    let env = {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        FORCE_COLOR: '1',
        CLICOLOR_FORCE: '1',
    };
    try {
        const shellPath = await (0, getShellPath_1.getShellPath)();
        if (shellPath)
            env = { ...env, PATH: shellPath };
    }
    catch (error) {
        (0, sentry_1.captureMessage)(`git:runCommand falling back to default PATH: ${error instanceof Error ? error.message : String(error)}`, 'warning');
    }
    let command = 'git';
    let args = gitArgs;
    let spawnCwd = cwd;
    if (sshRemote) {
        const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, {
            command: 'git',
            args: gitArgs,
            cwd: effectiveRemoteCwd,
            env: sshRemote.remoteEnv,
        });
        command = sshCommand.command;
        args = sshCommand.args;
        // The remote cwd is applied inside the SSH payload; the local process
        // shouldn't inherit a path that may not exist on this machine.
        spawnCwd = undefined;
    }
    const send = (chunk, stream) => {
        (0, safe_send_1.sendToInvoker)(event, 'git:commandOutput', { runId, stream, chunk });
    };
    const handle = (0, execFile_1.execFileStreaming)(command, args, {
        cwd: spawnCwd,
        env,
        onChunk: send,
    });
    streamingGitRuns.set(runId, handle.cancel);
    // Cancel may have arrived while we were still setting up.
    if (pendingGitCancels.delete(runId))
        handle.cancel();
    try {
        const result = await handle.result;
        const cancelled = result.exitCode === 'SIGTERM';
        return {
            success: result.exitCode === 0,
            exitCode: result.exitCode,
            cancelled,
            error: result.exitCode === 0 || cancelled
                ? undefined
                : plainGitErrorText(result.stderr) || `git ${operation} exited with ${result.exitCode}`,
        };
    }
    finally {
        streamingGitRuns.delete(runId);
        pendingGitCancels.delete(runId);
    }
}
/**
 * Register the streaming remote-sync Git IPC handlers: runCommand, cancelCommand.
 *
 * These are the only git operations the user watches happen: they hit the
 * network, can take a while, and their progress output is the point. Instead
 * of buffering, the child's stdout/stderr are forwarded chunk-by-chunk to the
 * requesting window on `git:commandOutput` so the Git command modal can
 * render a live console.
 */
function registerStreamingHandlers() {
    electron_1.ipcMain.handle('git:runCommand', async (event, options) => {
        const { runId, operation, cwd, sshRemoteId, remoteCwd, setUpstream } = options;
        try {
            return await runStreamingGitCommand(event, {
                runId,
                operation,
                cwd,
                sshRemoteId,
                remoteCwd,
                setUpstream,
            });
        }
        catch (error) {
            logger_1.logger.error('runCommand error', shared_1.LOG_CONTEXT, {
                operation,
                message: error instanceof Error ? error.message : String(error),
            });
            return {
                success: false,
                exitCode: 1,
                cancelled: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });
    // Terminate an in-flight `git:runCommand` (the modal's Cancel button).
    electron_1.ipcMain.handle('git:cancelCommand', (0, ipcHandler_1.withIpcErrorLogging)((0, shared_1.handlerOpts)('cancelCommand'), async (runId) => {
        const cancel = streamingGitRuns.get(runId);
        if (!cancel) {
            // The run has not spawned yet, so remember the cancel and apply it
            // the moment it does. (A runId is single-use, so at worst this
            // records a cancel for a run that already finished.)
            pendingGitCancels.add(runId);
            return { success: true };
        }
        cancel();
        return { success: true };
    }));
}
