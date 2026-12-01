"use strict";
// src/main/process-manager/ProcessManager.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProcessManager = void 0;
exports.stopOwned = void 0;
const events_1 = require("events");
const child_process_1 = require("child_process");
const PtySpawner_1 = require("./spawners/PtySpawner");
const ChildProcessSpawner_1 = require("./spawners/ChildProcessSpawner");
Object.defineProperty(exports, "stopOwned", { enumerable: true, get: function () { return ChildProcessSpawner_1.stopOwned; } });
const OpencodeServerSpawner_1 = require("./spawners/OpencodeServerSpawner");
const DataBufferManager_1 = require("./handlers/DataBufferManager");
const StdoutHandler_1 = require("./handlers/StdoutHandler");
const LocalCommandRunner_1 = require("./runners/LocalCommandRunner");
const SshCommandRunner_1 = require("./runners/SshCommandRunner");
const OpencodeServerManager_1 = require("../opencode-server/OpencodeServerManager");
const logger_1 = require("../utils/logger");
const childProcessInfo_1 = require("./utils/childProcessInfo");
const platformDetection_1 = require("../../shared/platformDetection");
const pathUtils_1 = require("../../shared/pathUtils");
const processErrors_1 = require("../../shared/processErrors");
const spawnCwd_1 = require("./utils/spawnCwd");
const defaults_1 = require("../stores/defaults");
const sentry_1 = require("../utils/sentry");
const coworking_types_1 = require("../coworking/coworking-types");
const coworking_session_id_1 = require("../coworking/coworking-session-id");
const coworking_socket_path_1 = require("../coworking/coworking-socket-path");
const commandKill_1 = require("./utils/commandKill");
const ssh_remote_signal_1 = require("../utils/ssh-remote-signal");
/** Time (ms) to wait for a PTY process to exit after SIGTERM before sending SIGKILL. */
const PTY_KILL_ESCALATION_MS = 2000;
/**
 * ProcessManager orchestrates spawning and managing processes for sessions.
 *
 * Responsibilities:
 * - Spawn PTY and child processes
 * - Route data events from processes
 * - Provide process lifecycle management (write, resize, interrupt, kill)
 * - Execute commands (local and SSH remote)
 */
class ProcessManager extends events_1.EventEmitter {
    constructor(
    /**
     * Live read of the `encoreFeatures.opencodeServer` gate. Defaults to off so
     * tests and any caller that builds ProcessManager without the wiring never
     * route to the SDK-serve path. Read on every spawn so toggling the plugin
     * takes effect without an app restart.
     */
    isOpencodeServerEnabled = () => false) {
        super();
        this.isOpencodeServerEnabled = isOpencodeServerEnabled;
        this.processes = new Map();
        this.bufferManager = new DataBufferManager_1.DataBufferManager(this.processes, this);
        this.ptySpawner = new PtySpawner_1.PtySpawner(this.processes, this, this.bufferManager);
        this.childProcessSpawner = new ChildProcessSpawner_1.ChildProcessSpawner(this.processes, this, this.bufferManager);
        // The OpenCode SDK path falls back to the CLI spawner when the shared
        // server can't start, so local OpenCode never regresses to "broken".
        this.opencodeServerSpawner = new OpencodeServerSpawner_1.OpencodeServerSpawner(this.processes, this, this.bufferManager, (config) => this.childProcessSpawner.spawn(config));
        this.localCommandRunner = new LocalCommandRunner_1.LocalCommandRunner(this);
        this.sshCommandRunner = new SshCommandRunner_1.SshCommandRunner(this);
    }
    /**
     * Validate cwd, reclaim stale entries / reject duplicate live AI turns, and
     * attach coworking env overrides (shared between `spawn` and `spawnHeadless`).
     */
    _prepareSpawnSession(rawConfig) {
        let config = rawConfig;
        if (config.cwd) {
            const expandedCwd = (0, pathUtils_1.expandTilde)(config.cwd);
            if (expandedCwd !== config.cwd) {
                config = { ...config, cwd: expandedCwd };
            }
        }
        const cwdProblem = (0, spawnCwd_1.unusableCwdReason)(config.cwd);
        if (cwdProblem) {
            logger_1.logger.error(`[ProcessManager] Refusing to spawn: ${cwdProblem}`, 'ProcessManager', {
                sessionId: config.sessionId,
                toolType: config.toolType,
                cwd: config.cwd,
            });
            this.emit('agent-error', config.sessionId, {
                type: 'unknown',
                message: cwdProblem,
                recoverable: false,
                agentId: config.toolType,
                sessionId: config.sessionId,
                timestamp: Date.now(),
            });
            return { errorResult: { pid: -1, success: false } };
        }
        const existing = this.processes.get(config.sessionId);
        if (existing) {
            const childProcessRunning = existing.childProcess !== undefined &&
                existing.childProcess.exitCode === null &&
                (existing.childProcess.signalCode === null ||
                    existing.childProcess.signalCode === undefined);
            const existingProcessRunning = childProcessRunning ||
                existing.ptyProcess !== undefined ||
                existing.sdkController !== undefined;
            if (!existing.isTerminal) {
                const nodeObservedExit = existing.childProcess !== undefined && !childProcessRunning;
                const isStaleEntry = !nodeObservedExit && existing.sdkController === undefined && !(0, childProcessInfo_1.isPidAlive)(existing.pid);
                if (!isStaleEntry) {
                    logger_1.logger.warn('[ProcessManager] Refusing to replace owned agent process', 'ProcessManager', {
                        sessionId: config.sessionId,
                        existingPid: existing.pid,
                        existingToolType: existing.toolType,
                        requestedToolType: config.toolType,
                    });
                    throw new Error((0, processErrors_1.agentAlreadyRunningMessage)(config.sessionId));
                }
                logger_1.logger.warn('[ProcessManager] Reclaiming stale agent process entry (PID no longer exists)', 'ProcessManager', {
                    sessionId: config.sessionId,
                    stalePid: existing.pid,
                    existingToolType: existing.toolType,
                    requestedToolType: config.toolType,
                });
                this.processes.delete(config.sessionId);
            }
            else if (existingProcessRunning) {
                logger_1.logger.warn('[ProcessManager] Restarting existing terminal process', 'ProcessManager', {
                    sessionId: config.sessionId,
                    existingPid: existing.pid,
                });
                this.kill(config.sessionId);
            }
            else {
                this.processes.delete(config.sessionId);
            }
        }
        const preparedConfig = config.toolType === 'terminal'
            ? config
            : {
                ...config,
                customEnvVars: {
                    [coworking_types_1.COWORKING_SESSION_ID_ENV_VAR]: (0, coworking_session_id_1.resolveOwningMaestroSessionId)(config.sessionId),
                    [coworking_types_1.COWORKING_SOCKET_OVERRIDE_ENV_VAR]: (0, coworking_socket_path_1.getBridgeSocketPath)(),
                    ...(config.customEnvVars ?? {}),
                },
            };
        return { config: preparedConfig };
    }

    /**
     * Spawn a new process for a session.
     *
     * Live AI processes own their sessionId until they exit. Terminal processes
     * retain replacement semantics so shell restarts continue to work.
     */
    spawn(config) {
        const prepared = this._prepareSpawnSession(config);
        if (prepared.errorResult) {
            return prepared.errorResult;
        }
        const configWithCoworkingSession = prepared.config;
        if (this.shouldUseOpencodeServer(configWithCoworkingSession)) {
            return this.opencodeServerSpawner.spawn(configWithCoworkingSession);
        }
        const usePty = this.shouldUsePty(configWithCoworkingSession);
        const result = usePty
            ? this.ptySpawner.spawn(configWithCoworkingSession)
            : this.childProcessSpawner.spawn(configWithCoworkingSession);
        try {
            this.emit('spawn', configWithCoworkingSession);
        }
        catch {
            // Capture is best-effort; never let it break process spawning.
        }
        return result;
    }

    /**
     * Spawn a headless, shell-free child process controlled by a caller watchdog.
     * Preserves `processes` map tracking, generation guards, and `data`/`stderr`/`exit` events.
     */
    spawnHeadless(config, startWithWatchdog) {
        if (typeof startWithWatchdog !== 'function') {
            throw new TypeError('spawnHeadless requires a startWithWatchdog callback');
        }
        const prepared = this._prepareSpawnSession({ ...config, requiresPty: false, runInShell: false });
        if (prepared.errorResult) {
            return prepared.errorResult;
        }
        const headlessConfig = { ...prepared.config, requiresPty: false, runInShell: false };
        const result = this.childProcessSpawner.spawnHeadless(headlessConfig, startWithWatchdog);
        if (result && result.success) {
            try {
                this.emit('spawn', headlessConfig);
            }
            catch {
                // Best-effort event emission
            }
        }
        return result;
    }

    /**
     * Synchronously terminate a process tree owned by `child` (parent + descendants).
     */
    stopOwned(child, reason) {
        return this.childProcessSpawner.stopOwned(child, reason);
    }
    shouldUsePty(config) {
        const { toolType, requiresPty, prompt } = config;
        return (toolType === 'terminal' || requiresPty === true) && !prompt;
    }
    /**
     * Route local, interactive OpenCode prompt turns through the SDK server path,
     * gated behind the default-off `encoreFeatures.opencodeServer` plugin.
     *
     * Excluded (stay on the CLI path):
     * - SSH-remote sessions (the SDK server spawn is local-only; deferred).
     * - Image prompts (handled by the CLI's file-based `-f` args; the SDK path is
     *   text-only for now and falls back anyway).
     * - Non-prompt spawns (the SDK path is prompt-driven).
     */
    shouldUseOpencodeServer(config) {
        return (
        // Default-off plugin gate (encoreFeatures.opencodeServer). While it is
        // off, OpenCode stays on the CLI path - which keeps the Coworking MCP
        // working, since the serve transport can't inject per-session env.
        this.isOpencodeServerEnabled() &&
            config.toolType === 'opencode' &&
            !!config.prompt &&
            !config.sshRemoteId &&
            !(config.images && config.images.length > 0));
    }
    /**
     * Write data to a process's stdin
     */
    write(sessionId, data) {
        const process = this.processes.get(sessionId);
        if (!process) {
            logger_1.logger.error('[ProcessManager] write() - No process found for session', 'ProcessManager', {
                sessionId,
            });
            return false;
        }
        try {
            if (process.isTerminal && process.ptyProcess) {
                const command = data.replace(/\r?\n$/, '');
                if (command.trim()) {
                    process.lastCommand = command.trim();
                }
                process.ptyProcess.write(data);
                return true;
            }
            else if (process.childProcess?.stdin) {
                process.childProcess.stdin.write(data);
                return true;
            }
            return false;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed to write to process', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            return false;
        }
    }
    /**
     * Resize terminal (for pty processes)
     */
    resize(sessionId, cols, rows) {
        const process = this.processes.get(sessionId);
        if (!process || !process.isTerminal || !process.ptyProcess)
            return false;
        try {
            process.ptyProcess.resize(cols, rows);
            return true;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed to resize terminal', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            return false;
        }
    }
    /**
     * Send interrupt signal (SIGINT/Ctrl+C) to a process.
     * For child processes, escalates to kill() if the process doesn't exit
     * within a short timeout (Claude Code may not immediately exit on SIGINT).
     *
     * On Windows, POSIX signals are not supported for shell-spawned processes,
     * so we write Ctrl+C (\x03) to stdin instead. If that doesn't work, the
     * escalation timer falls through to kill() which uses taskkill /t /f.
     */
    interrupt(sessionId) {
        const process = this.processes.get(sessionId);
        if (!process)
            return false;
        // Mark the turn as user-interrupted BEFORE signalling. `interrupt()` (unlike
        // `kill()`) leaves the process in the map, so its `close` still reaches
        // ExitHandler - which coerces the null signal code to 0. Without this flag,
        // an instant stop (no output yet) would look identical to a clean silent
        // crash and trip the "exited without producing a response" guard.
        process.interrupted = true;
        try {
            if (process.sdkController) {
                // Server-backed (OpenCode SDK) process: abort the in-flight turn.
                process.sdkController.interrupt();
                return true;
            }
            else if (process.isTerminal && process.ptyProcess) {
                process.ptyProcess.write('\x03');
                return true;
            }
            else if (process.childProcess) {
                const child = process.childProcess;
                if ((0, platformDetection_1.isWindows)()) {
                    // On Windows, child.kill('SIGINT') is unreliable for shell-spawned
                    // processes. Write Ctrl+C to stdin as a gentle interrupt instead.
                    if (child.stdin && !child.stdin.destroyed && !child.stdin.writableEnded) {
                        child.stdin.write('\x03');
                        logger_1.logger.debug('[ProcessManager] Wrote Ctrl+C to stdin for Windows interrupt', 'ProcessManager', { sessionId });
                    }
                    else {
                        logger_1.logger.warn('[ProcessManager] stdin unavailable for Windows interrupt, will escalate to kill', 'ProcessManager', { sessionId });
                    }
                }
                else {
                    child.kill('SIGINT');
                }
                // The local child is only the ssh client for a remote agent; the agent
                // itself never sees that SIGINT. Ask its host to deliver one.
                this.signalRemote(sessionId, process, 'interrupt');
                // Escalate to forceful kill if the process doesn't exit promptly.
                // Some agents (e.g., Claude Code --print) may not exit on SIGINT alone.
                // Test for an observed exit, NOT `.killed`: node sets `.killed` as soon
                // as a signal is DELIVERED, so after the SIGINT above it was always true
                // on macOS and Linux and this escalation never fired there.
                const escalationTimer = setTimeout(() => {
                    const stillRunning = this.processes.get(sessionId);
                    const stillChild = stillRunning?.childProcess;
                    if (stillChild &&
                        stillChild === child &&
                        stillChild.exitCode === null &&
                        (stillChild.signalCode === null || stillChild.signalCode === undefined)) {
                        logger_1.logger.warn('[ProcessManager] Process did not exit after interrupt, escalating to kill', 'ProcessManager', { sessionId, pid: stillRunning.pid });
                        this.kill(sessionId);
                    }
                }, 2000);
                // Clear the timer if the process exits on its own
                child.once('exit', () => {
                    clearTimeout(escalationTimer);
                });
                return true;
            }
            return false;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed to interrupt process', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            return false;
        }
    }
    /**
     * Kill a specific process.
     *
     * PTY processes receive SIGTERM first; if the process hasn't exited after
     * PTY_KILL_ESCALATION_MS, it is sent SIGKILL. The process is removed from
     * the tracking map immediately so that a replacement can be spawned, but the
     * escalation timer keeps a reference to ensure the OS-level process dies.
     *
     * `shutdown: true` switches PTYs to SIGKILL with no escalation timer or
     * onExit listener. This collapses the window in which node-pty's worker
     * thread is still posting via napi_threadsafe_function while Electron
     * begins tearing down the Node environment - that race aborts inside
     * `ThreadSafeFunction::~ThreadSafeFunction → uv_mutex_lock` on macOS
     * (Sentry MAESTRO-3B). A SIGTERM grace period serves no purpose during
     * shutdown anyway since the user has already confirmed quit.
     */
    kill(sessionId, { sync = false, shutdown = false } = {}) {
        const proc = this.processes.get(sessionId);
        if (!proc)
            return false;
        try {
            if (proc.dataBufferTimeout) {
                clearTimeout(proc.dataBufferTimeout);
            }
            this.bufferManager.flushDataBuffer(sessionId);
            if (proc.sdkController) {
                // Server-backed (OpenCode SDK) process: no OS child to signal. Abort
                // the turn and tear down the SSE subscription; the stream ending emits
                // the exit event. Fall through to the map deletion below.
                proc.sdkController.kill();
            }
            else if (proc.isTerminal && proc.ptyProcess) {
                if ((0, platformDetection_1.isWindows)() && proc.pid) {
                    // On Windows, node-pty's kill() only terminates the direct ConPTY
                    // child (the shell), not grandchild processes it spawned (e.g., dev
                    // servers, watchers). Use taskkill /t /f to kill the entire tree.
                    this.killWindowsProcessTree(proc.pid, sessionId, sync);
                }
                else if (shutdown) {
                    // Shutdown path: SIGKILL the pty child immediately so the master fd
                    // reaches EOF, node-pty's worker thread exits, and its TSFN releases
                    // before Electron's environment teardown runs CleanupHandles.
                    try {
                        (0, commandKill_1.killPty)(proc.ptyProcess, 'SIGKILL');
                    }
                    catch {
                        // Process may already be dead
                    }
                }
                else {
                    const ptyProc = proc.ptyProcess;
                    const pid = proc.pid;
                    // Use SIGTERM (not the default SIGHUP which shells may survive on macOS)
                    try {
                        (0, commandKill_1.killPty)(ptyProc, 'SIGTERM');
                    }
                    catch {
                        // Process may already be dead
                    }
                    // Escalate to SIGKILL if the process doesn't exit promptly.
                    const escalationTimer = setTimeout(() => {
                        try {
                            (0, commandKill_1.killPty)(ptyProc, 'SIGKILL');
                            logger_1.logger.warn('[ProcessManager] PTY did not exit after SIGTERM, escalated to SIGKILL', 'ProcessManager', { sessionId, pid });
                        }
                        catch {
                            // Process already exited - expected after normal SIGTERM
                        }
                    }, PTY_KILL_ESCALATION_MS);
                    // Cancel escalation if the PTY exits on its own
                    ptyProc.onExit(() => {
                        clearTimeout(escalationTimer);
                    });
                }
            }
            else if (proc.childProcess) {
                this.signalRemote(sessionId, proc, 'terminate');
                const pid = proc.childProcess.pid;
                if ((0, platformDetection_1.isWindows)() && pid) {
                    this.killWindowsProcessTree(pid, sessionId, sync);
                }
                else if ((0, platformDetection_1.isWindows)()) {
                    logger_1.logger.warn('[ProcessManager] pid unavailable for Windows taskkill, falling back to SIGTERM', 'ProcessManager', { sessionId });
                    proc.childProcess.kill('SIGTERM');
                }
                else {
                    proc.childProcess.kill('SIGTERM');
                }
            }
            this.processes.delete(sessionId);
            return true;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed to kill process', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            return false;
        }
    }
    /**
     * Deliver a signal to an SSH-hosted agent on its remote host. A no-op for
     * local processes and for SSH spawns that recorded no remote pid.
     */
    signalRemote(sessionId, proc, mode) {
        if (!proc.sshRemotePidFile || !proc.command || !proc.args)
            return;
        (0, ssh_remote_signal_1.signalRemoteAgent)({
            sshCommand: proc.command,
            sshArgs: proc.args,
            pidFile: proc.sshRemotePidFile,
            sessionId,
        }, mode);
    }
    /**
     * Kill a process and its entire child tree on Windows using taskkill.
     * This is necessary because POSIX signals (SIGINT/SIGTERM) don't reliably
     * terminate shell-spawned processes on Windows.
     */
    killWindowsProcessTree(pid, sessionId, sync = false) {
        logger_1.logger.info('[ProcessManager] Using taskkill to terminate process tree on Windows', 'ProcessManager', { sessionId, pid, sync });
        if (sync) {
            // During shutdown, block until taskkill completes so the process tree
            // is actually dead before Electron exits.
            try {
                (0, child_process_1.execFileSync)('taskkill', ['/pid', String(pid), '/t', '/f'], {
                    timeout: 5000,
                });
            }
            catch {
                // taskkill returns non-zero if the process is already dead, which is fine
            }
        }
        else {
            (0, child_process_1.execFile)('taskkill', ['/pid', String(pid), '/t', '/f'], (error) => {
                if (error) {
                    // taskkill returns non-zero if the process is already dead, which is fine
                    logger_1.logger.debug('[ProcessManager] taskkill exited with error (process may already be terminated)', 'ProcessManager', { sessionId, pid, error: String(error) });
                }
            });
        }
    }
    /**
     * Kill all managed processes.
     * Snapshots the session IDs first because kill() deletes from the map.
     *
     * `shutdown: true` enables SIGKILL-immediate semantics for PTYs to avoid
     * the libuv/N-API teardown race that aborts the main process during
     * Electron environment cleanup (see kill() docs).
     */
    killAll({ shutdown = false } = {}) {
        const sessionIds = [...this.processes.keys()];
        for (const sessionId of sessionIds) {
            // Use sync kills so process trees are dead before the app exits.
            // On Windows this blocks briefly per process (taskkill is fast),
            // on POSIX this has no effect (SIGTERM is already non-blocking).
            this.kill(sessionId, { sync: true, shutdown });
        }
        // Tear down the shared OpenCode server(s) that back the SDK path.
        OpencodeServerManager_1.opencodeServerManager.shutdown();
    }
    /**
     * Get all active processes
     */
    getAll() {
        return Array.from(this.processes.values());
    }
    /**
     * Get a specific process
     */
    get(sessionId) {
        return this.processes.get(sessionId);
    }
    /**
     * Re-emit a corrected `usage` event for a local omp process whose model
     * context window could not be resolved when its first usage arrived, because
     * the catalog prime was still running. Called by the spawn handler when a
     * prime that exceeded the spawn cap finally lands.
     *
     * @returns true when a corrected event was emitted.
     */
    pushResolvedOmpContextWindow(sessionId, catalogKey) {
        return (0, StdoutHandler_1.pushResolvedOmpContextWindow)(this.processes, this, sessionId, catalogKey);
    }
    /**
     * Look up the *owning Maestro session id* for a given OS PID, or null if
     * the PID does not match any tracked agent-CLI process. Used by the
     * coworking bridge to bind a connection when an agent CLI (e.g. Codex)
     * does not propagate `MAESTRO_COWORKING_SESSION_ID` into the MCP
     * subprocess it spawned - the subprocess instead sends `process.ppid`
     * during handshake and we walk the parent chain to find the owning agent.
     *
     * Terminals are excluded: they don't spawn MCP clients, and skipping them
     * preserves the property that only AI-tab processes can ever satisfy a
     * coworking handshake.
     */
    getSessionIdByPid(pid) {
        if (!Number.isInteger(pid) || pid <= 0)
            return null;
        for (const proc of this.processes.values()) {
            if (proc.pid === pid && proc.toolType !== 'terminal') {
                return (0, coworking_session_id_1.resolveOwningMaestroSessionId)(proc.sessionId);
            }
        }
        return null;
    }
    /**
     * Get the output parser for a session's agent type
     */
    getParser(sessionId) {
        const process = this.processes.get(sessionId);
        return process?.outputParser || null;
    }
    /**
     * Parse a JSON line using the appropriate parser for the session
     */
    parseLine(sessionId, line) {
        const parser = this.getParser(sessionId);
        if (!parser)
            return null;
        return parser.parseJsonLine(line);
    }
    /**
     * Convenience wrapper for spawning a terminal tab PTY.
     * Uses the terminal tab session ID format {sessionId}-terminal-{tabId},
     * which causes PtySpawner to forward raw PTY data without filtering.
     */
    spawnTerminalTab(config) {
        const shell = config.shell || (0, defaults_1.getDefaultShell)();
        logger_1.logger.info('[ProcessManager] Spawning terminal tab PTY', 'ProcessManager', {
            sessionId: config.sessionId,
            cwd: config.cwd,
            shell,
            cols: config.cols || 80,
            rows: config.rows || 24,
        });
        return this.spawn({
            sessionId: config.sessionId,
            toolType: 'terminal',
            cwd: config.cwd,
            command: shell,
            args: [],
            shell,
            shellArgs: config.shellArgs,
            shellEnvVars: config.shellEnvVars,
            cols: config.cols || 80,
            rows: config.rows || 24,
        });
    }
    /**
     * Run a single command and capture stdout/stderr cleanly
     */
    runCommand(sessionId, command, cwd, shell, shellEnvVars, sshRemoteConfig) {
        if (sshRemoteConfig) {
            return this.sshCommandRunner.run(sessionId, command, cwd, sshRemoteConfig, shellEnvVars);
        }
        return this.localCommandRunner.run(sessionId, command, cwd, shell, shellEnvVars);
    }
    /**
     * Terminate an in-flight `runCommand()` for a sessionId (local or SSH).
     * Returns false when nothing is running under that id.
     */
    cancelCommand(sessionId) {
        return this.localCommandRunner.cancel(sessionId) || this.sshCommandRunner.cancel(sessionId);
    }
}
exports.ProcessManager = ProcessManager;
