"use strict";
/**
 * Context Grooming Utility
 *
 * Shared utility for context summarization/grooming operations.
 * Used by both the context merge handlers and group chat reset functionality.
 *
 * This module provides a consistent way to spawn a batch-mode agent process
 * with a prompt and collect the response. It handles:
 * - Spawning the agent with proper batch mode args
 * - SSH remote execution when the session is configured for it
 * - Collecting response data with idle timeout detection
 * - Overall timeout for long-running operations
 * - Proper cleanup on completion or error
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GroomingAgentError = void 0;
exports.cancelAllGroomingSessions = cancelAllGroomingSessions;
exports.groomContext = groomContext;
exports.getActiveGroomingSessionCount = getActiveGroomingSessionCount;
const uuid_1 = require("uuid");
const logger_1 = require("./logger");
const agent_args_1 = require("./agent-args");
const ssh_spawn_wrapper_1 = require("./ssh-spawn-wrapper");
const platformDetection_1 = require("../../shared/platformDetection");
const effortRejection_1 = require("../../shared/effortRejection");
const resolveClaudeSpawnMode_1 = require("../agents/resolveClaudeSpawnMode");
const probeRemoteMaestroP_1 = require("../agents/probeRemoteMaestroP");
const ssh_remote_resolver_1 = require("./ssh-remote-resolver");
const claudeTokenMode_1 = require("../../shared/claudeTokenMode");
const LOG_CONTEXT = '[ContextGroomer]';
const { localManagedLaunchDenial } = require('../security/local-managed-launch');
/**
 * A grooming run the agent itself reported as failed (an `agent-error` event).
 * Carries the error category the provider's parser already assigned, so a
 * caller can tell an expired login or a rate limit apart from a real fault
 * without re-matching the provider-specific wording of the message.
 */
class GroomingAgentError extends Error {
    constructor(message, agentErrorType) {
        // `name` stays 'Error' on purpose: it is the exception type Sentry groups
        // by, and renaming it would split every existing grooming issue in two.
        super(message);
        this.agentErrorType = agentErrorType;
    }
}
exports.GroomingAgentError = GroomingAgentError;
/**
 * Default timeout for grooming operations (5 minutes)
 */
const DEFAULT_GROOMING_TIMEOUT_MS = 5 * 60 * 1000;
/**
 * Idle timeout - if no data for this long and we have content, consider done
 */
const IDLE_TIMEOUT_MS = 5000;
/**
 * Minimum response length to consider valid for idle timeout
 */
const MIN_RESPONSE_LENGTH = 100;
/**
 * Track active grooming sessions for debugging/monitoring and cancellation
 */
const activeGroomingSessions = new Map();
/**
 * Cancel all active grooming sessions.
 * Called when user cancels a summarization operation.
 */
function cancelAllGroomingSessions() {
    logger_1.logger.info('Cancelling all grooming sessions', LOG_CONTEXT, {
        count: activeGroomingSessions.size,
    });
    for (const [sessionId, session] of activeGroomingSessions) {
        if (session.cancel) {
            logger_1.logger.debug('Cancelling grooming session', LOG_CONTEXT, { sessionId });
            session.cancel();
        }
    }
}
/**
 * Spawn a batch-mode agent process with a prompt and collect the response.
 *
 * This is the core grooming utility used for context summarization.
 * It handles spawning the agent, collecting output, and cleanup.
 *
 * @param options - Grooming options
 * @param processManager - The process manager instance
 * @param agentDetector - The agent detector instance
 * @returns Promise resolving to the grooming result
 */
async function groomContext(options, processManager, agentDetector) {
    const refusal = localManagedLaunchDenial(options.agentType, options.sessionSshRemoteConfig?.enabled);
    if (refusal) throw new Error(refusal);
    try {
        return await groomContextOnce(options, processManager, agentDetector);
    }
    catch (error) {
        // The provider refused the effort level this turn asked for (see
        // `shared/effortRejection.ts`). Callers pass an effort Maestro picked off
        // a static ladder for a throwaway turn, and a provider can retire a rung
        // without notice - so run it once more at the agent's own effort rather
        // than lose the summary. Only when an effort was actually sent, so a
        // refusal of the agent's own configured value cannot loop.
        const rejection = options.sessionCustomEffort !== undefined && options.sessionCustomEffort !== ''
            ? (0, effortRejection_1.parseEffortRejection)(error instanceof Error ? error.message : String(error))
            : null;
        if (!rejection)
            throw error;
        logger_1.logger.warn('Grooming effort rejected by the provider; retrying at the agent default', LOG_CONTEXT, { agentType: options.agentType, effort: options.sessionCustomEffort, ...rejection });
        return groomContextOnce({ ...options, sessionCustomEffort: undefined }, processManager, agentDetector);
    }
}
async function groomContextOnce(options, processManager, agentDetector) {
    const { projectRoot, agentType, prompt, agentSessionId, readOnlyMode = false, modelId, timeoutMs = DEFAULT_GROOMING_TIMEOUT_MS, sessionSshRemoteConfig, sshStore, sessionCustomPath, sessionCustomArgs, sessionCustomEnvVars, sessionCustomModel, sessionCustomEffort, sessionCustomServiceTier, disableTools = false, agentConfigValues, claudeTokenSource, acceptWorkspaceTrust, onProgress, } = options;
    const groomerSessionId = `groomer-${(0, uuid_1.v4)()}`;
    const startTime = Date.now();
    logger_1.logger.info('Starting context grooming', LOG_CONTEXT, {
        groomerSessionId,
        projectRoot,
        agentType,
        promptLength: prompt.length,
        hasSessionId: !!agentSessionId,
        hasSshConfig: !!sessionSshRemoteConfig?.enabled,
        sshRemoteId: sessionSshRemoteConfig?.remoteId,
    });
    // Get agent configuration
    const agent = await agentDetector.getAgent(agentType);
    if (!agent || !agent.available) {
        throw new Error(`Agent ${agentType} is not available`);
    }
    // Build args using the unified buildAgentArgs utility
    const baseArgs = (0, agent_args_1.buildAgentArgs)(agent, {
        baseArgs: agent.args || [],
        prompt: prompt,
        cwd: projectRoot,
        readOnlyMode,
        modelId,
        yoloMode: false,
        permissionMode: 'standard',
        agentSessionId,
    });
    // Apply agent config overrides (model, custom args, custom env vars)
    // This merges agent-level config with session-level overrides
    const configResolution = (0, agent_args_1.applyAgentConfigOverrides)(agent, baseArgs, {
        agentConfigValues: agentConfigValues ?? {},
        sessionCustomArgs,
        sessionCustomEnvVars,
        sessionCustomModel,
        sessionCustomEffort,
        sessionCustomServiceTier,
        isSshEnabled: sessionSshRemoteConfig?.enabled === true,
        readOnlyMode,
    });
    const resolvedArgs = disableTools && agent.noToolsArgs?.length
        ? [...configResolution.args, ...agent.noToolsArgs]
        : configResolution.args;
    const resolvedEnvVars = configResolution.effectiveCustomEnvVars;
    // Prefer the absolute path the detector resolved over the static `command`
    // field from the agent definition. `agent.command` is a bare name like
    // `claude`, which is not spawnable on Windows: the npm install leaves a
    // `claude.cmd` shim in %APPDATA%\npm and there is no bare `claude` on PATH,
    // so spawn() fails with ENOENT. Every other spawn site already resolves
    // `agent.path || agent.command`; the fallback keeps working on platforms
    // where the bare command is already on PATH and `path` is unset.
    //
    // `agent.path` is a LOCAL path. Grooming only ever spawns locally today (see
    // the note on the spawn call below), so that is correct as written - but
    // whoever routes grooming through SSH must not send this to a remote host,
    // which has its own filesystem. Remote execution uses the agent's
    // `binaryName`; `wrapSpawnWithSsh` handles that.
    const resolvedCommand = sessionCustomPath || agent.path || agent.command;
    // Apply SSH wrapping when the session runs on a remote host. ProcessManager
    // does NO SSH wrapping of its own - every spawn surface has to do this itself
    // (see spawnGroupChatAgent / cue-spawn-builder / the CLI agent-spawner), and
    // grooming used to just hand `sessionSshRemoteConfig` to spawn(), where it was
    // silently ignored. The prompt (and the transcript context it carries) then ran
    // on the local machine even though the user explicitly opted into SSH.
    let spawnCommand = resolvedCommand;
    let spawnArgs = resolvedArgs;
    let spawnCwd = projectRoot;
    let spawnPrompt = prompt;
    let spawnEnvVars = resolvedEnvVars;
    let sshStdinScript;
    let sshRemoteCommand;
    let sshRemoteUsed = null;
    // Claude token source: an agent set to TUI runs this turn through maestro-p,
    // the same as its chat turns. Same resolve-then-apply sequence as
    // spawnGroupChatAgent; a non-Claude agent always resolves to API.
    let claudeDecision = null;
    if (claudeTokenSource && agent.id === 'claude-code') {
        const sshEnabled = !!sessionSshRemoteConfig?.enabled;
        let sshMaestroPAvailable;
        if (sshEnabled && sshStore) {
            const sshRemote = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStore, {
                sessionSshConfig: sessionSshRemoteConfig,
            }).config;
            if (sshRemote)
                sshMaestroPAvailable = await (0, probeRemoteMaestroP_1.ensureRemoteMaestroPProbed)(sshRemote);
        }
        claudeDecision = (0, resolveClaudeSpawnMode_1.resolveClaudeSpawnMode)({
            agent,
            tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(claudeTokenSource, { sshEnabled, sshMaestroPAvailable }),
            sshEnabled,
            sshRemoteId: sessionSshRemoteConfig?.remoteId ?? undefined,
            command: resolvedCommand,
            sessionCustomPath,
            sessionCustomEnvVars: resolvedEnvVars,
            maestroPPath: claudeTokenSource.maestroPPath,
            now: new Date(),
        });
        if (!sshEnabled && claudeDecision.mode === 'interactive' && claudeDecision.maestroPBinPath) {
            const applied = (0, resolveClaudeSpawnMode_1.applyClaudeSpawnDecision)({
                decision: claudeDecision,
                interactiveModeArgs: agent.interactiveModeArgs,
                command: resolvedCommand,
                args: resolvedArgs,
                customEnvVars: resolvedEnvVars,
                maxWaitSeconds: Math.ceil(timeoutMs / 1000),
                acceptWorkspaceTrust,
            });
            spawnCommand = applied.command;
            spawnArgs = applied.args;
            spawnEnvVars = applied.customEnvVars;
        }
        logger_1.logger.info('Grooming token source resolved', LOG_CONTEXT, {
            groomerSessionId,
            mode: claudeDecision.mode,
        });
    }
    if (sessionSshRemoteConfig?.enabled) {
        if (!sshStore) {
            throw new Error('SSH remote execution is enabled for this session but no SSH settings store was ' +
                'provided to groomContext(). Refusing to run the prompt locally.');
        }
        // `projectRoot` is the LOCAL path for an SSH agent, and the remote shell
        // does `cd <cwd> || exit 1`. Prefer the configured remote working dir so
        // grooming lands in the same directory the agent's own turns run in.
        const remoteCwd = sessionSshRemoteConfig.workingDirOverride || projectRoot;
        // Remote TUI: maestro-p on the remote host drives the remote claude.
        // Null for the API path, which leaves the plain claude spawn untouched.
        const remoteInteractive = claudeDecision
            ? (0, resolveClaudeSpawnMode_1.buildRemoteInteractiveSpawn)({
                decision: claudeDecision,
                interactiveModeArgs: agent.interactiveModeArgs,
                remoteClaudeBin: claudeDecision.claudeRealBinPath,
                maxWaitSeconds: Math.ceil(timeoutMs / 1000),
                acceptWorkspaceTrust,
            })
            : null;
        const wrapped = await (0, ssh_spawn_wrapper_1.wrapSpawnWithSsh)({
            command: resolvedCommand,
            args: remoteInteractive
                ? [...remoteInteractive.prependArgs, ...resolvedArgs]
                : resolvedArgs,
            cwd: remoteCwd,
            prompt,
            customEnvVars: remoteInteractive
                ? { ...(resolvedEnvVars ?? {}), ...remoteInteractive.env }
                : resolvedEnvVars,
            promptArgs: agent.promptArgs,
            noPromptSeparator: agent.noPromptSeparator,
            // Never send a locally-detected absolute path to the remote host -
            // it does not exist there. A session custom path IS honored (for an
            // SSH session the user configures it as the remote path), matching
            // what the `process:spawn` handler does; otherwise resolve the agent
            // by binary name against the remote PATH.
            agentBinaryName: remoteInteractive
                ? remoteInteractive.command
                : sessionCustomPath || agent.binaryName,
        }, sessionSshRemoteConfig, sshStore);
        // wrapSpawnWithSsh falls back to the unmodified local config when the
        // remote can't be resolved. Fail loudly instead - the user opted into SSH,
        // so a local run is the wrong answer, not a graceful degradation.
        if (!wrapped.sshRemoteUsed) {
            throw new Error((0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(sessionSshRemoteConfig));
        }
        spawnCommand = wrapped.command;
        spawnArgs = wrapped.args;
        spawnCwd = wrapped.cwd;
        // The prompt now lives inside the SSH command line or the stdin script.
        spawnPrompt = wrapped.prompt;
        spawnEnvVars = wrapped.customEnvVars;
        sshStdinScript = wrapped.sshStdinScript;
        sshRemoteCommand = wrapped.sshRemoteCommand;
        sshRemoteUsed = wrapped.sshRemoteUsed;
        logger_1.logger.info('Grooming will run on SSH remote', LOG_CONTEXT, {
            groomerSessionId,
            remoteId: sshRemoteUsed.id,
            remoteName: sshRemoteUsed.name,
            viaStdinScript: !!sshStdinScript,
        });
    }
    // Create a promise that collects the response
    return new Promise((resolve, reject) => {
        let responseBuffer = '';
        let lastDataTime = Date.now();
        let idleCheckInterval = null;
        let resolved = false;
        let chunkCount = 0;
        let cancelled = false;
        const cleanup = () => {
            if (idleCheckInterval) {
                clearInterval(idleCheckInterval);
                idleCheckInterval = null;
            }
            processManager.off('data', onData);
            processManager.off('exit', onExit);
            processManager.off('agent-error', onError);
            activeGroomingSessions.delete(groomerSessionId);
        };
        const cancelOperation = () => {
            if (resolved)
                return;
            cancelled = true;
            resolved = true;
            logger_1.logger.info('Grooming cancelled by user', LOG_CONTEXT, { groomerSessionId });
            // Kill the process
            try {
                processManager.kill(groomerSessionId);
            }
            catch {
                // Process may have already exited
            }
            cleanup();
            reject(new Error('Grooming cancelled by user'));
        };
        // Track this grooming session with cancel function
        activeGroomingSessions.set(groomerSessionId, {
            groomerSessionId,
            startTime,
            cancel: cancelOperation,
        });
        const finishWithResponse = (reason) => {
            if (resolved || cancelled)
                return;
            resolved = true;
            cleanup();
            const durationMs = Date.now() - startTime;
            logger_1.logger.info('Grooming response collected', LOG_CONTEXT, {
                groomerSessionId,
                responseLength: responseBuffer.length,
                chunkCount,
                reason,
                durationMs,
            });
            resolve({
                response: responseBuffer,
                durationMs,
                completionReason: reason,
            });
        };
        const onData = (...args) => {
            const [eventSessionId, data] = args;
            if (eventSessionId !== groomerSessionId)
                return;
            chunkCount++;
            responseBuffer += data;
            lastDataTime = Date.now();
            if (chunkCount % 10 === 0 || chunkCount === 1) {
                logger_1.logger.debug('Grooming data chunk received', LOG_CONTEXT, {
                    groomerSessionId,
                    chunkCount,
                    totalLength: responseBuffer.length,
                });
            }
            // Emit progress update if callback provided
            if (onProgress) {
                onProgress({
                    chunkCount,
                    bytesReceived: responseBuffer.length,
                    elapsedMs: Date.now() - startTime,
                });
            }
        };
        const onExit = (...args) => {
            const [eventSessionId, exitCode] = args;
            if (eventSessionId !== groomerSessionId)
                return;
            logger_1.logger.info('Grooming process exited', LOG_CONTEXT, {
                groomerSessionId,
                exitCode,
                responseLength: responseBuffer.length,
            });
            finishWithResponse(`process exited with code ${exitCode}`);
        };
        const onError = (...args) => {
            const [eventSessionId, error] = args;
            if (eventSessionId !== groomerSessionId)
                return;
            cleanup();
            if (!resolved) {
                resolved = true;
                // `agent-error` emits an AgentError plain object (sessionId, type,
                // message, ...), not a real Error - `String(error)` would yield
                // "[object Object]". Pull `.message` out when present.
                const errorMsg = error instanceof Error
                    ? error.message
                    : typeof error === 'object' && error !== null && 'message' in error
                        ? String(error.message)
                        : String(error);
                const errorType = typeof error === 'object' && error !== null && 'type' in error
                    ? error.type
                    : undefined;
                logger_1.logger.error('Grooming error', LOG_CONTEXT, { groomerSessionId, error: errorMsg });
                reject(new GroomingAgentError(`Grooming error: ${errorMsg}`, errorType));
            }
        };
        // Listen for events BEFORE spawning
        processManager.on('data', onData);
        processManager.on('exit', onExit);
        processManager.on('agent-error', onError);
        // On Windows, grooming prompts often exceed cmd.exe's ~8KB command-line
        // limit (ENAMETOOLONG on spawn). Route the prompt via stdin instead.
        // SSH spawns already carry the prompt in the wrapped command (or in
        // `sshStdinScript`, which owns the child's stdin), so skip it there.
        const useStdinForPrompt = (0, platformDetection_1.isWindows)() && !sshRemoteUsed;
        // Spawn the process in batch mode
        const spawnResult = processManager.spawn({
            sessionId: groomerSessionId,
            toolType: agentType,
            cwd: spawnCwd,
            command: spawnCommand,
            args: spawnArgs,
            prompt: spawnPrompt, // Triggers batch mode (no PTY); undefined for SSH
            // For agents using flag-based prompt (e.g., OpenCode -p). Harmless for
            // SSH: the wrapper already applied them and `spawnPrompt` is undefined.
            promptArgs: agent.promptArgs,
            noPromptSeparator: agent.noPromptSeparator,
            sendPromptViaStdinRaw: useStdinForPrompt,
            // SSH remote execution (undefined for local spawns)
            sshStdinScript,
            sshRemoteCommand,
            sshRemoteId: sshRemoteUsed?.id,
            sshRemoteHost: sshRemoteUsed?.host,
            // Pass resolved env vars (merged from agent defaults + agent config + session overrides)
            customEnvVars: spawnEnvVars,
        });
        if (!spawnResult || spawnResult.pid <= 0) {
            cleanup();
            reject(new Error(`Failed to spawn grooming process for ${agentType}`));
            return;
        }
        logger_1.logger.debug('Spawned grooming batch process', LOG_CONTEXT, {
            groomerSessionId,
            pid: spawnResult.pid,
        });
        // Set up idle check
        idleCheckInterval = setInterval(() => {
            const idleTime = Date.now() - lastDataTime;
            if (idleTime > IDLE_TIMEOUT_MS && responseBuffer.length >= MIN_RESPONSE_LENGTH) {
                finishWithResponse('idle timeout with content');
            }
        }, 1000);
        // Overall timeout
        setTimeout(() => {
            if (!resolved) {
                logger_1.logger.warn('Grooming timeout', LOG_CONTEXT, {
                    groomerSessionId,
                    responseLength: responseBuffer.length,
                });
                if (responseBuffer.length > 0) {
                    finishWithResponse('overall timeout with content');
                }
                else {
                    cleanup();
                    resolved = true;
                    reject(new Error('Grooming timed out with no response'));
                }
            }
        }, timeoutMs);
    });
}
/**
 * Get the number of active grooming sessions (for debugging/monitoring)
 */
function getActiveGroomingSessionCount() {
    return activeGroomingSessions.size;
}

// Wait for the verified room launcher and a successful process exit. An idle
// stream or a partial response on timeout is insufficient to move a checkpoint.
async function collectRoomSummary(manager, launch) {
    const id = "groomer-" + (0, uuid_1.v4)();
    const controller = new AbortController();
    let output = "", settled = false, finish;
    const result = new Promise((resolve, reject) => {
        finish = (error) => {
            if (settled) return;
            settled = true;
            if (error) reject(error); else resolve(output);
        };
    });
    const data = (session, text) => {
        if (session !== id) return;
        output += text;
        if (output.length > 32000) finish(new Error("摘要输出过长。"));
    };
    const exit = (session, code) => {
        if (session === id) finish(code === 0 ? null : new Error("摘要进程失败，退出码 " + code));
    };
    const failure = (session, err) => {
        if (session === id) finish(new Error(err?.message || "摘要进程报告错误。"));
    };
    manager.on("data", data);
    manager.on("exit", exit);
    manager.on("agent-error", failure);
    const timer = setTimeout(() => finish(new Error("摘要超时，请重试。")), 120000);
    try {
        Promise.resolve().then(() => launch(id, controller.signal)).then(child => {
            if (!child || child.pid <= 0 || child.success === false) finish(new Error("无法启动摘要进程。"));
        }, finish);
        return await result;
    } catch (error) {
        controller.abort();
        try { manager.kill(id); } catch { /* The child may already have exited. */ }
        throw error;
    } finally {
        clearTimeout(timer);
        manager.off("data", data);
        manager.off("exit", exit);
        manager.off("agent-error", failure);
    }
}
exports.collectRoomSummary = collectRoomSummary;
