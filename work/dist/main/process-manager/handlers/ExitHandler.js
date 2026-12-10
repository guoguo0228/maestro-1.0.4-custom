"use strict";
// src/main/process-manager/handlers/ExitHandler.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExitHandler = void 0;
const logger_1 = require("../../utils/logger");
const error_patterns_1 = require("../../parsers/error-patterns");
const usage_aggregator_1 = require("../../parsers/usage-aggregator");
const imageUtils_1 = require("../utils/imageUtils");
const provisionalAgentError_1 = require("../utils/provisionalAgentError");
const agentErrorEmit_1 = require("../utils/agentErrorEmit");
const sentry_1 = require("../../utils/sentry");
const getters_1 = require("../../stores/getters");
const ssh_reachability_1 = require("../../ssh-reachability");
const sshConnection_1 = require("../../../shared/sshConnection");
const CopilotShutdownWaiter_1 = require("../CopilotShutdownWaiter");
const agentConstants_1 = require("../../../shared/agentConstants");
const generation_1 = require("../generation");
const agentInstall_1 = require("../../../shared/agentInstall");
const constants_1 = require("../../constants");
const stderrSummary_1 = require("../utils/stderrSummary");
const nativeCommandPermissionDenied = /^jetski: no output produced\s+[—–-]\s+a tool required the "command" permission that headless mode cannot prompt\b/im;
/**
 * Handles process exit events for child processes.
 * Processes final batch mode output, detects errors, and emits events.
 */
class ExitHandler {
    constructor(deps) {
        this.processes = deps.processes;
        this.emitter = deps.emitter;
        this.bufferManager = deps.bufferManager;
    }
    /**
     * Handle process exit event.
     *
     * Async because some agents need post-exit reconciliation against
     * on-disk session state before the renderer is told the agent is
     * done (currently: Copilot CLI - see `awaitCopilotShutdown`).
     * Callers fire-and-forget, so errors are caught internally.
     */
    async handleExit(sessionId, code, exitingProcess, signal) {
        const managedProcess = exitingProcess ?? this.processes.get(sessionId);
        if (!managedProcess) {
            this.emitter.emit('exit', sessionId, code, signal, {
                signal: signal || null,
                stopReason: null,
                stderrSummary: null,
                errorType: null,
                commandPermissionDenied: null,
            });
            return;
        }
        const { isBatchMode, isStreamJsonMode, outputParser, toolType } = managedProcess;
        // Flush any remaining buffered data before exit
        this.bufferManager.flushDataBuffer(sessionId, managedProcess);
        logger_1.logger.debug('[ProcessManager] Child process exit event', 'ProcessManager', {
            sessionId,
            code,
            signal: signal || null,
            isBatchMode,
            isStreamJsonMode,
            jsonBufferLength: managedProcess.jsonBuffer?.length || 0,
            jsonBufferPreview: managedProcess.jsonBuffer
                ? (0, stderrSummary_1.sanitizeDiagnosticText)(managedProcess.jsonBuffer, { neutralizeDirectives: false }).substring(0, 200)
                : undefined,
        });
        // Debug: Log exit details for synopsis sessions
        if (sessionId.includes('-synopsis-')) {
            logger_1.logger.info('[ProcessManager] Synopsis session exit', 'ProcessManager', {
                sessionId,
                exitCode: code,
                signal: signal || null,
                resultEmitted: managedProcess.resultEmitted,
                streamedTextLength: managedProcess.streamedText?.length || 0,
                streamedTextPreview: managedProcess.streamedText
                    ? (0, stderrSummary_1.sanitizeDiagnosticText)(managedProcess.streamedText, { neutralizeDirectives: false }).substring(0, 200)
                    : '(empty)',
                stdoutBufferLength: managedProcess.stdoutBuffer?.length || 0,
                stderrBufferLength: managedProcess.stderrBuffer?.length || 0,
                stderrPreview: managedProcess.stderrBuffer
                    ? (0, stderrSummary_1.sanitizeDiagnosticText)(managedProcess.stderrBuffer, { neutralizeDirectives: false }).substring(0, 200)
                    : '(empty)',
            });
        }
        // Copilot CLI: wait for the on-disk shutdown marker before emitting
        // `exit`. Copilot can keep working in subagent processes after our
        // parent process closes, and `session.shutdown` is only ever
        // written to `events.jsonl` - never to stdout in batch mode. If
        // we emit `exit` immediately, the renderer flips to idle while
        // Copilot is still doing real work; the user has to manually poke
        // the tab to discover work is ongoing. When the shutdown marker
        // is found, we also re-derive the authoritative final answer from
        // disk so the rendered text matches what Copilot truly finished
        // with (not the stale planning narration our parent saw last).
        await this.awaitCopilotShutdown(sessionId, managedProcess);
        // The main guard. `awaitCopilotShutdown` is the only suspension point in
        // this method, so it is the only place a replacement can claim the session
        // id mid-flight, and this is the earliest point the question can be asked
        // for everything downstream. (That method has awaits of its OWN and emits
        // from inside them, so it carries a second check at its emit site - this
        // one runs after it has already returned.) Every step below emits
        // into shared per-session state (batch-mode result text, the stream-json
        // remainder, the streamedText fallback, usage, agent-error, query-complete,
        // the final flush, exit), so a guard placed any lower silently lets some of
        // this process's output land in the successor's turn.
        if (this.isSuperseded(sessionId, managedProcess)) {
            logger_1.logger.warn('[ProcessManager] Session re-spawned during exit handling, suppressing all exit side effects', 'ProcessManager', { sessionId, code });
            return;
        }
        const isModerator = constants_1.REGEX_MODERATOR_SESSION.test(sessionId);
        // Shutdown already recorded this particular turn and is now terminating it.
        if (isModerator && require("../../app-lifecycle/quit-handler").wasModeratorInterruptedOnQuit(sessionId)) {
            managedProcess.interrupted = true;
            managedProcess.errorEmitted = true;
        }
        const isUserStopped = Boolean(managedProcess.interrupted ||
            managedProcess.stopReason === 'cancelled' ||
            managedProcess.stopReason === 'stopped');
        if (isUserStopped) {
            managedProcess.interrupted = true;
        }
        // An in-turn error notice still held at exit had nothing after it, so the
        // turn ended on it. Emit it first: ahead of the exit event it explains, and
        // ahead of detectErrorFromExit below, which would report a vaguer failure.
        // A notice still undecided when the user pressed Stop is dropped instead:
        // the turn ended on the stop, not on the notice, and raising it would show a
        // red error for a turn the user deliberately abandoned (see `interrupted`).
        let detectedError = !managedProcess.interrupted && managedProcess.provisionalError
            ? managedProcess.provisionalError
            : null;
        if (managedProcess.interrupted) {
            managedProcess.provisionalError = undefined;
        }
        (0, provisionalAgentError_1.settleProvisionalAgentError)(this.emitter, this.bufferManager, sessionId, managedProcess, {
            flushStreamedText: isStreamJsonMode,
        });
        // Handle regular batch mode (not stream-json)
        if (isBatchMode && !isStreamJsonMode && managedProcess.jsonBuffer) {
            this.handleBatchModeExit(sessionId, managedProcess);
        }
        // Handle stream-json mode: process any remaining jsonBuffer content
        // The jsonBuffer may contain the last line if it didn't end with \n.
        // Without this, short-lived processes (tab-naming, batch ops) can lose
        // their result message if it's the last line without a trailing newline.
        if (isStreamJsonMode && managedProcess.jsonBuffer?.trim() && outputParser) {
            const remainingLine = managedProcess.jsonBuffer.trim();
            managedProcess.jsonBuffer = '';
            logger_1.logger.debug('[ProcessManager] Processing remaining jsonBuffer at exit', 'ProcessManager', {
                sessionId,
                remainingLineLength: remainingLine.length,
                remainingLinePreview: (0, stderrSummary_1.sanitizeDiagnosticText)(remainingLine, { neutralizeDirectives: false }).substring(0, 200),
            });
            // Scoped to the parse alone. A malformed last line is an expected,
            // recoverable condition with a defined fallback (emit it raw), but
            // classifying and dispatching the event below is not - widening this
            // catch around that work would swallow a real defect AND emit the failed
            // envelope's JSON to the user as if it were the answer.
            let event = null;
            try {
                event = outputParser.parseJsonLine(remainingLine);
            }
            catch {
                this.bufferManager.emitDataBuffered(sessionId, remainingLine, managedProcess);
            }
            // Capture the provider's session id BEFORE dispatching, and for a failed
            // envelope as much as a successful one. When the flushed line is the first
            // event to carry one - a short-lived run whose whole output is this single
            // trailing envelope - this is the only chance to record it. Without it the
            // tab has no id to resume from, so recovery from a *recoverable* error
            // silently opens a fresh conversation and drops the context the retry was
            // supposed to continue. StdoutHandler does this for mid-stream lines; the
            // flush is the same event arriving without a trailing newline.
            if (event) {
                const eventSessionId = outputParser.extractSessionId(event);
                if (eventSessionId) {
                    managedProcess.agentSessionId = eventSessionId;
                    if (!managedProcess.sessionIdEmitted) {
                        managedProcess.sessionIdEmitted = true;
                        this.emitter.emit('session-id', sessionId, eventSessionId);
                    }
                }
            }
            // A terminal envelope that reports a FAILURE has to leave through the
            // error path, not the result path. Emitting its text as data would render
            // a provider failure as the agent's answer, and dropping it silently is
            // worse still: `detectErrorFromExit` below returns null on exit code 0, so
            // a CLI that reports the failure in-band and then exits clean would settle
            // the turn with no answer and no error at all - the tab just stops, and no
            // retry or recovery handling ever fires.
            // `interrupted` (the user pressed Stop) suppresses this the same way it
            // does in StdoutHandler: a terminal envelope flushed on the way out of a
            // deliberate stop is not a turn failure.
            if (event?.type === 'warning') {
                // Match StdoutHandler when the last diagnostic has no trailing newline.
                // This is display-only: do not add it to stderrBuffer or the answer.
                if (event.text)
                    this.emitter.emit('stderr', sessionId, `${event.text}\n`);
            }
            else if (event?.type === 'error' &&
                !managedProcess.errorEmitted &&
                !managedProcess.interrupted) {
                const agentError = outputParser.detectErrorFromParsed(event.raw ?? event);
                if (agentError) {
                    agentError.sessionId = sessionId;
                    if (managedProcess.sshRemoteId) {
                        agentError.sshRemoteId = managedProcess.sshRemoteId;
                    }
                    detectedError = agentError;
                    (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, agentError, { flushStreamedText: true });
                }
            }
            else if (event && outputParser.isResultMessage(event) && !managedProcess.resultEmitted) {
                managedProcess.resultEmitted = true;
                const resultText = event.text || managedProcess.streamedText || '';
                if (resultText) {
                    this.bufferManager.emitDataBuffered(sessionId, resultText, managedProcess);
                }
            }
        }
        // Handle stream-json mode: emit accumulated streamed text if no result was emitted
        // Some agents (like Factory Droid) don't send explicit "done" events, they just exit
        if (isStreamJsonMode && !managedProcess.resultEmitted && managedProcess.streamedText) {
            managedProcess.resultEmitted = true;
            logger_1.logger.debug('[ProcessManager] Emitting streamed text at exit (no result event)', 'ProcessManager', {
                sessionId,
                streamedTextLength: managedProcess.streamedText.length,
            });
            this.bufferManager.emitDataBuffered(sessionId, managedProcess.streamedText, managedProcess);
        }
        // A CLI that never started is not a crash. Classified ahead of the parser,
        // whose fallback for an unrecognized non-zero exit is the bare
        // "Agent exited with code N" that gives the user nothing to act on.
        if (!managedProcess.errorEmitted && !isUserStopped && code !== 0) {
            const notInstalled = this.notInstalledError(sessionId, managedProcess, {
                exitCode: code,
                stderr: managedProcess.stderrBuffer || '',
                command: managedProcess.command,
            });
            if (notInstalled) {
                logger_1.logger.info('[ProcessManager] Agent CLI could not be started', 'ProcessManager', {
                    sessionId,
                    toolType,
                    exitCode: code,
                    command: managedProcess.command,
                });
                detectedError = notInstalled;
                (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, notInstalled);
            }
        }
        // agy can exit 0 or 1 after refusing a command in print mode. Pass only this
        // native stderr signature via exitContext so Layer 2 can surface a clear notice.
        let commandPermissionDenied = null;
        if (toolType === 'antigravity' &&
            !managedProcess.sshRemoteId &&
            !managedProcess.interrupted &&
            !managedProcess.errorEmitted &&
            !signal &&
            (code === 0 || code === 1) &&
            nativeCommandPermissionDenied.test(managedProcess.stderrBuffer || '')) {
            const id = managedProcess.agentSessionId;
            const conversationId = managedProcess.sessionIdEmitted &&
                typeof id === 'string' &&
                /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
                ? id
                : undefined;
            commandPermissionDenied = {
                kind: 'antigravity-command-permission',
                conversationId,
                isModerator,
            };
        }
        // Surface internal watchdog stop reasons (timedOut / modeUnavailable / registrationFailed)
        // ahead of generic detectErrorFromExit so they are neither swallowed nor misclassified.
        if (!managedProcess.errorEmitted &&
            !managedProcess.interrupted &&
            !commandPermissionDenied &&
            managedProcess.stopReason &&
            managedProcess.stopReason !== 'cancelled' &&
            managedProcess.stopReason !== 'stopped') {
            let stopAgentError = null;
            if (managedProcess.stopReason === 'timedOut') {
                stopAgentError = {
                    type: 'network_error',
                    message: '无头进程运行超时，已被看门狗中止。',
                    recoverable: true,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: { exitCode: code, signal: signal || null, stopReason: managedProcess.stopReason },
                };
            }
            else if (managedProcess.stopReason === 'modeUnavailable') {
                stopAgentError = {
                    type: 'permission_denied',
                    message: 'Antigravity 无头自动审批模式（--mode auto）当前不可用，已阻止降级执行。',
                    recoverable: true,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: { exitCode: code, signal: signal || null, stopReason: managedProcess.stopReason },
                };
            }
            else if (managedProcess.stopReason === 'registrationFailed') {
                stopAgentError = {
                    type: 'agent_crashed',
                    message: '无头进程未能完成宿主注册，已中止启动。',
                    recoverable: true,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: { exitCode: code, signal: signal || null, stopReason: managedProcess.stopReason },
                };
            }
            if (stopAgentError) {
                detectedError = stopAgentError;
                (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, stopAgentError);
            }
        }
        // Check for errors using the parser (if not already emitted, stopped by user, or matched as jetski)
        if (outputParser && !managedProcess.errorEmitted && !commandPermissionDenied && !isUserStopped) {
            const parserCode = code === null && signal ? null : code;
            const rawDetected = outputParser.detectErrorFromExit(parserCode, managedProcess.stderrBuffer || '', managedProcess.stdoutBuffer || managedProcess.streamedText || '', signal);
            // ssh that never reached the host exits 255, and every parser's last
            // resort calls a bare non-zero exit a crash ("Agent exited with code
            // 255"). Emitting that here would set errorEmitted and skip the SSH
            // checks below, so the outage dialog and the availability retry, which
            // both key on a network_error carrying sshRemoteId, never fire.
            const isSshTransportCrash = rawDetected?.type === 'agent_crashed' &&
                Boolean(managedProcess.sshRemoteId) &&
                (0, sshConnection_1.isSshConnectionFailure)(code) &&
                !managedProcess.interrupted;
            if (rawDetected && !isSshTransportCrash) {
                rawDetected.sessionId = sessionId;
                if (managedProcess.sshRemoteId) {
                    rawDetected.sshRemoteId = managedProcess.sshRemoteId;
                }
                if (signal) {
                    rawDetected.signal = rawDetected.signal || signal;
                    if (rawDetected.raw && typeof rawDetected.raw === 'object' && !rawDetected.raw.signal) {
                        rawDetected.raw = { ...rawDetected.raw, signal };
                    }
                    if (typeof rawDetected.message === 'string' && !rawDetected.message.includes(signal)) {
                        rawDetected.message = rawDetected.message.replace(/\bwith code null\b/gi, `by signal ${signal}`);
                        if (!rawDetected.message.includes(signal)) {
                            rawDetected.message = `${rawDetected.message} (signal ${signal})`;
                        }
                    }
                }
                const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)(rawDetected);
                detectedError = agentError;
                logger_1.logger.debug('[ProcessManager] Error detected from exit', 'ProcessManager', {
                    sessionId,
                    exitCode: code,
                    signal: signal || null,
                    errorType: agentError.type,
                    errorMessage: agentError.message,
                });
                (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, agentError);
            }
        }
        // Tell the reachability tracker how ssh ended. A Stop kills the local ssh
        // client, which then exits 255 too, so a stopped turn proves nothing.
        if (managedProcess.sshRemoteId && !isUserStopped) {
            (0, ssh_reachability_1.noteSshExit)(managedProcess.sshRemoteId, code);
        }
        // Check for SSH-specific errors at exit (only when running via SSH remote)
        if (!managedProcess.errorEmitted &&
            !isUserStopped &&
            managedProcess.sshRemoteId &&
            (code !== 0 || managedProcess.stderrBuffer)) {
            // Only check stderr for SSH errors - NOT stdout.
            // Stdout contains structured JSONL agent output whose text content (e.g.,
            // assistant messages quoting shell commands) can false-positive match SSH
            // error patterns like "command not found". Real SSH transport errors appear
            // on stderr (shell init failures, connection drops, missing binaries).
            const stderrToCheck = managedProcess.stderrBuffer || '';
            const safeStderrPreview300 = (0, stderrSummary_1.sanitizeDiagnosticText)(stderrToCheck, { neutralizeDirectives: false }).substring(0, 300);
            const safeStderrPreview500 = (0, stderrSummary_1.sanitizeDiagnosticText)(stderrToCheck, { neutralizeDirectives: false }).substring(0, 500);
            // Log detailed info before SSH error check to help debug shell parse errors
            logger_1.logger.info('[ProcessManager] Checking for SSH errors at exit', 'ProcessManager', {
                sessionId,
                exitCode: code,
                sshRemoteId: managedProcess.sshRemoteId,
                stderrLength: stderrToCheck.length,
                stderrPreview: safeStderrPreview300,
            });
            const sshError = (0, error_patterns_1.matchSshErrorPattern)(stderrToCheck);
            if (sshError) {
                const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)({
                    type: sshError.type,
                    message: sshError.message,
                    recoverable: sshError.recoverable,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: {
                        exitCode: code,
                        stderr: stderrToCheck,
                    },
                });
                // Log at INFO level so it's visible in system logs
                logger_1.logger.info('[ProcessManager] SSH error detected at exit', 'ProcessManager', {
                    sessionId,
                    exitCode: code,
                    errorType: agentError.type,
                    errorMessage: agentError.message,
                    stderrPreview: safeStderrPreview500,
                });
                detectedError = agentError;
                (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, agentError);
            }
            else if (code === sshConnection_1.SSH_CONNECTION_FAILED_EXIT_CODE && !managedProcess.interrupted) {
                // ssh itself failed and said so in words no pattern knows: a tunnel
                // (`tailcat Ping: context deadline exceeded`, `Connection closed by
                // UNKNOWN port 65535`) or a host that dropped mid-handshake. Without
                // this the turn just ended, with no error on the tab at all.
                const remote = (0, getters_1.getSshRemoteById)(managedProcess.sshRemoteId);
                const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)({
                    type: 'network_error',
                    message: (0, sshConnection_1.describeSshUnreachable)(remote ?? { name: '', host: managedProcess.sshRemoteId }, stderrToCheck),
                    recoverable: true,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: { exitCode: code, stderr: stderrToCheck },
                });
                logger_1.logger.info('[ProcessManager] SSH connection failure at exit', 'ProcessManager', {
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    stderrPreview: safeStderrPreview500,
                });
                detectedError = agentError;
                (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, agentError);
            }
            else if (code !== 0) {
                // Log SSH failures even if no pattern matched, to help debug
                logger_1.logger.warn('[ProcessManager] SSH command failed without matching error pattern', 'ProcessManager', {
                    sessionId,
                    exitCode: code,
                    sshRemoteId: managedProcess.sshRemoteId,
                    stderrPreview: safeStderrPreview500,
                });
            }
        }
        // omp silent-exit hardening. Oh My Pi can exit cleanly (code 0) right after
        // startup / TTSR-rule registration having emitted NO `agent_end`, no result,
        // and no streamed text (observed: the main-turn process went silent while
        // the paired tab-namer turn completed normally). Every branch above then
        // no-ops - `detectErrorFromExit` returns null on code 0, and the streamed-
        // text fallback has nothing to flush - so the tab clears its busy pill to an
        // empty "done" state with no answer and no error, indistinguishable from
        // success. That is the reported "started, never went busy, appeared done,
        // no answer" turn. Surface a recoverable, non-auto-retrying `agent_crashed`
        // (see NON_RETRYABLE_TYPES) so the turn visibly fails and the user can
        // resend. Scoped to omp to avoid tripping legitimate empty helper turns of
        // other agents. User stops are excluded: `kill()` removes the process before
        // `close` (early return above), and `interrupt()` sets `interrupted`.
        if (toolType === 'omp' &&
            isStreamJsonMode &&
            !managedProcess.resultEmitted &&
            !managedProcess.errorEmitted &&
            !managedProcess.interrupted &&
            !managedProcess.streamedText?.trim() &&
            !sessionId.endsWith('-terminal') &&
            !sessionId.includes('-synopsis-') &&
            !sessionId.startsWith('tab-naming-')) {
            const agentError = {
                type: 'agent_crashed',
                message: 'Oh My Pi exited without producing a response. The agent process ended early (for example right after startup) before sending any output. Please send your message again.',
                recoverable: true,
                agentId: toolType,
                sessionId,
                sshRemoteId: managedProcess.sshRemoteId,
                timestamp: Date.now(),
                raw: { exitCode: code },
            };
            logger_1.logger.warn('[ProcessManager] omp exited with no result, error, or output - surfacing recoverable error', 'ProcessManager', { sessionId, exitCode: code });
            detectedError = agentError;
            (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(this.emitter, this.bufferManager, sessionId, managedProcess, agentError);
        }
        // Clean up temp image files if any
        if (managedProcess.tempImageFiles && managedProcess.tempImageFiles.length > 0) {
            (0, imageUtils_1.cleanupTempFiles)(managedProcess.tempImageFiles);
        }
        // Emit query-complete for batch mode processes. Listeners flush buffered data
        // and thinking text and send WakaTime heartbeats. No stats row is written from
        // it: the renderer records each turn, with its tokens and cost, and a second
        // writer here double-counted every Auto Run turn.
        if (isBatchMode && managedProcess.querySource) {
            const duration = Date.now() - managedProcess.startTime;
            this.emitter.emit('query-complete', sessionId, {
                sessionId,
                agentType: toolType,
                source: managedProcess.querySource,
                startTime: managedProcess.startTime,
                duration,
                projectPath: managedProcess.projectPath,
                tabId: managedProcess.tabId,
            });
            logger_1.logger.debug('[ProcessManager] Query complete event emitted', 'ProcessManager', {
                sessionId,
                duration,
                source: managedProcess.querySource,
            });
        }
        // Final flush: ensure any data buffered during exit processing
        // (e.g., from jsonBuffer remainder or streamedText fallback) is emitted
        // before the exit event, so listeners see all data before exit fires.
        this.bufferManager.flushDataBuffer(sessionId, managedProcess);
        // Re-checked immediately before settling the turn: `flushDataBuffer` above
        // is async-adjacent enough that a replacement can still land between the
        // two points.
        if (this.isSuperseded(sessionId, managedProcess)) {
            logger_1.logger.warn('[ProcessManager] Session re-spawned during exit handling, suppressing exit event', 'ProcessManager', { sessionId, code });
            return;
        }
        // Release ownership BEFORE notifying listeners. A replay handler can spawn
        // the next process synchronously from `exit`, and it must find the key free
        // rather than racing this one's teardown. Only OUR entry is deleted:
        // deleting unconditionally would untrack a successor that already claimed
        // the key, leaving a process the user cannot stop.
        if (this.processes.get(sessionId) === managedProcess) {
            this.processes.delete(sessionId);
        }
        // A call still open when the process exits (Claude's last assistant
        // message is closed only by the next mark) is finished here.
        for (const sample of managedProcess.callTimer?.finish() ?? []) {
            this.emitter.emit('token-speed', sessionId, managedProcess.toolType, sample);
        }
        let errorType = detectedError?.type || null;
        if (!errorType && !isUserStopped && managedProcess.errorEmitted && outputParser) {
            const inferred = outputParser.detectErrorFromExit(code === 0 ? 1 : code, managedProcess.stderrBuffer || '', managedProcess.stdoutBuffer || managedProcess.streamedText || '', signal);
            errorType = inferred?.type || null;
        }
        const stderrSummary = managedProcess.stderrBuffer
            ? (0, stderrSummary_1.buildStderrSummary)(managedProcess.stderrBuffer, {
                headTruncated: Boolean(managedProcess.stderrTruncated && !managedProcess.stderrTruncatedClean),
                verifiedCleanHead: Boolean(managedProcess.stderrTruncated && managedProcess.stderrTruncatedClean),
            })
            : null;
        const exitContext = {
            signal: signal || null,
            stopReason: managedProcess.stopReason || null,
            stderrSummary: stderrSummary || null,
            errorType,
            commandPermissionDenied: commandPermissionDenied || null,
        };
        if (toolType === 'codex' || toolType === 'antigravity') {
            const single = /^(.*?)(?:-ai-.+|-batch-\d+)$/.exec(sessionId);
            if (single || sessionId.startsWith('group-chat-')) {
                require('../../stats/sidebar-quota').onSidebarQuotaTurn(toolType, single?.[1]);
            }
        }
        this.emitter.emit('exit', sessionId, code, signal, exitContext);
    }
    /**
     * True when a newer spawn has taken over this session id, so this process's
     * remaining work must not touch shared per-session state.
     *
     * Generation first: it stays meaningful after the successor deletes its own
     * map entry, which is exactly when an identity check silently starts passing
     * again. The map comparison is kept as a fallback for processes registered
     * without a generation.
     */
    isSuperseded(sessionId, managedProcess) {
        if ((0, generation_1.isSupersededGeneration)(sessionId, managedProcess.spawnGeneration))
            return true;
        const current = this.processes.get(sessionId);
        return current !== undefined && current !== managedProcess;
    }
    /**
     * For Copilot CLI batch sessions, block emitting `exit` until the
     * authoritative `session.shutdown` event has been written to the
     * on-disk events.jsonl, or activity has clearly stopped. On success
     * also override `streamedText` with the disk-derived final answer
     * so the downstream flush emits Copilot's real conclusion, not the
     * possibly-stale text our parent process captured before it died.
     *
     * No-op for non-Copilot agents. For SSH-remote Copilot sessions the
     * events file lives on the remote host, so the reads below go over SSH
     * (resolved from `sshRemoteId`); without this the remote context gauge
     * would stay stuck at 0% since `currentTokens` never appears on stdout.
     */
    async awaitCopilotShutdown(sessionId, managedProcess) {
        if (managedProcess.toolType !== 'copilot-cli')
            return;
        const agentSessionId = managedProcess.agentSessionId;
        if (!agentSessionId)
            return;
        // Resolve the full SSH config for remote sessions. If the agent was
        // configured for SSH but the remote can't be resolved, skip rather than
        // reading a non-existent local file (which would never match).
        let sshRemote = null;
        if (managedProcess.sshRemoteId) {
            sshRemote = (0, getters_1.getSshRemoteById)(managedProcess.sshRemoteId) ?? null;
            if (!sshRemote) {
                logger_1.logger.warn('[ProcessManager] Copilot SSH remote unresolved; skipping disk reconciliation', 'ProcessManager', { sessionId, agentSessionId, sshRemoteId: managedProcess.sshRemoteId });
                return;
            }
        }
        let result;
        try {
            result = await (0, CopilotShutdownWaiter_1.waitForCopilotShutdown)(agentSessionId, { sshRemote });
        }
        catch (err) {
            logger_1.logger.warn('[ProcessManager] Copilot shutdown wait threw', 'ProcessManager', {
                sessionId,
                agentSessionId,
                error: String(err),
            });
            return;
        }
        logger_1.logger.info('[ProcessManager] Copilot shutdown wait completed', 'ProcessManager', {
            sessionId,
            agentSessionId,
            result,
        });
        if (result !== 'observed')
            return;
        try {
            const finalAnswer = await (0, CopilotShutdownWaiter_1.readCopilotFinalAnswer)(agentSessionId, undefined, sshRemote);
            if (finalAnswer && finalAnswer.content) {
                managedProcess.streamedText = finalAnswer.content;
            }
        }
        catch (err) {
            logger_1.logger.warn('[ProcessManager] Failed to read Copilot final answer', 'ProcessManager', {
                sessionId,
                agentSessionId,
                error: String(err),
            });
        }
        // Disk-derived usage snapshot. Copilot writes per-turn token counts and
        // the live `currentTokens` context-window state ONLY into the on-disk
        // `session.shutdown` event in batch mode; the stdout stream never
        // carries them, so the streaming usage path emits nothing and the
        // context gauge stays at 0% for every tab. Read it now and emit a
        // `usage` event with the same shape the parser would have produced if
        // session.shutdown had appeared on stdout. See the docstring on
        // `readCopilotShutdownUsage` for the field-mapping rationale.
        try {
            const usage = await (0, CopilotShutdownWaiter_1.readCopilotShutdownUsage)(agentSessionId, undefined, sshRemote);
            if (usage) {
                const contextWindow = managedProcess.contextWindow && managedProcess.contextWindow > 0
                    ? managedProcess.contextWindow
                    : agentConstants_1.FALLBACK_CONTEXT_WINDOW;
                // This method has its own awaits (the shutdown wait plus two disk
                // reads), so a replacement can claim the session id before we get
                // here - and `usage` is keyed by sessionId alone, so it would land on
                // the live successor and misreport its context gauge with the dead
                // turn's token counts. handleExit's guard runs only after this method
                // RETURNS, so it cannot cover this emit.
                if (this.isSuperseded(sessionId, managedProcess)) {
                    logger_1.logger.warn('[ProcessManager] Session re-spawned during Copilot reconciliation, dropping usage', 'ProcessManager', { sessionId, agentSessionId });
                    return;
                }
                this.emitter.emit('usage', sessionId, {
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    cacheReadInputTokens: usage.cacheReadInputTokens,
                    cacheCreationInputTokens: usage.cacheCreationInputTokens,
                    totalCostUsd: 0,
                    contextWindow,
                    reasoningTokens: usage.reasoningTokens,
                });
            }
        }
        catch (err) {
            logger_1.logger.warn('[ProcessManager] Failed to read Copilot disk-derived usage', 'ProcessManager', {
                sessionId,
                agentSessionId,
                error: String(err),
            });
        }
    }
    /**
     * Handle batch mode exit - parse accumulated JSON
     */
    handleBatchModeExit(sessionId, managedProcess) {
        try {
            const jsonResponse = JSON.parse(managedProcess.jsonBuffer);
            // Emit the result text (only once per process)
            if (jsonResponse.result && !managedProcess.resultEmitted) {
                managedProcess.resultEmitted = true;
                this.emitter.emit('data', sessionId, jsonResponse.result);
            }
            // Emit session_id if present (only once per process)
            if (jsonResponse.session_id && !managedProcess.sessionIdEmitted) {
                managedProcess.sessionIdEmitted = true;
                this.emitter.emit('session-id', sessionId, jsonResponse.session_id);
            }
            // Extract and emit usage statistics
            if (jsonResponse.modelUsage ||
                jsonResponse.usage ||
                jsonResponse.total_cost_usd !== undefined) {
                const usageStats = (0, usage_aggregator_1.aggregateModelUsage)(jsonResponse.modelUsage, jsonResponse.usage || {}, jsonResponse.total_cost_usd || 0);
                this.emitter.emit('usage', sessionId, usageStats);
            }
        }
        catch (error) {
            // A SyntaxError here just means the agent didn't answer with JSON: in
            // batch mode some agents fall back to plain prose ("Hello. I'm ...") or
            // emit a TUI frame with box-drawing characters when they can't honor
            // the JSON output flag. That's an expected shape we already recover
            // from by emitting the raw buffer below, so it isn't worth a Sentry
            // report. Anything else thrown out of the block above (a real fault in
            // aggregateModelUsage or an emit handler) still gets captured. (MAESTRO-V9)
            if (!(error instanceof SyntaxError)) {
                void (0, sentry_1.captureException)(error);
            }
            logger_1.logger.warn('[ProcessManager] Failed to parse JSON response', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            // Emit raw buffer as fallback
            this.emitter.emit('data', sessionId, managedProcess.jsonBuffer);
        }
    }
    /**
     * An `agent_not_installed` error when the evidence says the agent's CLI could
     * not be started at all, or null when it ran (and failed some other way).
     *
     * Local agents only. Over SSH the binary lives on the remote host, where a
     * missing CLI is already reported by the SSH error bank - and the install
     * command named here would be for the wrong machine. Terminal shells are not
     * agents, so a 127 from a command typed into one is the user's business.
     */
    notInstalledError(sessionId, managedProcess, evidence) {
        if (managedProcess.sshRemoteId || managedProcess.isTerminal)
            return null;
        if (managedProcess.toolType === 'terminal')
            return null;
        const missingBinary = (0, agentInstall_1.classifyMissingBinary)(evidence);
        if (!missingBinary)
            return null;
        return {
            type: 'agent_not_installed',
            message: (0, agentInstall_1.agentNotInstalledMessage)(managedProcess.toolType, missingBinary.reason, process.platform, missingBinary.runtime),
            recoverable: true,
            agentId: managedProcess.toolType,
            sessionId,
            timestamp: Date.now(),
            raw: {
                exitCode: evidence.exitCode ?? undefined,
                stderr: evidence.stderr,
            },
        };
    }
    /**
     * Handle process error event (spawn failures, etc.)
     */
    handleError(sessionId, error) {
        const managedProcess = this.processes.get(sessionId);
        const safeErrorMsg = (0, stderrSummary_1.sanitizeDiagnosticText)(error?.message || String(error), { neutralizeDirectives: false });
        logger_1.logger.error('[ProcessManager] Child process error', 'ProcessManager', {
            sessionId,
            error: safeErrorMsg,
        });
        // Emit agent error for process spawn failures. ENOENT means the binary is
        // not there at all, which the user fixes by installing it - not by
        // restarting an agent that can never start.
        const notInstalled = managedProcess
            ? this.notInstalledError(sessionId, managedProcess, {
                errorCode: error.code,
                stderr: error.message,
                command: managedProcess.command,
            })
            : null;
        let emittedError = null;
        if (managedProcess && !managedProcess.errorEmitted && notInstalled) {
            managedProcess.errorEmitted = true;
            emittedError = (0, stderrSummary_1.sanitizeAgentErrorPayload)(notInstalled);
            this.emitter.emit('agent-error', sessionId, emittedError);
        }
        else if (managedProcess && !managedProcess.errorEmitted) {
            managedProcess.errorEmitted = true;
            const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)({
                type: 'agent_crashed',
                message: `Agent process error: ${safeErrorMsg}`,
                recoverable: true,
                agentId: managedProcess.toolType,
                sessionId,
                sshRemoteId: managedProcess.sshRemoteId,
                timestamp: Date.now(),
                raw: {
                    stderr: error.message,
                },
            });
            emittedError = agentError;
            this.emitter.emit('agent-error', sessionId, agentError);
        }
        // Clean up temp image files if any
        if (managedProcess?.tempImageFiles && managedProcess.tempImageFiles.length > 0) {
            (0, imageUtils_1.cleanupTempFiles)(managedProcess.tempImageFiles);
        }
        this.emitter.emit('data', sessionId, `[error] ${safeErrorMsg}`);
        this.emitter.emit('exit', sessionId, 1, undefined, {
            signal: null,
            stopReason: managedProcess?.stopReason || null,
            stderrSummary: error?.message ? (0, stderrSummary_1.buildStderrSummary)(error.message) : null,
            errorType: emittedError?.type || null,
            commandPermissionDenied: null,
        });
        this.processes.delete(sessionId);
    }
}
exports.ExitHandler = ExitHandler;
