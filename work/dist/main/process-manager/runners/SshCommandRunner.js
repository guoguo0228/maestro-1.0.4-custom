"use strict";
// src/main/process-manager/runners/SshCommandRunner.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.SshCommandRunner = void 0;
const child_process_1 = require("child_process");
const logger_1 = require("../../utils/logger");
const error_patterns_1 = require("../../parsers/error-patterns");
const shell_escape_1 = require("../../utils/shell-escape");
const cliDetection_1 = require("../../utils/cliDetection");
const pathUtils_1 = require("../../../shared/pathUtils");
const commandKill_1 = require("../utils/commandKill");
const sshOptions_1 = require("../../../shared/sshOptions");
const ssh_reachability_1 = require("../../ssh-reachability");
/** Exit code for a command we SIGKILLed. 128+9, the shell convention. */
const SIGKILL_EXIT_CODE = 137;
/**
 * Runs terminal commands on remote hosts via SSH.
 */
class SshCommandRunner {
    constructor(emitter) {
        this.emitter = emitter;
        /**
         * In-flight SSH commands keyed by sessionId. Killing the local `ssh` client
         * drops the channel, which terminates the remote command. Entries are
         * removed on exit. Mirrors LocalCommandRunner's registry.
         */
        this.running = new Map();
    }
    /**
     * Terminate an in-flight command started by `run()`.
     * Returns false when nothing is running under that sessionId.
     */
    cancel(sessionId) {
        const kill = this.running.get(sessionId);
        if (!kill)
            return false;
        kill();
        return true;
    }
    /**
     * Run a terminal command on a remote host via SSH
     */
    async run(sessionId, command, cwd, sshConfig, shellEnvVars) {
        // Build SSH arguments
        const sshArgs = [];
        // Force disable TTY allocation
        sshArgs.push('-T');
        // Private key - only add if explicitly provided
        // SSH will use ~/.ssh/config or ssh-agent if no key is specified
        if (sshConfig.privateKeyPath && sshConfig.privateKeyPath.trim()) {
            sshArgs.push('-i', (0, pathUtils_1.expandTilde)(sshConfig.privateKeyPath));
        }
        // Default SSH options for non-interactive operation, plus this remote's
        // overrides (ProxyCommand, a longer ConnectTimeout for a tunnelled host).
        sshArgs.push(...(0, sshOptions_1.buildSshOptionArgs)(sshConfig.sshOptions));
        // Port specification
        if (!sshConfig.useSshConfig || sshConfig.port !== 22) {
            sshArgs.push('-p', sshConfig.port.toString());
        }
        // Build destination - use user@host if username provided, otherwise just host
        // SSH will use current user or ~/.ssh/config User directive if no username specified
        if (sshConfig.username && sshConfig.username.trim()) {
            sshArgs.push(`${sshConfig.username}@${sshConfig.host}`);
        }
        else {
            sshArgs.push(sshConfig.host);
        }
        // Determine the working directory on the remote. Rendered through the
        // tilde-aware escaper below: the old single-quoted `'~'` default could
        // never expand, so a command with no cwd failed on `cd` before it ran.
        const remoteCwd = cwd || '~';
        // Merge environment variables: SSH config's remoteEnv + shell env vars
        const mergedEnv = {
            ...(sshConfig.remoteEnv || {}),
            ...(shellEnvVars || {}),
        };
        // Build the remote command with cd and env vars
        const envExports = Object.entries(mergedEnv)
            .filter(([key]) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key))
            .map(([key, value]) => `${key}='${value.replace(/'/g, "'\\''")}'`)
            .join(' ');
        // Escape the user's command for the remote shell
        const escapedCommand = (0, shell_escape_1.shellEscapeForDoubleQuotes)(command);
        const escapedCwd = (0, shell_escape_1.shellEscapeRemotePath)(remoteCwd);
        let remoteCommand;
        if (envExports) {
            remoteCommand = `cd ${escapedCwd} && ${envExports} $SHELL -lc "${escapedCommand}"`;
        }
        else {
            remoteCommand = `cd ${escapedCwd} && $SHELL -lc "${escapedCommand}"`;
        }
        // Wrap the entire thing for SSH
        const wrappedForSsh = `$SHELL -c "${(0, shell_escape_1.shellEscapeForDoubleQuotes)(remoteCommand)}"`;
        sshArgs.push(wrappedForSsh);
        logger_1.logger.info('[ProcessManager] runCommandViaSsh spawning', 'ProcessManager', {
            sessionId,
            sshHost: sshConfig.host,
            remoteCwd,
            command,
            fullSshCommand: `ssh ${sshArgs.join(' ')}`,
        });
        // Resolve SSH path before entering the Promise
        const sshPath = await (0, cliDetection_1.resolveSshPath)();
        const expandedEnv = (0, cliDetection_1.getExpandedEnv)();
        return new Promise((resolve) => {
            const childProcess = (0, child_process_1.spawn)(sshPath, sshArgs, {
                env: {
                    ...expandedEnv,
                    HOME: process.env.HOME,
                    SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
                },
            });
            let settled = false;
            /** Report the run as finished exactly once. */
            const settle = (exitCode) => {
                if (settled)
                    return;
                settled = true;
                this.running.delete(sessionId);
                this.emitter.emit('command-exit', sessionId, exitCode);
                resolve({ exitCode });
            };
            // Killing the local ssh client drops the channel, which is what ends the
            // remote command - we have no other handle on it. SIGKILL immediately,
            // same contract as the local runner: Stop means stopped, now.
            this.running.set(sessionId, () => {
                if (childProcess.pid) {
                    (0, commandKill_1.killProcessTreeNow)(childProcess.pid, { sessionId });
                }
                try {
                    childProcess.kill('SIGKILL');
                }
                catch {
                    // Already gone.
                }
                settle(SIGKILL_EXIT_CODE);
            });
            // Handle stdout
            childProcess.stdout?.on('data', (data) => {
                const output = data.toString();
                if (output.trim()) {
                    logger_1.logger.debug('[ProcessManager] runCommandViaSsh stdout', 'ProcessManager', {
                        sessionId,
                        length: output.length,
                    });
                    this.emitter.emit('data', sessionId, output);
                }
            });
            // Handle stderr
            childProcess.stderr?.on('data', (data) => {
                const output = data.toString();
                logger_1.logger.debug('[ProcessManager] runCommandViaSsh stderr', 'ProcessManager', {
                    sessionId,
                    output: output.substring(0, 200),
                });
                // Check for SSH-specific errors
                const sshError = (0, error_patterns_1.matchSshErrorPattern)(output);
                if (sshError) {
                    logger_1.logger.warn('[ProcessManager] SSH error detected in terminal command', 'ProcessManager', {
                        sessionId,
                        errorType: sshError.type,
                        message: sshError.message,
                    });
                }
                this.emitter.emit('stderr', sessionId, output);
            });
            // Handle process exit
            childProcess.on('exit', (code) => {
                logger_1.logger.debug('[ProcessManager] runCommandViaSsh exit', 'ProcessManager', {
                    sessionId,
                    exitCode: code,
                });
                // null means the user stopped it; that says nothing about the host.
                (0, ssh_reachability_1.noteSshExit)(sshConfig, code);
                settle(code || 0);
            });
            // Handle errors
            childProcess.on('error', (error) => {
                logger_1.logger.error('[ProcessManager] runCommandViaSsh error', 'ProcessManager', {
                    sessionId,
                    error: error.message,
                });
                this.emitter.emit('stderr', sessionId, `SSH Error: ${error.message}`);
                settle(1);
            });
        });
    }
}
exports.SshCommandRunner = SshCommandRunner;
