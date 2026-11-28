"use strict";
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
exports.PtySpawner = void 0;
const pty = __importStar(require("node-pty"));
const terminalFilter_1 = require("../../utils/terminalFilter");
const logger_1 = require("../../utils/logger");
const execFile_1 = require("../../utils/execFile");
const envBuilder_1 = require("../utils/envBuilder");
const querySource_1 = require("../../../shared/querySource");
const pathResolver_1 = require("../utils/pathResolver");
const shellEscape_1 = require("../utils/shellEscape");
const platformDetection_1 = require("../../../shared/platformDetection");
const generation_1 = require("../generation");
/**
 * Handles spawning of PTY (pseudo-terminal) processes.
 * Used for terminal mode and AI agents that require TTY support.
 */
class PtySpawner {
    constructor(processes, emitter, bufferManager) {
        this.processes = processes;
        this.emitter = emitter;
        this.bufferManager = bufferManager;
    }
    /**
     * Spawn a PTY process for a session
     */
    spawn(config) {
        const { sessionId, toolType, cwd, command, args, shell, shellArgs, shellEnvVars, customEnvVars, } = config;
        const isTerminal = toolType === 'terminal';
        try {
            let ptyCommand;
            let ptyArgs;
            if (isTerminal) {
                if (!shell) {
                    // No shell specified - use the explicit command/args directly (e.g. ssh for remote terminals)
                    ptyCommand = command;
                    ptyArgs = args;
                }
                else {
                    // Full shell emulation: launch the shell with login+interactive flags
                    // Resolve shell ID to executable name (e.g. 'powershell' -> 'powershell.exe' on Windows)
                    ptyCommand = (0, pathResolver_1.resolveShellPath)(shell);
                    ptyArgs = (0, platformDetection_1.isWindows)() ? [] : ['-l', '-i'];
                    // Append custom shell arguments from user configuration
                    if (shellArgs && shellArgs.trim()) {
                        const customShellArgsArray = shellArgs.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
                        const cleanedArgs = customShellArgsArray.map((arg) => {
                            if ((arg.startsWith('"') && arg.endsWith('"')) ||
                                (arg.startsWith("'") && arg.endsWith("'"))) {
                                return arg.slice(1, -1);
                            }
                            return arg;
                        });
                        if (cleanedArgs.length > 0) {
                            logger_1.logger.debug('Appending custom shell args', 'ProcessManager', {
                                shellArgs: cleanedArgs,
                            });
                            ptyArgs = [...ptyArgs, ...cleanedArgs];
                        }
                    }
                }
            }
            else {
                // Spawn the AI agent directly with PTY support
                if ((0, platformDetection_1.isWindows)() && (0, execFile_1.needsWindowsShell)(command)) {
                    ptyCommand = process.env.ComSpec || 'cmd.exe';
                    ptyArgs = [
                        '/d',
                        '/s',
                        '/c',
                        (0, shellEscape_1.escapeArgsForShell)([command, ...args], ptyCommand).join(' '),
                    ];
                }
                else {
                    ptyCommand = command;
                    ptyArgs = args;
                }
            }
            // Build environment for PTY process
            let ptyEnv;
            if (isTerminal) {
                ptyEnv = (0, envBuilder_1.buildPtyTerminalEnv)(shellEnvVars);
                // Log environment variable application for terminal sessions
                if (shellEnvVars && Object.keys(shellEnvVars).length > 0) {
                    const globalVarKeys = Object.keys(shellEnvVars);
                    logger_1.logger.debug('[ProcessManager] Applying global environment variables to terminal session', 'ProcessManager', {
                        sessionId,
                        globalVarCount: globalVarKeys.length,
                        globalVarKeys: globalVarKeys.slice(0, 10), // First 10 keys for visibility
                    });
                }
            }
            else {
                // For AI agents in PTY mode: use same env building logic as child processes
                // This ensures tilde expansion (~/ paths), Electron var stripping, and consistent
                // global shell environment variable handling across all spawner types
                ptyEnv = (0, envBuilder_1.buildChildProcessEnv)(customEnvVars, false, shellEnvVars, config.extraPathDirs, config.querySource);
            }
            const ptyProcess = pty.spawn(ptyCommand, ptyArgs, {
                name: 'xterm-256color',
                cols: config.cols || 100,
                rows: config.rows || 30,
                cwd: cwd,
                env: ptyEnv,
            });
            const managedProcess = {
                sessionId,
                toolType,
                ptyProcess,
                cwd,
                pid: ptyProcess.pid,
                isTerminal,
                startTime: Date.now(),
                command: ptyCommand,
                args: ptyArgs,
                // Terminal PTY env only honors shellEnvVars; agents-in-PTY also honor customEnvVars.
                maestroEnvVars: (0, envBuilder_1.collectMaestroEnvVars)(shellEnvVars, isTerminal ? undefined : customEnvVars, false, isTerminal ? undefined : (config.querySource ?? querySource_1.DEFAULT_QUERY_SOURCE)),
            };
            // A killed PTY can still deliver data and its exit after ProcessManager
            // has registered a replacement under the same sessionId key (`spawn()`
            // kills the predecessor first, then the spawner re-uses the key). Late
            // events keyed by sessionId alone would land on the live successor:
            // the predecessor's exit code would be reported as the successor dying
            // and the `delete` below would orphan a process that is still running.
            //
            // Generation, not map identity - see process-manager/generation.ts for
            // why "am I still the map entry?" stops working once the successor
            // finishes and removes its own entry.
            managedProcess.spawnGeneration = (0, generation_1.nextSpawnGeneration)(sessionId);
            this.processes.set(sessionId, managedProcess);
            const isSuperseded = () => (0, generation_1.isSupersededGeneration)(sessionId, managedProcess.spawnGeneration);
            // Terminal session IDs use the format {sessionId}-terminal-{tabId} (desktop)
            // or {sessionId}-terminal (web). xterm.js renders escape sequences itself,
            // so raw PTY data must be forwarded without any stripping.
            // All other sessions go through stripControlSequences.
            const isTerminalTab = sessionId.includes('-terminal-') || sessionId.endsWith('-terminal');
            // Handle output
            ptyProcess.onData((data) => {
                if (isSuperseded())
                    return;
                if (isTerminalTab) {
                    // Raw pass-through for xterm.js terminal tabs - no filtering
                    if (data.length > 0) {
                        logger_1.logger.debug('[ProcessManager] PTY onData (raw)', 'ProcessManager', {
                            sessionId,
                            pid: ptyProcess.pid,
                            dataLength: data.length,
                        });
                        this.bufferManager.emitDataBuffered(sessionId, data, managedProcess);
                    }
                }
                else {
                    const managedProc = this.processes.get(sessionId);
                    const cleanedData = (0, terminalFilter_1.stripControlSequences)(data, managedProc?.lastCommand, isTerminal);
                    logger_1.logger.debug('[ProcessManager] PTY onData', 'ProcessManager', {
                        sessionId,
                        pid: ptyProcess.pid,
                        dataPreview: cleanedData.substring(0, 100),
                    });
                    // Only emit if there's actual content after filtering
                    if (cleanedData.trim()) {
                        this.bufferManager.emitDataBuffered(sessionId, cleanedData, managedProcess);
                    }
                }
            });
            ptyProcess.onExit(({ exitCode, signal }) => {
                if (isSuperseded()) {
                    logger_1.logger.warn('[ProcessManager] Ignoring exit from superseded PTY', 'ProcessManager', {
                        sessionId,
                        pid: ptyProcess.pid,
                        exitCode,
                        signal,
                    });
                    return;
                }
                // Flush any remaining buffered data before exit
                this.bufferManager.flushDataBuffer(sessionId, managedProcess);
                // flushDataBuffer() above synchronously emits 'data', and EventEmitter
                // runs listeners in-line - a listener that reacts to output by
                // re-spawning this session id (e.g. a Cue completion chain) can claim
                // the key before we get here. Re-check before the side effects below,
                // which are both keyed by sessionId alone and would otherwise land on
                // the successor: `exit` would report this process's code as the live
                // agent dying, and the unconditional delete would untrack it.
                if (isSuperseded()) {
                    logger_1.logger.warn('[ProcessManager] Session re-spawned during PTY final flush, suppressing exit', 'ProcessManager', { sessionId, pid: ptyProcess.pid, exitCode, signal });
                    return;
                }
                logger_1.logger.debug('[ProcessManager] PTY onExit', 'ProcessManager', {
                    sessionId,
                    exitCode,
                    signal,
                });
                // Forward `signal` so consumers can tell a shell the user exited from
                // one that was killed out from under them (OOM killer, SIGHUP, crash).
                // Only settle OUR entry: a successor that already claimed the key must
                // not be untracked, or the user is left with a process they cannot
                // stop. Released before the emit so a listener that synchronously
                // spawns the next process owns the key uncontested.
                const currentProcess = this.processes.get(sessionId);
                if (currentProcess && currentProcess !== managedProcess)
                    return;
                if (currentProcess === managedProcess)
                    this.processes.delete(sessionId);
                this.emitter.emit('exit', sessionId, exitCode, signal);
            });
            logger_1.logger.debug('[ProcessManager] PTY process created', 'ProcessManager', {
                sessionId,
                toolType,
                isTerminal,
                requiresPty: config.requiresPty || false,
                pid: ptyProcess.pid,
                command: ptyCommand,
                args: ptyArgs,
                cwd,
            });
            return { pid: ptyProcess.pid, success: true };
        }
        catch (error) {
            logger_1.logger.error('[ProcessManager] Failed to spawn PTY process', 'ProcessManager', {
                error: String(error),
                sessionId,
                toolType,
                command,
                args,
                cwd,
                shell: shell ?? '(none)',
                isTerminal,
                // Include errno/code when available (e.g., ENOENT, EMFILE)
                ...(error instanceof Error && 'code' in error && { code: error.code }),
                ...(error instanceof Error && 'errno' in error && { errno: error.errno }),
            });
            return { pid: -1, success: false };
        }
    }
}
exports.PtySpawner = PtySpawner;
