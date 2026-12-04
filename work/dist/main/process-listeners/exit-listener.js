"use strict";
/**
 * Process exit listener.
 * Handles process exit events, including group chat moderator/participant exits.
 * This is the largest and most complex listener with routing, recovery, and synthesis logic.
 *
 * Layer 2 contract: every group-chat exit path that the user can perceive as
 * "no reply" must persist a notice BEFORE it settles the room. The notices go
 * through `postRoomNotice` (single write path, messageId idempotency, terminal
 * turn gate). Layer 1's four-argument `exit` event is the only source for
 * signal / stopReason / stderrSummary / errorType / commandPermissionDenied.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isDeletedGroupChatFailure = isDeletedGroupChatFailure;
exports.isRemovedParticipantFailure = isRemovedParticipantFailure;
exports.setupExitListener = setupExitListener;
const sentry_1 = require("../utils/sentry");
const types_1 = require("./types");
const copilot_usage_extractor_1 = require("../group-chat/copilot-usage-extractor");
const { postRoomNotice, describeExit, isTurnTerminal, markTurnTerminal, whenTurnNoticesSettled } = require("../group-chat/group-chat-notices");
/**
 * True when routing a participant's response failed only because the group chat
 * no longer exists.
 *
 * Participants keep running after the user deletes their group chat, so the exit
 * that fires minutes later routes into a chat `loadGroupChat` can no longer
 * find. The listener already handles it (the participant is marked done and the
 * buffer is cleared), so it is an expected outcome of a normal user action
 * rather than a defect worth reporting (MAESTRO-M4). Any other routing failure
 * still reaches Sentry.
 */
function isDeletedGroupChatFailure(error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /^Group chat not found: /i.test(message);
}
/**
 * True when routing a participant's response failed only because the user
 * removed that participant while it was still working.
 *
 * `removeParticipant` kills the participant's process and drops it from the
 * chat; it is the only code path that removes a participant once added, and
 * `addParticipant` persists before anything is spawned. So the exit that the
 * kill produces routes into a chat that no longer lists the participant, and
 * `routeAgentResponse` throws `Participant '<name>' not found in group chat`.
 * The listener already recovers (participant marked done), and the fallback
 * path retried the same routing, so each removal produced two Sentry events
 * (MAESTRO-WJ).
 */
function isRemovedParticipantFailure(error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /^Participant '.*' not found in group chat$/i.test(message);
}
/** Routing failures caused by a user deleting the chat or removing the participant. */
function isExpectedRoutingFailure(error) {
    return isDeletedGroupChatFailure(error) || isRemovedParticipantFailure(error);
}
/**
 * Build the human-readable command-permission notice. Kept in this file so the
 * command-permission text used by the exit path and the (eventual) queue path
 * cannot drift apart.
 */
function commandPermissionContent(commandPermission, roleLabel) {
    const conversationId = commandPermission?.conversationId;
    const nextStep = conversationId
        ? '如需继续，可在同一账号的交互终端运行 agy --conversation ' + conversationId + '，查看该会话并逐项确认。'
        : '如需继续，可在同一账号的交互终端打开该会话并逐项确认。';
    return 'Antigravity ' + roleLabel + '的命令需要人工确认，本轮已停止。请先核对已经执行的步骤，避免重复操作。' + nextStep;
}
/** True when the classified stop is a deliberate user stop, not a failure. */
function isUserStop(stopReason) {
    return stopReason === 'cancelled' || stopReason === 'stopped';
}
/** True when the exit is an abnormal termination (not a clean completion). */
function isAbnormalExit(code, signal, stopReason) {
    if (signal)
        return true;
    if (typeof code === 'number' && code !== 0)
        return true;
    return Boolean(stopReason && !isUserStop(stopReason));
}
/** Diagnostic suffix for a notice; already redacted by Layer 1. */
function summarySuffix(exitContext) {
    const summary = exitContext?.stderrSummary;
    return summary ? ' 诊断摘要：' + summary : '';
}
/** DeepSeek Harness's "session recorded under a different cwd" signature. */
function isDirectoryMismatch(exitContext) {
    if (exitContext?.errorType !== 'session_not_found')
        return false;
    return /\bwas recorded in\b[\s\S]{0,500}?,\s*not\b/i.test(exitContext?.stderrSummary || '');
}
/**
 * Sets up the exit listener for process termination.
 * Handles:
 * - Power management cleanup
 * - Group chat moderator exit (routing buffered output)
 * - Group chat participant exit (routing, recovery, synthesis triggering)
 * - Regular process exit forwarding
 * - Web broadcast of exit events
 */
function setupExitListener(processManager, deps) {
    const { safeSend, getProcessManager, getAgentDetector, getWebServer, powerManager, outputBuffer, outputParser, groupChatEmitters, groupChatRouter, groupChatStorage, sessionRecovery, debugLog, logger, patterns, getCueEngine, isCueEnabled, getSshRemoteByName, getAgentContextWindow, } = deps;
    const { REGEX_MODERATOR_SESSION } = patterns;
    const reportedModeratorErrors = new Set();
    // Notice deps are resolved at call time: the IPC emitters are assigned after
    // listeners are registered, so capturing `emitMessage` here would capture undefined.
    const emitRoomMessage = (groupChatId, message) => groupChatEmitters.emitMessage?.(groupChatId, message);
    const noticeDeps = {
        emitMessage: emitRoomMessage,
        logger,
        loadGroupChat: (id) => groupChatStorage.loadGroupChat(id),
    };
    const postNotice = (groupChatId, notice, logPath) => postRoomNotice(groupChatId,
        logPath ? { ...notice, logPath } : notice, noticeDeps);
    /**
     * Wait for a turn's notice write, but never let a stalled disk keep the
     * room on 'agent-working' forever. The notice layer already degrades an
     * append error; this cap covers a hung I/O call.
     */
    async function waitForNoticeFlush(turnId) {
        await Promise.race([
            whenTurnNoticesSettled(turnId),
            new Promise((resolve) => setTimeout(resolve, 5000)),
        ]).catch(() => { });
    }
    // A moderator `agent-error` already explained the turn. `session_not_found`
    // is excluded because the participant branch owns recovery (and the
    // renderer suppresses that type), not a generic terminal notice.
    processManager.on('agent-error', (sessionId, agentError) => {
        if (REGEX_MODERATOR_SESSION.test(sessionId) && agentError?.type !== 'session_not_found') {
            reportedModeratorErrors.add(sessionId);
        }
    });
    /** Extract only visible answer text from a buffered stream. */
    function visibleText(bufferedOutput, agentType) {
        if (!bufferedOutput || !bufferedOutput.trim())
            return '';
        try {
            return String(outputParser.extractTextFromStreamJson(bufferedOutput, agentType) || '').trim();
        }
        catch (error) {
            logger.warn('[GroupChat] Could not parse buffered output for a notice', 'ProcessListener', {
                agentType,
                error: String(error),
            });
            return '';
        }
    }
    async function loadChatWithRetry(groupChatId) {
        try {
            return await groupChatStorage.loadGroupChat(groupChatId);
        }
        catch (firstErr) {
            void (0, sentry_1.captureException)(firstErr);
            debugLog('GroupChat:Debug', ` First chat load failed, retrying after 100ms...`);
            logger.warn('[GroupChat] Chat load failed, retrying once', 'ProcessListener', {
                error: String(firstErr),
                groupChatId,
            });
            await new Promise((resolve) => setTimeout(resolve, 100));
            return await groupChatStorage.loadGroupChat(groupChatId);
        }
    }
    function clearGroupBuffer(sessionId) {
        outputBuffer.clearGroupChatBuffer(sessionId);
    }
    async function refreshCopilotUsageAfterExit(groupChatId, participantName) {
        try {
            const chat = await groupChatStorage.loadGroupChat(groupChatId);
            const participant = chat?.participants.find((p) => p.name === participantName);
            if (!participant || participant.agentId !== 'copilot-cli')
                return;
            if (!participant.agentSessionId)
                return;
            const sshRemote = participant.sshRemoteName
                ? (getSshRemoteByName?.(participant.sshRemoteName) ?? null)
                : null;
            const contextWindow = getAgentContextWindow?.(participant.agentId) ?? 0;
            if (!contextWindow)
                return;
            const usage = await (0, copilot_usage_extractor_1.extractCopilotUsageFromDisk)(participant.agentSessionId, contextWindow, sshRemote);
            if (!usage)
                return;
            const updated = await groupChatStorage.updateParticipant(groupChatId, participantName, {
                contextUsage: usage.contextUsage,
                tokenCount: usage.tokenCount,
            });
            groupChatEmitters.emitParticipantsChanged?.(groupChatId, updated.participants);
        }
        catch (err) {
            logger.warn('[GroupChat] Failed to refresh copilot usage from disk', 'ProcessListener', {
                error: String(err),
                groupChatId,
                participantName,
            });
        }
    }
    processManager.on('exit', (sessionId, code, signal, exitContext) => {
        // Remove power block reason for this session
        // This allows system sleep when no AI sessions are active
        powerManager.removeBlockReason(`session:${sessionId}`);
        // Fast path: skip regex for non-group-chat sessions (performance optimization)
        // Most sessions don't start with 'group-chat-', so this avoids expensive regex matching
        const isGroupChatSession = sessionId.startsWith(types_1.GROUP_CHAT_PREFIX);
        const context = exitContext || {};
        const effectiveSignal = context.signal || signal || null;
        // Handle group chat moderator exit - route buffered output and set state back to idle
        // Session ID format: group-chat-{groupChatId}-moderator-{uuid}
        // This handles BOTH initial moderator responses AND synthesis responses.
        // The routeModeratorResponse function will check for @mentions:
        // - If @mentions present: route to agents (continue conversation)
        // - If no @mentions: final response to user (conversation complete for this turn)
        const moderatorMatch = isGroupChatSession ? sessionId.match(REGEX_MODERATOR_SESSION) : null;
        if (moderatorMatch) {
            const groupChatId = moderatorMatch[1];
            const reported = reportedModeratorErrors.delete(sessionId);
            const lifetime = groupChatRouter.finishModeratorBatch(groupChatId, sessionId);
            if (!lifetime) {
                clearGroupBuffer(sessionId);
                return;
            }
            debugLog('GroupChat:Debug', ` ========== MODERATOR PROCESS EXIT ==========`);
            debugLog('GroupChat:Debug', ` Group Chat ID: ${groupChatId}`);
            debugLog('GroupChat:Debug', ` Session ID: ${sessionId}`);
            debugLog('GroupChat:Debug', ` Exit code: ${code}`);
            debugLog('GroupChat:Debug', ` Signal: ${effectiveSignal || '(none)'}`);
            logger.debug(`[GroupChat] Moderator exit: groupChatId=${groupChatId}`, 'ProcessListener', {
                sessionId,
                exitCode: code,
                signal: effectiveSignal,
                stopReason: context.stopReason || null,
            });
            // Clear the moderator timeout since the process has exited
            groupChatRouter.clearModeratorResponseTimeout(groupChatId);
            const bufferedOutput = outputBuffer.getGroupChatBufferedOutput(sessionId);
            const commandPermission = context.commandPermissionDenied;
            const hasVisibleBody = Boolean(visibleText(bufferedOutput, 'antigravity'));
            const permissionWithoutBody = Boolean(commandPermission) && !hasVisibleBody;
            const permissionWithBody = Boolean(commandPermission) && hasVisibleBody;
            const terminal = reported || isTurnTerminal(sessionId);
            const userStop = isUserStop(context.stopReason);
            const abnormal = isAbnormalExit(code, effectiveSignal, context.stopReason);
            let quitInterrupted = false;
            try {
                quitInterrupted = require("../app-lifecycle/quit-handler").wasModeratorInterruptedOnQuit(sessionId);
            }
            catch (error) {
                // The shutdown module is normally loaded at app start; if it is
                // unavailable, exit handling must still settle the room.
                logger.warn('[GroupChat] Could not inspect quit-interrupted moderators', 'ProcessListener', {
                    sessionId,
                    error: String(error),
                });
            }
            if (quitInterrupted) {
                clearGroupBuffer(sessionId);
                markTurnTerminal(sessionId);
                groupChatRouter.settleGroupChatToIdle(groupChatId);
                return;
            }
            void (async () => {
                try {
                    // Command confirmation is the most specific explanation; report it
                    // before the generic abnormal/empty paths, for exit code 0 and 1.
                    if (permissionWithoutBody) {
                        clearGroupBuffer(sessionId);
                        await postNotice(groupChatId, {
                            kind: 'command-permission',
                            turnId: sessionId,
                            terminal: true,
                            content: commandPermissionContent(commandPermission, '主持人'),
                        });
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        return;
                    }
                    // A user stop is not an error notice, but its partial stdout must
                    // not be presented as a finished reply.
                    if (userStop) {
                        clearGroupBuffer(sessionId);
                        markTurnTerminal(sessionId);
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        return;
                    }
                    // Terminal agent-error (auth/rate-limit/timeout/registration failure)
                    // or an abnormal exit: the specific notice is already persisted for a
                    // terminal error, so only fill in the generic case.
                    if (!permissionWithBody && (terminal || abnormal)) {
                        clearGroupBuffer(sessionId);
                        if (!terminal) {
                            await postNotice(groupChatId, {
                                kind: 'moderator-abnormal-exit',
                                turnId: sessionId,
                                terminal: true,
                                content: '❌ 主持人进程异常结束（' + describeExit(code, effectiveSignal) + '），本轮没有派发任务。' +
                                    summarySuffix(context) +
                                    ' 已执行的操作可能已经生效，请先核实结果，再决定是否重试。',
                            });
                        }
                        // A terminal agent-error is written append-only by the
                        // error listener; wait for that write before settling so a
                        // reload (or a fast next turn) cannot miss it.
                        await waitForNoticeFlush(sessionId);
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        return;
                    }
                    // Clean exit with no buffered output at all.
                    if (!bufferedOutput) {
                        await postNotice(groupChatId, {
                            kind: 'moderator-empty-output',
                            turnId: sessionId,
                            terminal: true,
                            content: '⚠️ 主持人本轮结束，但没有产出可见回复（' + describeExit(code, effectiveSignal) + '）。可以再发一条消息重试。',
                        });
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        return;
                    }
                    if (lifetime.aborted)
                        return;
                    const chat = await loadChatWithRetry(groupChatId);
                    if (lifetime.aborted)
                        return;
                    const agentType = chat?.moderatorAgentId;
                    const parsedText = outputParser.extractTextFromStreamJson(bufferedOutput, agentType);
                    if (!parsedText.trim()) {
                        debugLog('GroupChat:Debug', ` WARNING: Parsed text is empty!`);
                        logger.warn('[GroupChat] Moderator output parsed to empty string', 'ProcessListener', { groupChatId, bufferedLength: bufferedOutput.length });
                        await postNotice(groupChatId, {
                            kind: 'moderator-empty-output',
                            turnId: sessionId,
                            terminal: true,
                            content: '⚠️ 主持人本轮结束，但没有产出可见回复（' + describeExit(code, effectiveSignal) + '）。可以再发一条消息重试。',
                        }, chat?.logPath);
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        return;
                    }
                    const readOnly = groupChatRouter.getGroupChatReadOnlyState(groupChatId);
                    const pm = getProcessManager();
                    const ad = getAgentDetector();
                    await groupChatRouter.routeModeratorResponse(groupChatId, parsedText, pm ?? undefined, ad ?? undefined, readOnly);
                }
                catch (err) {
                    if (lifetime.aborted)
                        return;
                    debugLog('GroupChat:Debug', ` ERROR in moderator response processing:`, err);
                    logger.error('[GroupChat] Failed to process moderator response', 'ProcessListener', {
                        error: String(err),
                        groupChatId,
                        bufferedLength: bufferedOutput?.length ?? 0,
                    });
                    if (!isExpectedRoutingFailure(err)) {
                        void (0, sentry_1.captureException)(err, { operation: 'groupChat:processModeratorExit', groupChatId });
                    }
                    await postNotice(groupChatId, {
                        kind: 'moderator-route-failed',
                        turnId: sessionId,
                        terminal: true,
                        content: '⚠️ 主持人本轮已经结束，但回复未能写入群聊。可以再发一条消息重试。' + summarySuffix(context),
                    }).catch(() => { });
                    groupChatRouter.settleGroupChatToIdle(groupChatId);
                }
                finally {
                    clearGroupBuffer(sessionId);
                    debugLog('GroupChat:Debug', ` Cleared output buffer for session`);
                }
            })().catch((err) => {
                logger.error('[GroupChat] Moderator exit handler failed', 'ProcessListener', {
                    groupChatId, sessionId, error: String(err),
                });
                groupChatRouter.settleGroupChatToIdle(groupChatId);
                clearGroupBuffer(sessionId);
            });
            return;
        }
        // Handle group chat participant exit - route buffered output and update participant state
        // Session ID format: group-chat-{groupChatId}-participant-{name}-{uuid|timestamp}
        // Only parse if it's a group chat session (performance optimization)
        const participantExitInfo = isGroupChatSession
            ? outputParser.parseParticipantSessionId(sessionId)
            : null;
        if (participantExitInfo) {
            const { groupChatId, participantName } = participantExitInfo;
            debugLog('GroupChat:Debug', ` ========== PARTICIPANT PROCESS EXIT ==========`);
            debugLog('GroupChat:Debug', ` Group Chat ID: ${groupChatId}`);
            debugLog('GroupChat:Debug', ` Participant: ${participantName}`);
            debugLog('GroupChat:Debug', ` Session ID: ${sessionId}`);
            debugLog('GroupChat:Debug', ` Exit code: ${code}`);
            debugLog('GroupChat:Debug', ` Signal: ${effectiveSignal || '(none)'}`);
            logger.debug(`[GroupChat] Participant exit: ${participantName} (groupChatId=${groupChatId})`, 'ProcessListener', {
                sessionId,
                exitCode: code,
                signal: effectiveSignal,
                stopReason: context.stopReason || null,
                errorType: context.errorType || null,
            });
            // Emit participant state change to show this participant is done working
            const lifetime = groupChatRouter.clearActiveParticipantTaskSession(groupChatId, participantName, sessionId);
            if (!lifetime) {
                clearGroupBuffer(sessionId);
                return;
            }
            groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'idle');
            debugLog('GroupChat:Debug', ` Emitted participant state: idle`);
            // Refresh on-disk usage for copilot-cli participants.
            void refreshCopilotUsageAfterExit(groupChatId, participantName);
            const bufferedOutput = outputBuffer.getGroupChatBufferedOutput(sessionId);
            const isRecoverySession = sessionId.includes('-recovery-');
            // Mark-and-maybe-synthesize, shared by every finishing path below.
            const finishParticipant = (successful) => {
                if (lifetime.aborted)
                    return;
                const isLastParticipant = groupChatRouter.markParticipantResponded(groupChatId, participantName, successful);
                if (!isLastParticipant)
                    return;
                const pm = getProcessManager();
                const ad = getAgentDetector();
                if (pm && ad) {
                    // Starting synthesis after the last participant, even when every
                    // participant failed, is wrong: `markParticipantResponded` already
                    // settles the room to idle when no participant produced a usable
                    // reply. Only a round with at least one successful reply reaches here.
                    debugLog('GroupChat:Debug', ` All participants responded - spawning synthesis round...`);
                    logger.info('[GroupChat] All participants responded, spawning moderator synthesis', 'ProcessListener', { groupChatId });
                    groupChatRouter.spawnModeratorSynthesis(groupChatId, pm, ad).catch((err) => {
                        debugLog('GroupChat:Debug', ` ERROR spawning synthesis:`, err);
                        logger.error('[GroupChat] Failed to spawn moderator synthesis', 'ProcessListener', {
                            error: String(err),
                            groupChatId,
                        });
                        groupChatRouter.settleGroupChatToIdle(groupChatId);
                        void (0, sentry_1.captureException)(err, {
                            operation: 'groupChat:spawnModeratorSynthesis',
                            groupChatId,
                        });
                    });
                }
                else {
                    debugLog('GroupChat:Debug', ` All participants responded but synthesis is unavailable - settling to idle`);
                    groupChatRouter.settleGroupChatToIdle(groupChatId);
                }
            };
            void (async () => {
                let chat;
                try {
                    chat = await loadChatWithRetry(groupChatId);
                    if (lifetime.aborted)
                        return;
                    const agentType = chat?.participants.find((p) => p.name === participantName)?.agentId;
                    const sessionNotFound = sessionRecovery.detectSessionRecoverySignals({
                        output: bufferedOutput,
                        stderrSummary: context.stderrSummary,
                        errorType: context.errorType,
                    }, agentType);
                    // 1) Session lost, first attempt: rebuild once in the CURRENT cwd.
                    //    Never reuse a directory named in the error; never touch provider data.
                    if (sessionNotFound && !isRecoverySession) {
                        clearGroupBuffer(sessionId);
                        const mismatch = isDirectoryMismatch(context);
                        await postNotice(groupChatId, {
                            kind: 'session-expired',
                            turnId: sessionId,
                            terminal: false,
                            content: mismatch
                                ? '♻️ @' + participantName + ' 的旧会话记录在另一个工作目录，已按当前目录重建会话并重试一次。'
                                : '♻️ @' + participantName + ' 的会话已失效，正在重建会话并重试一次。',
                        }, chat?.logPath);
                        const started = await sessionRecovery.initiateSessionRecovery(groupChatId, participantName, sessionId);
                        if (!started) {
                            await postNotice(groupChatId, {
                                kind: 'recovery-failed',
                                turnId: sessionId,
                                terminal: true,
                                content: '❌ @' + participantName + ' 的会话恢复失败：无法清除旧会话记录。本轮已跳过该参与者。',
                            }, chat?.logPath);
                            finishParticipant(false);
                            return;
                        }
                        if (lifetime.aborted)
                            return;
                        try {
                            await groupChatRouter.respawnParticipantWithRecovery(groupChatId, participantName, getProcessManager(), getAgentDetector());
                            return;
                        }
                        catch (respawnErr) {
                            if (lifetime.aborted)
                                return;
                            void (0, sentry_1.captureException)(respawnErr);
                            logger.error('[GroupChat] Failed to respawn participant for recovery', 'ProcessListener', {
                                error: String(respawnErr),
                                participant: participantName,
                            });
                            await postNotice(groupChatId, {
                                kind: 'recovery-failed',
                                turnId: sessionId,
                                terminal: true,
                                content: '❌ @' + participantName + ' 的会话恢复失败：' +
                                    (respawnErr instanceof Error ? respawnErr.message : String(respawnErr)) +
                                    '。本轮已跳过该参与者。',
                            }, chat?.logPath);
                            finishParticipant(false);
                            return;
                        }
                    }
                    // 2) The recovery attempt itself also lost its session: stop
                    //    looping and end the turn once, with a terminal explanation.
                    if (sessionNotFound && isRecoverySession) {
                        clearGroupBuffer(sessionId);
                        await postNotice(groupChatId, {
                            kind: 'recovery-failed',
                            turnId: sessionId,
                            terminal: true,
                            content: '❌ @' + participantName + ' 重建会话后仍然找不到可用会话（' +
                                describeExit(code, effectiveSignal) + '）。本轮已跳过该参与者。' + summarySuffix(context),
                        }, chat?.logPath);
                        finishParticipant(false);
                        return;
                    }
                    const commandPermission = context.commandPermissionDenied;
                    const parsedText = bufferedOutput
                        ? outputParser.extractTextFromStreamJson(bufferedOutput, agentType)
                        : '';
                    const hasVisibleText = Boolean(String(parsedText || '').trim());
                    // 3) Command confirmation: with no body, explain it; with a body,
                    //    the body is the participant's actual reply and is routed below.
                    if (commandPermission && !hasVisibleText) {
                        clearGroupBuffer(sessionId);
                        await postNotice(groupChatId, {
                            kind: 'command-permission',
                            turnId: sessionId,
                            terminal: true,
                            content: commandPermissionContent(commandPermission, '参与者 @' + participantName),
                        }, chat?.logPath);
                        finishParticipant(false);
                        return;
                    }
                    const userStop = isUserStop(context.stopReason);
                    // 4) A terminal agent-error already explained this turn. Do not
                    //    route residual stdout as if the participant had answered.
                    if (!commandPermission && isTurnTerminal(sessionId)) {
                        clearGroupBuffer(sessionId);
                        if (userStop)
                            markTurnTerminal(sessionId);
                        await waitForNoticeFlush(sessionId);
                        finishParticipant(false);
                        return;
                    }
                    // 5) Deliberate stop: no error notice, no partial answer.
                    if (userStop) {
                        clearGroupBuffer(sessionId);
                        markTurnTerminal(sessionId);
                        finishParticipant(false);
                        return;
                    }
                    // 6) Abnormal exit (non-zero code, signal, or watchdog stop
                    //    whose agent-error was not persisted) gets its own notice.
                    if (!commandPermission && isAbnormalExit(code, effectiveSignal, context.stopReason)) {
                        clearGroupBuffer(sessionId);
                        await postNotice(groupChatId, {
                            kind: 'participant-abnormal-exit',
                            turnId: sessionId,
                            terminal: true,
                            content: '❌ @' + participantName + ' 本轮异常结束（' +
                                describeExit(code, effectiveSignal) + '），没有产出回复。' +
                                summarySuffix(context) +
                                ' 已执行的操作可能已经生效，请核对结果。',
                        }, chat?.logPath);
                        finishParticipant(false);
                        return;
                    }
                    // 7) Clean exit but no buffered output.
                    if (!bufferedOutput) {
                        await postNotice(groupChatId, {
                            kind: 'participant-empty-output',
                            turnId: sessionId,
                            terminal: true,
                            content: '⚠️ @' + participantName + ' 本轮结束，但没有产出可见回复（' +
                                describeExit(code, effectiveSignal) + '）。',
                        }, chat?.logPath);
                        finishParticipant(false);
                        return;
                    }
                    // 8) Clean exit with only whitespace after parsing.
                    if (!hasVisibleText) {
                        await postNotice(groupChatId, {
                            kind: 'participant-empty-output',
                            turnId: sessionId,
                            terminal: true,
                            content: '⚠️ @' + participantName + ' 本轮结束，但没有产出可见回复。',
                        }, chat?.logPath);
                        finishParticipant(false);
                        return;
                    }
                    const pm = getProcessManager();
                    await groupChatRouter.routeAgentResponse(groupChatId, participantName, parsedText, pm ?? undefined);
                    finishParticipant(true);
                }
                catch (err) {
                    if (lifetime.aborted)
                        return;
                    if (!isExpectedRoutingFailure(err)) {
                        void (0, sentry_1.captureException)(err, {
                            operation: 'groupChat:participantExit',
                            groupChatId,
                            participantName,
                        });
                    }
                    logger.error('[GroupChat] Failed to finish participant turn', 'ProcessListener', {
                        groupChatId, participantName, error: String(err),
                    });
                    if (!isExpectedRoutingFailure(err)) {
                        await postNotice(groupChatId, {
                            kind: 'participant-route-failed',
                            turnId: sessionId,
                            terminal: true,
                            content: '⚠️ @' + participantName + ' 本轮已经结束，但回复未能写入群聊。' + summarySuffix(context),
                        }, chat?.logPath).catch(() => { });
                    }
                    finishParticipant(false);
                }
                finally {
                    clearGroupBuffer(sessionId);
                    debugLog('GroupChat:Debug', ` Cleared output buffer for participant session`);
                }
            })().catch((err) => {
                logger.error('[GroupChat] Participant exit handler failed', 'ProcessListener', {
                    groupChatId, participantName, sessionId, error: String(err),
                });
                clearGroupBuffer(sessionId);
                finishParticipant(false);
            });
            return;
        }
        // CRITICAL: group-chat domain containment. If we got here with a sessionId
        // that starts with GROUP_CHAT_PREFIX, it means neither the moderator
        // branch nor the participant branch recognized it (they both `return`
        // after handling). Dropping here prevents group-chat exits from leaking
        // into:
        //   - the regular renderer channel via process:exit
        //   - the web broadcast path (which would misroute to session clients)
        //   - Cue's agent.completed subscriptions (which would fire spuriously
        //     on every group-chat turn, since group-chat agents are driven by
        //     the router, not the user's pipeline)
        // We do not rely on early-return ordering of the branches above - this
        // guard is load-bearing and must stay here.
        if (isGroupChatSession) {
            logger.warn('[GroupChat] Dropping unrecognized group-chat session exit (containment guard)', 'ProcessListener', { sessionId, exitCode: code });
            return;
        }
        // Diagnostic: log terminal PTY exits at the source (the ground truth for the
        // "terminal tabs vanish" reports). A non-zero code on a remote terminal that
        // the user didn't `exit` is the signature of a dropped SSH transport; a set
        // `signal` means the shell was killed rather than exited. Pairs with the
        // renderer-side 'Terminal PTY exited' / 'Closing terminal tab' logs.
        if (sessionId.includes('-terminal-')) {
            logger.info('Terminal PTY process exited', 'ProcessListener', {
                sessionId,
                exitCode: code,
                signal: effectiveSignal,
            });
        }
        safeSend('process:exit', sessionId, code, effectiveSignal);
        // Broadcast exit to web clients
        const webServer = getWebServer();
        if (webServer) {
            // Extract base session ID from formats: {id}-ai-{tabId}, {id}-terminal, {id}-batch-{timestamp}, {id}-synopsis-{timestamp}
            const baseSessionId = sessionId.replace(/-ai-.+$|-terminal$|-batch-\d+$|-synopsis-\d+$/, '');
            webServer.broadcastToSessionClients(baseSessionId, {
                type: 'session_exit',
                sessionId: baseSessionId,
                exitCode: code,
                timestamp: Date.now(),
            });
        }
        // Notify Cue engine that this agent session has completed.
        // This triggers agent.completed subscriptions for completion chains.
        if (isCueEnabled?.() && getCueEngine) {
            const cueEngine = getCueEngine();
            if (cueEngine?.hasCompletionSubscribers(sessionId)) {
                cueEngine.notifyAgentCompleted(sessionId, {
                    status: code === 0 ? 'completed' : 'failed',
                    exitCode: code,
                });
            }
        }
    });
}
