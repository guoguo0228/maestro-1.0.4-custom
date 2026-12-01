"use strict";
/**
 * Cue Process Lifecycle - spawns child processes, manages stdio capture,
 * enforces timeout with SIGTERM → SIGKILL escalation, and tracks active
 * processes for the Process Monitor.
 *
 * Single responsibility: process spawning and lifecycle management.
 * Does NOT know about template variables, agent definitions, or SSH -
 * it receives a fully resolved SpawnSpec and executes it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.killCueProcess = killCueProcess;
exports.trackCueProcess = trackCueProcess;
exports.runProcess = runProcess;
exports.stopProcess = stopProcess;
exports.stopAllProcesses = stopAllProcesses;
exports.getActiveProcessMap = getActiveProcessMap;
exports.getActiveProcessOutput = getActiveProcessOutput;
exports.getProcessList = getProcessList;
const child_process_1 = require("child_process");
const parsers_1 = require("../parsers");
const sentry_1 = require("../utils/sentry");
const logger_1 = require("../utils/logger");
const platformDetection_1 = require("../../shared/platformDetection");
const stringUtils_1 = require("../../shared/stringUtils");
const ssh_remote_signal_1 = require("../utils/ssh-remote-signal");
const SIGKILL_DELAY_MS = 5000;
// ─── Module State ────────────────────────────────────────────────────────────
/** Map of active Cue processes by runId */
const activeProcesses = new Map();
// ─── Internal Helpers ─────────��──────────────────────────────────────────────
/**
 * Extract clean human-readable text from agent stdout.
 * For agents that output JSON/NDJSON (like OpenCode --format json), parses each
 * line and collects text from 'result' events. When 'result' events have empty
 * text (e.g. Claude Code sometimes returns result:""), falls back to collecting
 * text from 'assistant' (partial) events. Falls back to raw stdout when no
 * parser is available or no text events are found (e.g. plain-text agents).
 */
function extractCleanStdout(rawStdout, toolType) {
    if (!rawStdout.trim()) {
        return rawStdout;
    }
    const parser = (0, parsers_1.getOutputParser)(toolType);
    if (!parser) {
        return rawStdout;
    }
    const resultParts = [];
    const assistantTextByMessage = new Map();
    const assistantTextWithoutId = [];
    for (const line of rawStdout.split('\n')) {
        if (!line.trim())
            continue;
        const event = parser.parseJsonLine(line);
        if (event?.type === 'result' && event.text) {
            resultParts.push(event.text);
        }
        else if (event?.type === 'text' && event.isPartial && event.text) {
            const raw = event.raw;
            const msgId = raw?.message?.id;
            if (msgId) {
                const existing = assistantTextByMessage.get(msgId) ?? '';
                if (event.text.length > existing.length) {
                    assistantTextByMessage.set(msgId, event.text);
                }
            }
            else {
                assistantTextWithoutId.push(event.text);
            }
        }
    }
    if (resultParts.length > 0)
        return resultParts.join('\n');
    const deduped = [...assistantTextByMessage.values(), ...assistantTextWithoutId];
    if (deduped.length > 0)
        return deduped.join('\n');
    return rawStdout;
}
/**
 * Per-agent stderr noise prefixes. These are informational diagnostics the
 * agent CLI emits on stderr even for successful runs - e.g. Codex printing
 * "Reading additional input from stdin..." before it observes EOF. Including
 * them in the activity-log "Errors" panel is misleading (nothing's wrong), so
 * we filter them out before storing the run result.
 *
 * Matching is intentionally lenient: each entry is a lowercased prefix, tested
 * after stripping ANSI escapes and trimming whitespace. A line matches if its
 * normalised form starts with the prefix. This catches variations with
 * trailing dots, timestamps, extra whitespace, or ANSI dimming that a strict
 * whole-line regex would miss. Real errors from the agent don't start with
 * these prefixes, so false-positives are very unlikely.
 */
const BENIGN_STDERR_PREFIXES = {
    codex: [
        // Codex `exec` writes this to stderr on every run because it supports
        // piping additional prompt text via stdin. When Cue passes the prompt
        // as a CLI argument and stdin is /dev/null the read returns EOF and
        // the message is pure noise. Observed variants include trailing dots
        // ("..."), ANSI dim codes, and the occasional "OK" suffix.
        'reading additional input from stdin',
    ],
};
/**
 * Strip known-benign lines from stderr before we store it on the run result.
 * Only applied when the agent type has a matching filter; otherwise returns
 * stderr unchanged.
 *
 * We strip ANSI codes and trim each candidate line before the prefix match so
 * dimmed / coloured diagnostics are caught alongside plain text. The ORIGINAL
 * line (with its ANSI and whitespace preserved) is kept if it's NOT noise,
 * so real errors render with their original formatting.
 */
function extractCleanStderr(rawStderr, toolType) {
    if (!rawStderr)
        return rawStderr;
    const prefixes = BENIGN_STDERR_PREFIXES[toolType];
    if (!prefixes || prefixes.length === 0)
        return rawStderr;
    const lines = rawStderr.split('\n');
    const kept = [];
    for (const line of lines) {
        const normalised = (0, stringUtils_1.stripAnsiCodes)(line).trim().toLowerCase();
        if (prefixes.some((prefix) => normalised.startsWith(prefix)))
            continue;
        kept.push(line);
    }
    const cleaned = kept.join('\n');
    // If all that's left is whitespace, collapse to empty so the UI hides the
    // Errors panel entirely instead of showing an empty red box.
    return cleaned.trim() ? cleaned : '';
}
// ─── Public API ─────────────���─────────────────────────���──────────────────────
/**
 * Kill a Cue child process, using taskkill on Windows to terminate the entire
 * process tree (POSIX signals don't work for shell-spawned processes on Windows).
 *
 * The one kill path for every Cue spawn (agent prompts, shell commands,
 * maestro-cli calls). `sync` is the shutdown path: it blocks on taskkill and
 * escalates to SIGKILL at once, because the event loop may drain before a
 * deferred timer fires. Otherwise returns the pending SIGKILL escalation timer
 * so a caller that settles first can clear it.
 */
function killCueProcess(child, sync = false) {
    if ((0, platformDetection_1.isWindows)() && child.pid) {
        if (sync) {
            try {
                (0, child_process_1.execFileSync)('taskkill', ['/pid', String(child.pid), '/t', '/f'], { timeout: 5000 });
            }
            catch {
                // taskkill returns non-zero when the process is already dead - fine.
            }
        }
        else {
            (0, child_process_1.execFile)('taskkill', ['/pid', String(child.pid), '/t', '/f'], (error) => {
                if (!error)
                    return;
                // A child that exited before taskkill ran makes it fail benignly.
                // Checking `child.exitCode` is locale-independent, unlike matching
                // the error message text.
                if (child.exitCode !== null || child.signalCode !== null)
                    return;
                (0, sentry_1.captureException)(error, { operation: 'cue:taskkill', pid: child.pid });
            });
        }
        return undefined;
    }
    child.kill('SIGTERM');
    if (sync) {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
        }
        return undefined;
    }
    // Escalate to SIGKILL after delay - only if the process hasn't actually exited.
    return setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
        }
    }, SIGKILL_DELAY_MS);
}
/**
 * Terminate the agent an SSH Cue run started on its remote host. Killing the
 * local ssh client alone leaves that agent running (see ssh-remote-signal.ts).
 */
function terminateRemoteCueAgent(runId, entry) {
    if (!entry.sshRemotePidFile)
        return;
    (0, ssh_remote_signal_1.signalRemoteAgent)({
        sshCommand: entry.command,
        sshArgs: entry.args,
        pidFile: entry.sshRemotePidFile,
        sessionId: runId,
    }, 'terminate');
}
/**
 * Register a running Cue child process. Every Cue spawn path registers here -
 * agent prompts ({@link runProcess}), `action: command` shell commands, and
 * maestro-cli calls - because this map is what the Process Monitor lists and
 * what Stop reaches. A spawn that skips it runs invisibly and cannot be stopped
 * from the UI.
 *
 * @returns Unregister function. Call it once the child settles; it only removes
 * this entry, so a stale call cannot drop a newer run under the same id.
 */
function trackCueProcess(runId, entry) {
    activeProcesses.set(runId, entry);
    return () => {
        if (activeProcesses.get(runId) === entry)
            activeProcesses.delete(runId);
    };
}
/**
 * Spawn a process from a SpawnSpec, capture stdio, and enforce timeout.
 *
 * Returns a promise that resolves with the process result when the child
 * exits (or is killed due to timeout).
 */
function runProcess(runId, spec, options) {
    const { toolType, timeoutMs, sshRemoteEnabled, sshStdinScript, stdinPrompt, onLog, onActivity } = options;
    return new Promise((resolve) => {
        let child, watchdogStop;
        // Only attach a writable stdin pipe when the SSH wrapper actually
        // needs to write a script or prompt down it. In local mode the prompt
        // is already passed as a CLI argument, and leaving stdin as an open
        // pipe causes some agents (notably Codex `exec`) to emit "Reading
        // additional input from stdin..." into the run output before they
        // observe EOF. `'ignore'` gives the child /dev/null for stdin so it
        // never tries to read - Claude already behaves correctly with either,
        // so this is safe across all agents.
        // A local run writes stdin only when the spec moved the prompt there (a
        // Windows `.cmd` shim, see cue-spawn-builder).
        const needsStdinWrite = sshRemoteEnabled
            ? Boolean(sshStdinScript) || Boolean(stdinPrompt)
            : Boolean(stdinPrompt);
        const stdinMode = needsStdinWrite ? 'pipe' : 'ignore';
        try {
            // maestro-p (interactive token mode) self-allocates its own PTY via
            // node-pty internally, so plain pipe stdio here is sufficient; no
            // caller-side TTY is needed. The prompt rides as a CLI positional, so
            // 'ignore' stdin is fine even in interactive mode.
            child = spec.startOwned ? spec.startOwned([stdinMode, 'pipe', 'pipe'], reason => { watchdogStop = reason; }) : (0, child_process_1.spawn)(spec.command, spec.args, {
                cwd: spec.cwd,
                env: spec.env,
                // cmd.exe for a Windows `.cmd` / `.bat` shim, which Node will not start
                // directly (spawn EINVAL, MAESTRO-R0). The builder escaped the args.
                shell: spec.shell ?? false,
                stdio: [stdinMode, 'pipe', 'pipe'],
            });
        }
        catch (err) {
            (0, sentry_1.captureException)(err, { operation: 'cue:spawn', runId, command: spec.command });
            resolve({
                stdout: '',
                stderr: `Spawn error: ${err instanceof Error ? err.message : String(err)}`,
                exitCode: null,
                status: 'failed',
            });
            return;
        }
        let stdout = '';
        let stderr = '';
        const sshRemotePidFile = sshStdinScript && sshRemoteEnabled && (0, ssh_remote_signal_1.sshConnectionArgs)(spec.args)
            ? (0, ssh_remote_signal_1.newRemotePidFilePath)()
            : undefined;
        const entry = {
            child,
            command: spec.command,
            args: spec.args,
            cwd: spec.cwd,
            toolType,
            startTime: Date.now(),
            sshRemoteCommand: spec.sshRemoteCommand,
            sshRemotePidFile,
            getStdout: () => stdout,
            getStderr: () => stderr,
        };
        const untrack = trackCueProcess(runId, entry);
        let settled = false;
        let timeoutTimer;
        const finish = (status, exitCode) => {
            if (settled)
                return;
            settled = true;
            untrack();
            if (timeoutTimer)
                clearTimeout(timeoutTimer);
            resolve({
                stdout: extractCleanStdout(stdout, toolType),
                stderr: extractCleanStderr(stderr, toolType),
                exitCode,
                status,
            });
        };
        // Capture stdout
        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (data) => {
            stdout += data;
            onActivity?.();
        });
        // Capture stderr
        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data', (data) => {
            stderr += data;
            onActivity?.();
        });
        // Handle process exit
        child.on('close', (code) => {
            const status = watchdogStop === 'timedOut' ? 'timeout' : code === 0 && !watchdogStop ? 'completed' : 'failed';
            finish(status, code);
        });
        // Handle spawn errors (async - e.g. ENOENT after spawn returns)
        child.on('error', (error) => {
            (0, sentry_1.captureException)(error, {
                operation: 'cue:childProcess:error',
                runId,
                command: spec.command,
            });
            stderr += `\nSpawn error: ${error.message}`;
            finish('failed', null);
        });
        // Handle stdin errors. A stream error with no listener is an uncaught
        // exception; a child that exits while a large prompt is still being
        // written raises EPIPE, and the exit that follows settles the run. Same
        // handling as ChildProcessSpawner.
        child.stdin?.on('error', (err) => {
            const errorCode = err.code;
            if (errorCode === 'EPIPE') {
                logger_1.logger.debug('[CUE] stdin EPIPE - process closed before write completed', 'Cue', {
                    runId,
                });
            }
            else {
                logger_1.logger.error('[CUE] stdin error', 'Cue', { runId, error: String(err) });
            }
        });
        // Write to stdin based on execution mode
        if (sshStdinScript && sshRemoteEnabled) {
            // SSH stdin script mode - send the full bash script via stdin
            child.stdin?.write(sshRemotePidFile ? (0, ssh_remote_signal_1.withRemotePidRecord)(sshStdinScript, sshRemotePidFile) : sshStdinScript);
            child.stdin?.end();
        }
        else if (stdinPrompt) {
            // SSH small prompt mode, or a local Windows `.cmd` shim - send the raw
            // prompt via stdin
            child.stdin?.write(stdinPrompt);
            child.stdin?.end();
        }
        else {
            // Local mode - prompt is already in the args
            child.stdin?.end();
        }
        // Enforce timeout - use platform-appropriate kill
        if (timeoutMs > 0) {
            timeoutTimer = setTimeout(() => {
                if (settled)
                    return;
                onLog('cue', `[CUE] Run ${runId} timed out after ${timeoutMs}ms, killing process`);
                terminateRemoteCueAgent(runId, entry);
                killCueProcess(child);
                // If the process exits after kill, mark as timeout
                child.removeAllListeners('close');
                child.on('close', (code) => {
                    finish('timeout', code);
                });
            }, timeoutMs);
        }
    });
}
/**
 * Stop a running Cue process by runId.
 * On Windows uses taskkill /t /f; on POSIX sends SIGTERM then SIGKILL after 5s.
 *
 * @returns true if the process was found and signaled, false if not found
 */
function stopProcess(runId) {
    const entry = activeProcesses.get(runId);
    if (!entry)
        return false;
    terminateRemoteCueAgent(runId, entry);
    killCueProcess(entry.child);
    return true;
}
/**
 * Stop all active Cue processes. Called during application shutdown to prevent
 * orphaned processes surviving after the main Electron process exits.
 */
function stopAllProcesses() {
    for (const [runId, entry] of activeProcesses) {
        // Use sync kills so process trees are dead before the app exits.
        terminateRemoteCueAgent(runId, entry);
        killCueProcess(entry.child, true);
        activeProcesses.delete(runId);
    }
}
/**
 * Get the map of currently active processes (for testing/monitoring).
 */
function getActiveProcessMap() {
    return activeProcesses;
}
/**
 * Snapshot the in-flight stdout/stderr for a still-running Cue process.
 * Returns null when the runId has no active process (already finished, never
 * started, or running on a different engine instance). Buffers are returned
 * raw - callers must trim/format for display.
 */
function getActiveProcessOutput(runId) {
    const entry = activeProcesses.get(runId);
    if (!entry)
        return null;
    return { stdout: entry.getStdout(), stderr: entry.getStderr() };
}
/**
 * Get serializable info about active Cue processes (for Process Monitor).
 * Filters out entries where the process PID is unavailable (spawn failure).
 */
function getProcessList() {
    const result = [];
    for (const [runId, entry] of activeProcesses) {
        if (entry.child.pid) {
            result.push({
                runId,
                pid: entry.child.pid,
                command: entry.command,
                args: entry.args,
                cwd: entry.cwd,
                toolType: entry.toolType,
                startTime: entry.startTime,
                sshRemoteCommand: entry.sshRemoteCommand,
            });
        }
    }
    return result;
}
