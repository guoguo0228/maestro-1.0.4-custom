"use strict";
/**
 * Cue Shell Executor - runs an `action: command` subscription whose
 * `command.mode` is `'shell'`.
 *
 * The command string is substituted with template variables and then spawned
 * through the user's shell (`shell: true`) so PATH and quoting/pipes/globs
 * resolve as if typed in a terminal. cwd is the owning session's project root.
 * Output, exit code, and timeout handling mirror the agent executor so chained
 * `agent.completed` subscriptions can read shell stdout via {{CUE_SOURCE_OUTPUT}}.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.executeCueShell = executeCueShell;
const child_process_1 = require("child_process");
const templateVariables_1 = require("../../shared/templateVariables");
const cue_template_context_builder_1 = require("./cue-template-context-builder");
const sentry_1 = require("../utils/sentry");
const ssh_spawn_wrapper_1 = require("../utils/ssh-spawn-wrapper");
const ssh_reachability_1 = require("../ssh-reachability");
const getShellPath_1 = require("../runtime/getShellPath");
const spawnPath_1 = require("../utils/spawnPath");
const cue_process_lifecycle_1 = require("./cue-process-lifecycle");
/**
 * Execute a Cue-triggered shell command. Spawns via `shell: true` in
 * `projectRoot`, captures stdout/stderr/exitCode, and enforces timeout
 * (SIGTERM → SIGKILL after 5s).
 */
async function executeCueShell(config) {
    const { runId, session, subscription, event, shellCommand, projectRoot, templateContext, timeoutMs, onLog, sshRemoteConfig, sshStore, } = config;
    const startedAt = new Date().toISOString();
    const startTime = Date.now();
    const failedResult = (message) => ({
        runId,
        sessionId: session.id,
        sessionName: session.name,
        subscriptionName: subscription.name,
        pipelineName: subscription.pipeline_name,
        event,
        status: 'failed',
        stdout: '',
        stderr: message,
        exitCode: null,
        durationMs: Date.now() - startTime,
        startedAt,
        endedAt: new Date().toISOString(),
    });
    const trimmed = shellCommand?.trim();
    if (!trimmed) {
        const message = `Cue subscription "${subscription.name}" has no shell command`;
        onLog('error', message);
        return failedResult(message);
    }
    templateContext.cue = (0, cue_template_context_builder_1.buildCueTemplateContext)(event, subscription, runId);
    const substitutedCommand = (0, templateVariables_1.substituteTemplateVariables)(trimmed, templateContext);
    onLog('cue', `[CUE] Executing shell run ${runId}: "${subscription.name}" → ${substitutedCommand} (${event.type})`);
    // Resolve spawn parameters. For SSH-remote sessions, wrap the command so it
    // executes on the remote host inside `projectRoot` (which is a remote path).
    // We pass the user's shell string as `bash -c <cmd>` so the remote shell
    // still parses pipes/quotes/globs - mirroring local `shell: true` behavior.
    let spawnCommand = substitutedCommand;
    let spawnArgs = [];
    let spawnCwd = projectRoot;
    let spawnEnv = { ...process.env };
    let useLocalShell = true;
    /** The remote this run goes through, for the reachability tracker. */
    let sshRemoteId;
    if (sshRemoteConfig?.enabled && sshStore) {
        let wrapped;
        try {
            wrapped = await (0, ssh_spawn_wrapper_1.wrapSpawnWithSsh)({
                command: 'bash',
                args: ['-c', substitutedCommand],
                cwd: projectRoot,
            }, sshRemoteConfig, sshStore);
        }
        catch (err) {
            (0, sentry_1.captureException)(err, { operation: 'cue:shell:sshWrap', runId });
            return failedResult(`SSH wrap error: ${err instanceof Error ? err.message : String(err)}`);
        }
        // A missing or disabled remote comes back unwrapped. Running it locally
        // would execute the user's command on this machine in a cwd that is a
        // REMOTE path, so fail the run instead.
        if (!wrapped.sshRemoteUsed) {
            const message = (0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(sshRemoteConfig);
            onLog('error', `[CUE] Shell run ${runId} not started: ${message}`);
            return failedResult(message);
        }
        spawnCommand = wrapped.command;
        spawnArgs = wrapped.args;
        spawnCwd = wrapped.cwd;
        spawnEnv = { ...process.env, ...(wrapped.customEnvVars || {}) };
        useLocalShell = false;
        sshRemoteId = wrapped.sshRemoteUsed.id;
        onLog('cue', `[CUE] Shell run ${runId} executing on SSH remote "${wrapped.sshRemoteUsed.name}"`);
    }
    // macOS GUI apps inherit a minimal launchd PATH (no `~/.local/bin`,
    // `/opt/homebrew/bin`, etc.), so shell commands that rely on user-installed
    // binaries fail with "command not found". Source the user's login-shell PATH
    // to match terminal behavior. When the probe fails (a slow `.zshrc` blows its
    // 2s budget), fall back to the expanded spawn PATH rather than the inherited
    // one: that IS the launchd PATH, which is exactly what broke (#1573). SSH mode
    // is unaffected - the remote shell resolves PATH on its own host.
    if (useLocalShell) {
        let shellPath = '';
        try {
            shellPath = await (0, getShellPath_1.getShellPath)();
        }
        catch (err) {
            (0, sentry_1.captureMessage)(`cue:shell falling back to expanded PATH: ${err instanceof Error ? err.message : String(err)}`, 'warning');
        }
        spawnEnv.PATH = shellPath || (0, spawnPath_1.buildSpawnPath)();
    }
    return new Promise((resolve) => {
        let child;
        try {
            child = (0, child_process_1.spawn)(spawnCommand, spawnArgs, {
                cwd: spawnCwd,
                env: spawnEnv,
                // For local mode, `shell: true` makes the user's shell resolve
                // PATH and handle quoting/pipes/globs. For SSH mode, the remote
                // `/bin/bash -c` inside the wrapper already parses the command,
                // and the outer spawn just invokes `ssh` - no local shell needed.
                shell: useLocalShell,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        }
        catch (err) {
            (0, sentry_1.captureException)(err, { operation: 'cue:shell:spawn', runId, command: substitutedCommand });
            resolve(failedResult(`Spawn error: ${err instanceof Error ? err.message : String(err)}`));
            return;
        }
        let stdout = '';
        let stderr = '';
        // Registered with the shared Cue registry so the Process Monitor lists
        // the run and Stop reaches it. A shell command has no agent behind it,
        // so it reports as a terminal process.
        const untrack = (0, cue_process_lifecycle_1.trackCueProcess)(runId, {
            child,
            command: spawnCommand,
            args: spawnArgs,
            cwd: spawnCwd,
            toolType: 'terminal',
            startTime,
            getStdout: () => stdout,
            getStderr: () => stderr,
        });
        let settled = false;
        let timedOut = false;
        let timeoutTimer;
        let sigkillTimer;
        const finish = (status, exitCode) => {
            if (settled)
                return;
            settled = true;
            untrack();
            if (timeoutTimer)
                clearTimeout(timeoutTimer);
            if (sigkillTimer)
                clearTimeout(sigkillTimer);
            resolve({
                runId,
                sessionId: session.id,
                sessionName: session.name,
                subscriptionName: subscription.name,
                pipelineName: subscription.pipeline_name,
                event,
                status,
                stdout,
                stderr,
                exitCode,
                durationMs: Date.now() - startTime,
                startedAt,
                endedAt: new Date().toISOString(),
            });
        };
        child.stdout?.setEncoding('utf8');
        child.stdout?.on('data', (data) => {
            stdout += data;
        });
        child.stderr?.setEncoding('utf8');
        child.stderr?.on('data', (data) => {
            stderr += data;
        });
        // Use a `timedOut` flag rather than swapping listeners. Swapping races
        // with a queued 'close' event: Node timers fire in the timers phase
        // before the I/O phase, so a child that exits naturally at nearly the
        // same instant as the timeout can have its 'close' event re-routed to
        // the new handler, falsely reporting a timeout.
        child.on('close', (code) => {
            // Our own timeout kill says nothing about the host.
            if (sshRemoteId && !timedOut)
                (0, ssh_reachability_1.noteSshExit)(sshRemoteId, code);
            finish(timedOut ? 'timeout' : code === 0 ? 'completed' : 'failed', code);
        });
        child.on('error', (error) => {
            // During a timeout-triggered kill the OS/process may emit 'error'
            // before 'close'. Short-circuit so the run is reported as 'timeout'
            // rather than 'failed'.
            if (timedOut)
                return;
            (0, sentry_1.captureException)(error, {
                operation: 'cue:shell:childProcess:error',
                runId,
                command: substitutedCommand,
            });
            stderr += `\nSpawn error: ${error.message}`;
            finish('failed', null);
        });
        if (timeoutMs > 0) {
            timeoutTimer = setTimeout(() => {
                if (settled)
                    return;
                onLog('cue', `[CUE] Shell run ${runId} timed out after ${timeoutMs}ms, killing process`);
                timedOut = true;
                sigkillTimer = (0, cue_process_lifecycle_1.killCueProcess)(child);
            }, timeoutMs);
        }
    });
}
