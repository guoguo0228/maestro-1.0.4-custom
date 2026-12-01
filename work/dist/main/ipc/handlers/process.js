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
exports.registerProcessHandlers = registerProcessHandlers;
const electron_1 = require("electron");
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const logger_1 = require("../../utils/logger");
const childProcessInfo_1 = require("../../process-manager/utils/childProcessInfo");
const sentry_1 = require("../../utils/sentry");
const safe_send_1 = require("../../utils/safe-send");
const ipcHandler_1 = require("../../utils/ipcHandler");
const ssh_remote_resolver_1 = require("../../utils/ssh-remote-resolver");
const { sshUnresolvedRemoteMessage } = require("../../utils/ssh-spawn-wrapper");
const shell_escape_1 = require("../../utils/shell-escape");
const cliDetection_1 = require("../../utils/cliDetection");
const sshOptions_1 = require("../../../shared/sshOptions");
const ssh_reachability_1 = require("../../ssh-reachability");
const defaults_1 = require("../../stores/defaults");
const handle_spawn_1 = require("./process/handle-spawn");
const permission_relay_1 = require("../../permission-relay");
const concerto_html_1 = require("../../concerto-html");
const security_runtime_1 = require("../../security/runtime");
const LOG_CONTEXT = '[ProcessManager]';
async function authorizeLocalCommand(config) {
    if (config.sessionSshRemoteConfig?.enabled) return;
    if (typeof config.cwd !== 'string' || !config.cwd.trim()) throw new Error('Invalid working directory');
    if (typeof config.command !== 'string' || !config.command.trim()) throw new Error('Empty or invalid command');
    const runtime = (0, security_runtime_1.getSecurityRuntime)();
    const shell = path.win32.basename(config.shell).replace(/\.exe$/i, '').toLowerCase();
    const result = await runtime.authorizeHostCommand({
        sessionId: config.sessionId, tabId: config.tabId, cwd: config.cwd, shell, command: config.command,
    });
    if (result.behavior !== 'allow') throw new Error(result.message || '该命令已取消。');
}
/**
 * Helper to create handler options with consistent context
 */
const handlerOpts = (operation, extra) => ({
    context: LOG_CONTEXT,
    operation,
    ...extra,
});
/**
 * How long a terminal spawn waits for its real PID. node-pty on Windows reports
 * pid 0 until ConPTY has connected, which happens asynchronously and gives up
 * after node-pty's own 5 s timeout; a little longer than that covers it.
 */
const TERMINAL_PID_WAIT_MS = 6000;
const TERMINAL_PID_POLL_MS = 25;
/**
 * Resolve a terminal spawn to its real PID before it reaches the renderer.
 *
 * On Windows, node-pty's `IPty.pid` is 0 until the ConPTY connection completes
 * ("Not available until `ready` event emitted", node-pty windowsTerminal), but
 * PtySpawner reads it synchronously. The renderer treats `pid === 0` as "this
 * tab never spawned" (terminalSpawn.ts: "`pid !== 0` is the durable guard"), so
 * a successful Windows spawn reported as pid 0 is spawned again on the next
 * render, which kills the previous PTY, which reports pid 0 again: a respawn
 * loop at render rate that ends with the app crashing.
 *
 * Waits for the PTY this call created (not a successor that may have taken the
 * session id meanwhile), records the PID on the managed process so kill paths
 * that use it (`taskkill /pid`) see the real one, and turns a PTY that never
 * produced a PID, or exited first, into a failed spawn, which the renderer
 * handles without retrying.
 */
async function settleTerminalPid(processManager, sessionId, result) {
    if (!result.success || result.pid > 0)
        return result;
    const proc = processManager.get(sessionId);
    const pty = proc?.ptyProcess;
    if (!proc || !pty)
        return { success: false, pid: 0 };
    const deadline = Date.now() + TERMINAL_PID_WAIT_MS;
    while (Date.now() < deadline) {
        if (processManager.get(sessionId) !== proc) {
            // Exited (or was replaced) before its PID arrived.
            return { success: false, pid: 0 };
        }
        if (pty.pid > 0) {
            proc.pid = pty.pid;
            return { success: true, pid: pty.pid };
        }
        await new Promise((resolve) => setTimeout(resolve, TERMINAL_PID_POLL_MS));
    }
    logger_1.logger.warn('Terminal PTY reported no PID; treating the spawn as failed', LOG_CONTEXT, {
        sessionId,
        waitedMs: TERMINAL_PID_WAIT_MS,
    });
    if (processManager.get(sessionId) === proc)
        processManager.kill(sessionId);
    return { success: false, pid: 0 };
}
/**
 * Register all Process-related IPC handlers.
 *
 * These handlers manage process lifecycle operations:
 * - spawn: Start a new process for a session
 * - write: Send input to a process
 * - interrupt: Send SIGINT to a process
 * - kill: Terminate a process
 * - resize: Resize PTY dimensions
 * - getActiveProcesses: List all running processes
 * - runCommand: Execute a single command and capture output
 */
function registerProcessHandlers(deps) {
    const { getProcessManager, getAgentDetector, agentConfigsStore, settingsStore, getMainWindow, safeSend, } = deps;
    // Wire the Claude Code permission relay: surface requests to the renderer
    // and clean up per-spawn bindings when a process exits.
    (0, permission_relay_1.initPermissionRelay)(getMainWindow, getProcessManager());
    // Manual renderer closes are ownership events, not remote Movement/Cadenza
    // mutations. Release their isolated documents explicitly so closed mockups do
    // not retain memory or consume the bounded registry.
    electron_1.ipcMain.on('concerto-html:release', (_event, surface, id) => {
        if ((surface !== 'movement' && surface !== 'cadenza') || typeof id !== 'string' || !id) {
            return;
        }
        (0, concerto_html_1.releaseConcertoHtmlDocument)(surface, id);
    });
    electron_1.ipcMain.handle('concerto-html:restore', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('restoreConcertoHtmlDocument'), async (surface, id, html) => {
        if ((surface !== 'movement' && surface !== 'cadenza') ||
            typeof id !== 'string' ||
            !id ||
            typeof html !== 'string') {
            throw new Error('Invalid Concerto HTML restore request');
        }
        return (0, concerto_html_1.restoreConcertoHtmlDocument)(surface, id, html);
    }));
    // Renderer -> main: the user's allow/deny decision for a relayed request.
    electron_1.ipcMain.handle('permission:respond', (_event, requestId, decision) => {
        return (0, permission_relay_1.resolvePermissionResponse)(requestId, decision);
    });
    // Spawn a new process for a session
    // Supports agent-specific argument builders for batch mode, JSON output, resume, read-only mode, YOLO mode
    electron_1.ipcMain.handle('process:spawn', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('spawn'), async (config) => {
        return (0, handle_spawn_1.handleProcessSpawn)(config, {
            getProcessManager,
            getAgentDetector,
            agentConfigsStore,
            settingsStore,
            getMainWindow,
            safeSend,
            sessionsStore: deps.sessionsStore,
            interactiveReplayController: deps.interactiveReplayController,
        });
    }));
    // Write data to a process
    electron_1.ipcMain.handle('process:write', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('write'), async (sessionId, data) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        logger_1.logger.debug(`Writing to process: ${sessionId}`, LOG_CONTEXT, {
            sessionId,
            dataLength: data.length,
        });
        return processManager.write(sessionId, data);
    }));
    electron_1.ipcMain.handle('process:broadcast-user-input', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('broadcast-user-input'), async (payload) => {
        if (safeSend) {
            safeSend('process:user-input', payload);
            return;
        }
        const mainWindow = getMainWindow();
        if (mainWindow && (0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            mainWindow.webContents.send('process:user-input', payload);
        }
    }));
    // Send SIGINT to a process
    electron_1.ipcMain.handle('process:interrupt', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('interrupt'), async (sessionId) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        logger_1.logger.info(`Interrupting process: ${sessionId}`, LOG_CONTEXT, { sessionId });
        return processManager.interrupt(sessionId);
    }));
    // Kill a process
    electron_1.ipcMain.handle('process:kill', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('kill'), async (sessionId) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        logger_1.logger.info(`Killing process: ${sessionId}`, LOG_CONTEXT, { sessionId });
        // Detach any interactive replay listener. A user-initiated kill
        // shouldn't trigger an API-mode replay even if it happens to exit 2.
        deps.interactiveReplayController?.clearInteractiveReplay(sessionId);
        // Add breadcrumb for crash diagnostics (MAESTRO-5A/4Y)
        await (0, sentry_1.addBreadcrumb)('agent', `Kill: ${sessionId}`, { sessionId });
        return processManager.kill(sessionId);
    }));
    // Resize PTY dimensions
    electron_1.ipcMain.handle('process:resize', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('resize'), async (sessionId, cols, rows) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        return processManager.resize(sessionId, cols, rows);
    }));
    // Get all active processes managed by the ProcessManager (and Cue runs if available)
    electron_1.ipcMain.handle('process:getActiveProcesses', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getActiveProcesses'), async (options) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        const processes = processManager.getAll();
        // Return serializable process info (exclude non-serializable PTY/child process objects)
        // For terminal processes, also fetch child processes to show what's running inside the shell
        const result = await Promise.all(processes.map(async (p) => {
            const entry = {
                sessionId: p.sessionId,
                toolType: p.toolType,
                pid: p.pid,
                cwd: p.cwd,
                isTerminal: p.isTerminal,
                isBatchMode: p.isBatchMode || false,
                startTime: p.startTime,
                command: p.command,
                args: p.args,
                maestroEnvVars: p.maestroEnvVars,
                sshRemoteCommand: p.sshRemoteCommand,
            };
            if (options?.includeChildProcesses !== false && p.isTerminal && p.pid) {
                const children = await (0, childProcessInfo_1.getChildProcesses)(p.pid);
                if (children.length > 0) {
                    entry.childProcesses = children;
                }
            }
            return entry;
        }));
        // Append active Cue run processes if available
        const cueProcesses = deps.getCueProcesses?.() ?? [];
        for (const cue of cueProcesses) {
            result.push({
                sessionId: `cue-run-${cue.runId}`,
                toolType: cue.toolType,
                pid: cue.pid,
                cwd: cue.cwd,
                isTerminal: false,
                isBatchMode: false,
                startTime: cue.startTime,
                command: cue.command,
                args: cue.args,
                sshRemoteCommand: cue.sshRemoteCommand,
                isCueRun: true,
                cueRunId: cue.runId,
                cueSessionName: cue.sessionName,
                cueSubscriptionName: cue.subscriptionName,
                cueEventType: cue.eventType,
            });
        }
        return result;
    }));
    // Check whether a terminal tab's PTY currently has a non-shell foreground process.
    // Compares node-pty's `process` (foreground process name) to the basename of the
    // shell we spawned. Used by Cmd+W to warn before closing a busy terminal.
    electron_1.ipcMain.handle('process:isTerminalBusy', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('isTerminalBusy'), async (sessionId) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        const managed = processManager.get(sessionId);
        if (!managed?.ptyProcess || !managed.command)
            return false;
        const foreground = managed.ptyProcess.process;
        if (!foreground)
            return false;
        return path.basename(managed.command) !== foreground;
    }));
    // Spawn a terminal tab PTY process.
    // Uses session ID format {sessionId}-terminal-{tabId} so PtySpawner forwards raw output.
    // SSH remote support: if the session has SSH config enabled, the shell command is
    // wrapped with ssh to execute on the remote host.
    electron_1.ipcMain.handle('process:spawnTerminalTab', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('spawnTerminalTab'), async (config) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        // Resolve shell: prefer config.shell, then settings default
        const globalShellEnvVars = settingsStore.get('shellEnvVars', {});
        let shellToUse = config.shell || settingsStore.get('defaultShell', (0, defaults_1.getDefaultShell)());
        const customShellPath = settingsStore.get('customShellPath', '');
        if (customShellPath && customShellPath.trim()) {
            shellToUse = customShellPath.trim();
        }
        // Resolve agent-level custom env vars from agent config store
        let agentCustomEnvVars = {};
        if (config.toolType) {
            const allConfigs = agentConfigsStore.get('configs', {});
            const agentConfig = allConfigs[config.toolType];
            if (agentConfig?.customEnvVars) {
                agentCustomEnvVars = agentConfig.customEnvVars;
            }
        }
        // Merge env vars: global → agent-level → session-level → per-invocation
        // Each layer takes precedence over the previous
        const mergedEnvVars = {
            ...globalShellEnvVars,
            ...agentCustomEnvVars,
            ...(config.sessionCustomEnvVars || {}),
            ...(config.shellEnvVars || {}),
        };
        logger_1.logger.info(`Spawning terminal tab: ${config.sessionId}`, LOG_CONTEXT, {
            sessionId: config.sessionId,
            cwd: config.cwd,
            shell: shellToUse,
            cols: config.cols,
            rows: config.rows,
            hasSshConfig: !!config.sessionSshRemoteConfig?.enabled,
        });
        // SSH remote support for terminal tabs
        if (config.sessionSshRemoteConfig?.enabled) {
            const sshStoreAdapter = (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(settingsStore);
            const sshResult = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStoreAdapter, {
                sessionSshConfig: config.sessionSshRemoteConfig,
            });
            if (sshResult.config) {
                logger_1.logger.info(`Terminal tab will connect via SSH`, LOG_CONTEXT, {
                    sessionId: config.sessionId,
                    remoteName: sshResult.config.name,
                    remoteHost: sshResult.config.host,
                    hasWorkingDirOverride: !!config.sessionSshRemoteConfig.workingDirOverride,
                });
                // For SSH terminal tabs we spawn ssh interactively so xterm.js can interact
                const sshArgs = [];
                // SSH options for reliable connection, plus this remote's overrides.
                // The 'interactive' context deliberately drops BatchMode (the user is
                // at the keyboard and may need to answer a passphrase prompt),
                // RequestTTY (the -t below does that job), and LogLevel (someone is
                // watching this terminal, so SSH's own warnings are the diagnostics).
                sshArgs.push(...(0, sshOptions_1.buildSshOptionArgs)(sshResult.config.sshOptions, { context: 'interactive' }));
                if (sshResult.config.privateKeyPath) {
                    sshArgs.push('-i', sshResult.config.privateKeyPath);
                }
                if (sshResult.config.port && sshResult.config.port !== 22) {
                    sshArgs.push('-p', String(sshResult.config.port));
                }
                // -t forces PTY allocation, required for interactive SSH terminals
                // regardless of whether a remote command is specified.
                sshArgs.push('-t');
                const workingDirOverride = config.sessionSshRemoteConfig.workingDirOverride;
                // Destination: user@host or just host
                sshArgs.push(sshResult.config.username
                    ? `${sshResult.config.username}@${sshResult.config.host}`
                    : sshResult.config.host);
                // Build remote command parts
                const remoteParts = [];
                // Remote command (must come after destination)
                if (workingDirOverride) {
                    // Tilde-aware: `~/proj` reaches the remote as `"$HOME/proj"` so the
                    // shell expands it. The same rule every other remote `cd` uses.
                    remoteParts.push(`cd ${(0, shell_escape_1.shellEscapeRemotePath)(workingDirOverride)}`);
                }
                // Export merged env vars on the remote side
                const envExports = [];
                for (const [key, value] of Object.entries(mergedEnvVars)) {
                    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) {
                        envExports.push(`export ${key}=${(0, shell_escape_1.shellEscape)(value)}`);
                    }
                }
                if (envExports.length > 0) {
                    remoteParts.push(envExports.join(' && '));
                }
                // `-l` makes the remote shell a LOGIN shell, matching what the user gets from
                // a plain `ssh host`. Because we pass a remote command, sshd runs it under a
                // non-login shell, so without `-l` the login profiles never run. On macOS that
                // means /etc/zprofile never calls /usr/libexec/path_helper, and the terminal is
                // missing every /etc/paths + /etc/paths.d entry (/opt/homebrew/bin, TeX, etc.)
                // while still having the ~/.zshrc additions. Local terminals already spawn with
                // `-l -i` (see PtySpawner), so this keeps remote terminals consistent.
                remoteParts.push('exec "$SHELL" -l');
                sshArgs.push(remoteParts.join(' && '));
                // The terminal shows ssh's own error text; also tell the reachability
                // tracker, so a host that dropped raises the same dialog as an agent.
                const terminalSessionId = config.sessionId;
                const remoteId = sshResult.config.id;
                const onTerminalExit = (exitedId, exitCode) => {
                    if (exitedId !== terminalSessionId)
                        return;
                    processManager.off('exit', onTerminalExit);
                    (0, ssh_reachability_1.noteSshExit)(remoteId, exitCode);
                };
                processManager.on('exit', onTerminalExit);
                return settleTerminalPid(processManager, config.sessionId, processManager.spawn({
                    sessionId: config.sessionId,
                    toolType: 'terminal',
                    cwd: os.homedir(),
                    command: await (0, cliDetection_1.resolveSshPath)(),
                    args: sshArgs,
                    shellEnvVars: mergedEnvVars,
                    cols: config.cols || 80,
                    rows: config.rows || 24,
                }));
            }
            // SSH is enabled but the remote config was not found (deleted or disabled).
            // Fail explicitly rather than silently falling through to a local terminal,
            // which would give the user a local shell they didn't ask for.
            logger_1.logger.error(`Terminal tab SSH config not found or disabled`, LOG_CONTEXT, {
                sessionId: config.sessionId,
                remoteId: config.sessionSshRemoteConfig.remoteId,
            });
            return { success: false, pid: 0 };
        }
        return settleTerminalPid(processManager, config.sessionId, processManager.spawnTerminalTab({
            sessionId: config.sessionId,
            cwd: config.cwd,
            shell: shellToUse,
            shellArgs: config.shellArgs || settingsStore.get('shellArgs', ''),
            shellEnvVars: mergedEnvVars,
            cols: config.cols || 80,
            rows: config.rows || 24,
        }));
    }));
    // Run a single command and capture only stdout/stderr (no PTY echo/prompts)
    // Supports SSH remote execution when sessionSshRemoteConfig is provided
    // TODO: Remove this handler once all callers migrate to process:spawnTerminalTab for persistent PTY sessions
    electron_1.ipcMain.handle('process:runCommand', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('runCommand'), async (config) => {
        logger_1.logger.warn('process:runCommand is deprecated - use process:spawnTerminalTab for persistent PTY sessions');
        // Get the shell from settings if not provided. Shared with AI command
        // mode, which has to name this exact shell to the model.
        const shell = config.shell || (0, defaults_1.resolveConfiguredShell)(settingsStore);
        const cwd = config.sessionSshRemoteConfig?.enabled ? config.cwd : (config.cwd ?? process.cwd());
        await authorizeLocalCommand({ ...config, cwd, shell });
        // Get shell env vars for passing to runCommand
        const shellEnvVars = settingsStore.get('shellEnvVars', {});
        // ========================================================================
        // SSH Remote Execution: Resolve SSH config if provided
        // ========================================================================
        let sshRemoteConfig = null;
        if (config.sessionSshRemoteConfig?.enabled) {
            const sshStoreAdapter = (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(settingsStore);
            const sshResult = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStoreAdapter, {
                sessionSshConfig: config.sessionSshRemoteConfig,
            });
            if (!sshResult.config) {
                const error = sshUnresolvedRemoteMessage(config.sessionSshRemoteConfig);
                logger_1.logger.warn(error, LOG_CONTEXT);
                return { exitCode: 1, error };
            }
            sshRemoteConfig = sshResult.config;
            logger_1.logger.info(`Terminal command will execute via SSH`, LOG_CONTEXT, {
                sessionId: config.sessionId,
                remoteName: sshRemoteConfig.name,
                remoteHost: sshRemoteConfig.host,
                source: sshResult.source,
            });
        }
        logger_1.logger.debug(`Running command: ${config.command}`, LOG_CONTEXT, {
            sessionId: config.sessionId,
            cwd: config.cwd,
            shell,
            hasCustomEnvVars: Object.keys(shellEnvVars).length > 0,
            sshRemote: sshRemoteConfig?.name || null,
        });
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        return processManager.runCommand(config.sessionId, config.command, cwd, shell, shellEnvVars, sshRemoteConfig);
    }));
    // Terminate an in-flight process:runCommand. Needed because a one-shot
    // command can block forever (a program waiting on stdin, `tail -f`, a
    // runaway build) and runCommand's child isn't in the ProcessManager's
    // process map, so process:kill can't reach it.
    electron_1.ipcMain.handle('process:cancelCommand', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('cancelCommand'), async (config) => {
        const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
        const cancelled = processManager.cancelCommand(config.sessionId);
        logger_1.logger.debug(`Cancel command requested`, LOG_CONTEXT, {
            sessionId: config.sessionId,
            cancelled,
        });
        return cancelled;
    }));
}
