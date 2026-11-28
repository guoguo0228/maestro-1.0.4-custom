"use strict";
// src/main/process-manager/runners/LocalCommandRunner.ts
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.LocalCommandRunner = void 0;
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const pty = __importStar(require("node-pty"));
const logger_1 = require("../../utils/logger");
const spawnPath_1 = require("../../utils/spawnPath");
const pathResolver_1 = require("../utils/pathResolver");
const platformDetection_1 = require("../../../shared/platformDetection");
const commandKill_1 = require("../utils/commandKill");
const sentry_1 = require("../../utils/sentry");
const terminalFilter_1 = require("../../utils/terminalFilter");
const defaults_1 = require("../../stores/defaults");
/**
 * Exit code reported when a command had to be SIGKILLed and never told us how it
 * ended. 128+9, the shell convention for "killed by signal 9".
 */
const SIGKILL_EXIT_CODE = 137;
/**
 * Runs single commands locally and captures stdout/stderr cleanly.
 * On Unix, uses a transient PTY so interactive shell aliases behave correctly.
 */
class LocalCommandRunner {
    constructor(emitter) {
        this.emitter = emitter;
        /**
         * In-flight commands keyed by the sessionId they were launched under, so a
         * caller can terminate one that never exits on its own (an interactive
         * program waiting on stdin, a `tail -f`, a runaway build). Entries are
         * removed on exit.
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
    isRecoverablePtySpawnError(error) {
        const errorCode = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
        const message = error instanceof Error ? error.message : String(error);
        if (['ENOENT', 'EACCES', 'ENOTDIR'].includes(errorCode)) {
            return true;
        }
        return /no such file|not found|not a directory|permission denied|cwd/i.test(message);
    }
    /**
     * Run a single command and capture stdout/stderr cleanly
     */
    run(sessionId, command, cwd, shell, shellEnvVars) {
        return new Promise((resolve) => {
            const shellToUse = shell || (0, defaults_1.getDefaultShell)();
            logger_1.logger.debug('[ProcessManager] runCommand()', 'ProcessManager', {
                sessionId,
                command,
                cwd,
                shell: shellToUse,
                hasEnvVars: !!shellEnvVars,
                isWindows: (0, platformDetection_1.isWindows)(),
            });
            // Build the command with shell config sourcing
            const shellName = shellToUse
                .split(/[/\\]/)
                .pop()
                ?.replace(/\.exe$/i, '') || shellToUse;
            const shellPath = (0, pathResolver_1.resolveShellPath)(shellToUse);
            // Build environment for command execution
            let env;
            if ((0, platformDetection_1.isWindows)()) {
                // Windows: Inherit full parent environment
                env = {
                    ...process.env,
                    TERM: 'xterm-256color',
                };
            }
            else {
                // Unix: Use an expanded PATH so commands can reach user install
                // locations (~/.local/bin, ~/.claude/local, ~/.opencode/bin, etc.)
                // even when the interactive shell doesn't source an rc file that
                // extends PATH. Matches buildPtyTerminalEnv()'s behavior for
                // consistency between PTY terminal tabs and single runCommand
                // invocations - a minimal-config zsh shouldn't see different
                // resolution between the two paths.
                env = {
                    HOME: process.env.HOME,
                    USER: process.env.USER,
                    SHELL: process.env.SHELL,
                    TERM: 'xterm-256color',
                    LANG: process.env.LANG || 'en_US.UTF-8',
                    PATH: (0, spawnPath_1.buildSpawnPath)(),
                };
            }
            // Apply custom shell environment variables from user configuration
            if (shellEnvVars && Object.keys(shellEnvVars).length > 0) {
                const homeDir = os.homedir();
                for (const [key, value] of Object.entries(shellEnvVars)) {
                    env[key] = value.startsWith('~/') ? path.join(homeDir, value.slice(2)) : value;
                }
                logger_1.logger.debug('[ProcessManager] Applied custom shell env vars to runCommand', 'ProcessManager', {
                    keys: Object.keys(shellEnvVars),
                });
            }
            if (!(0, platformDetection_1.isWindows)()) {
                const ptyArgs = (0, pathResolver_1.buildInteractiveShellArgs)(command, shellName);
                logger_1.logger.debug('[ProcessManager] runCommand spawning PTY', 'ProcessManager', {
                    shell: shellToUse,
                    shellPath,
                    ptyArgs,
                    cwd,
                    PATH: env.PATH?.substring(0, 100),
                });
                let ptyProcess;
                try {
                    ptyProcess = pty.spawn(shellPath, ptyArgs, {
                        name: 'xterm-256color',
                        cols: 120,
                        rows: 40,
                        cwd,
                        env: env,
                    });
                }
                catch (error) {
                    if (!this.isRecoverablePtySpawnError(error)) {
                        (0, sentry_1.captureException)(error, {
                            operation: 'process-runner:pty-spawn',
                            sessionId,
                            shell: shellToUse,
                            shellPath,
                            cwd,
                        });
                        throw error;
                    }
                    const message = error instanceof Error ? error.message : String(error);
                    logger_1.logger.error('[ProcessManager] runCommand PTY spawn error', 'ProcessManager', {
                        sessionId,
                        error: message,
                        shell: shellToUse,
                        shellPath,
                    });
                    this.emitter.emit('stderr', sessionId, `Error: ${message}`);
                    this.emitter.emit('command-exit', sessionId, 1);
                    resolve({ exitCode: 1 });
                    return;
                }
                let settled = false;
                /**
                 * Report the run as finished exactly once, from whichever path gets
                 * there first: Stop, or the pty's own exit.
                 */
                const settle = (exitCode) => {
                    if (settled)
                        return;
                    settled = true;
                    this.running.delete(sessionId);
                    this.emitter.emit('command-exit', sessionId, exitCode);
                    resolve({ exitCode });
                };
                this.running.set(sessionId, () => {
                    // SIGKILL the whole tree, synchronously, right now. No SIGTERM grace
                    // period and no Ctrl+C negotiation: Stop is a deliberate act on a
                    // command the user has already decided against, and anything catchable
                    // can be ignored by the very programs most likely to need stopping.
                    (0, commandKill_1.killProcessTreeNow)(ptyProcess.pid, { sessionId });
                    // Tear down the pty itself so its master fd closes and the slave side
                    // is released even if something in the tree outlived the signals.
                    try {
                        ptyProcess.kill('SIGKILL');
                    }
                    catch {
                        // Already gone - expected, since we just killed it.
                    }
                    // Settle NOW rather than waiting for the pty's exit event. The tree
                    // has been SIGKILLed, which cannot be caught or ignored, so there is
                    // nothing left to wait for - and waiting is exactly what left the card
                    // sitting on "Stopping..." with no way out.
                    settle(SIGKILL_EXIT_CODE);
                    // Fire-and-forget sweep for anything mid-fork during the kill. Never
                    // awaited; the UI is already released.
                    (0, commandKill_1.sweepStragglers)(ptyProcess.pid);
                });
                ptyProcess.onData((data) => {
                    const output = (0, terminalFilter_1.stripControlSequences)(data, command, true);
                    logger_1.logger.debug('[ProcessManager] runCommand PTY stdout FILTERED', 'ProcessManager', {
                        sessionId,
                        filteredLength: output.length,
                        filteredPreview: output.substring(0, 200),
                        trimmedEmpty: !output.trim(),
                    });
                    if (output.trim()) {
                        this.emitter.emit('data', sessionId, output);
                    }
                });
                ptyProcess.onExit(({ exitCode }) => {
                    logger_1.logger.debug('[ProcessManager] runCommand PTY exit', 'ProcessManager', {
                        sessionId,
                        exitCode,
                    });
                    settle(exitCode);
                });
                return;
            }
            const wrappedCommand = (0, pathResolver_1.buildWrappedCommand)(command, shellName);
            logger_1.logger.debug('[ProcessManager] runCommand spawning', 'ProcessManager', {
                shell: shellToUse,
                shellPath,
                wrappedCommand,
                cwd,
                PATH: env.PATH?.substring(0, 100),
            });
            const childProcess = (0, child_process_1.spawn)(wrappedCommand, [], {
                cwd,
                env,
                shell: shellPath,
            });
            // Windows path. Same contract as the PTY branch above: kill the whole
            // tree at once (`taskkill /t /f`, since child.kill() takes only the
            // shell and orphans its children) and settle immediately rather than
            // waiting on an exit that may never arrive.
            let childSettled = false;
            const settleChild = (exitCode) => {
                if (childSettled)
                    return;
                childSettled = true;
                this.running.delete(sessionId);
                this.emitter.emit('command-exit', sessionId, exitCode);
                resolve({ exitCode });
            };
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
                settleChild(SIGKILL_EXIT_CODE);
            });
            // Handle stdout - emit data events for real-time streaming
            childProcess.stdout?.on('data', (data) => {
                let output = data.toString();
                logger_1.logger.debug('[ProcessManager] runCommand stdout RAW', 'ProcessManager', {
                    sessionId,
                    rawLength: output.length,
                    rawPreview: output.substring(0, 200),
                });
                // Filter out shell integration sequences
                output = output.replace(/\x1b?\]1337;[^\x07\x1b\n]*(\x07|\x1b\\)?/g, '');
                output = output.replace(/\x1b?\]133;[^\x07\x1b\n]*(\x07|\x1b\\)?/g, '');
                output = output.replace(/\x1b?\]7;[^\x07\x1b\n]*(\x07|\x1b\\)?/g, '');
                output = output.replace(/\x1b?\][0-9];[^\x07\x1b\n]*(\x07|\x1b\\)?/g, '');
                output = (0, terminalFilter_1.stripControlSequences)(output, command, true);
                logger_1.logger.debug('[ProcessManager] runCommand stdout FILTERED', 'ProcessManager', {
                    sessionId,
                    filteredLength: output.length,
                    filteredPreview: output.substring(0, 200),
                    trimmedEmpty: !output.trim(),
                });
                // Only emit if there's actual content after filtering
                if (output.trim()) {
                    logger_1.logger.debug('[ProcessManager] runCommand EMITTING data event', 'ProcessManager', {
                        sessionId,
                        outputLength: output.length,
                    });
                    this.emitter.emit('data', sessionId, output);
                }
                else {
                    logger_1.logger.debug('[ProcessManager] runCommand SKIPPED emit (empty after trim)', 'ProcessManager', {
                        sessionId,
                    });
                }
            });
            // Handle stderr
            childProcess.stderr?.on('data', (data) => {
                const output = data.toString();
                this.emitter.emit('stderr', sessionId, output);
            });
            // Handle process exit
            childProcess.on('exit', (code) => {
                logger_1.logger.debug('[ProcessManager] runCommand exit', 'ProcessManager', {
                    sessionId,
                    exitCode: code,
                });
                settleChild(code || 0);
            });
            // Handle errors
            childProcess.on('error', (error) => {
                logger_1.logger.error('[ProcessManager] runCommand error', 'ProcessManager', {
                    sessionId,
                    error: error.message,
                });
                this.emitter.emit('stderr', sessionId, `Error: ${error.message}`);
                settleChild(1);
            });
        });
    }
}
exports.LocalCommandRunner = LocalCommandRunner;
