"use strict";
/**
 * Agent error listener.
 * Handles agent errors (auth expired, token exhaustion, rate limits, etc.).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupErrorListener = setupErrorListener;
const capability_snapshot_1 = require("../agents/capability-snapshot");
const effortRejection_1 = require("../../shared/effortRejection");
const modelTiers_1 = require("../../shared/modelTiers");
const sentry_1 = require("../utils/sentry");
const { sanitizeAgentErrorPayload } = require("../process-manager/utils/stderrSummary");
const { resolveGroupChatTurnKey, GROUP_CHAT_MODERATOR_NAME } = require("../group-chat/group-chat-turn-metrics");
const { postRoomNotice } = require("../group-chat/group-chat-notices");
/**
 * Sets up the agent-error listener.
 * Handles logging and forwarding of agent errors to renderer.
 *
 * `flushPendingData` is the data listener's release valve (see
 * `DataListenerHandle`). It is required rather than optional: a caller that
 * left it out would compile and then send every error ahead of its own output.
 *
 * Side effect: when the classified error is `auth_expired`, mirrors the
 * status into the capability snapshot store so the Settings → Agents tab
 * flips to a yellow "Auth required" pill without a separate eager probe.
 *
 * Side effect: when the provider refused the effort level the turn asked for,
 * the refusal is noted so `resolveEffortLevel` stops handing that value out for
 * the rest of this process (see `shared/effortRejection.ts`). Every agent error
 * in the main process passes through here - a tab turn, a naming spawn, a
 * groomer, a Cue run - so this is the one place that sees all of them. A
 * refused LADDER value means the shipped table in `modelTiers.ts` has drifted
 * from the provider's catalogue, which is only fixable in a release, so the
 * first sighting of each is reported to Sentry. A value the user picked
 * themselves is not: that is theirs to change, and it would only be noise.
 */
function setupErrorListener(processManager, deps, flushPendingData) {
    const { safeSend, logger } = deps;
    // Handle agent errors (auth expired, token exhaustion, rate limits, etc.)
    processManager.on('agent-error', (sessionId, rawAgentError) => {
        // Defence in depth: ExitHandler/StderrHandler already sanitize, but this
        // is the last boundary before both the logger and the renderer IPC.
        const agentError = sanitizeAgentErrorPayload(rawAgentError);
        logger.info(`Agent error detected: ${agentError.type}`, 'AgentError', {
            sessionId,
            agentId: agentError.agentId,
            errorType: agentError.type,
            message: agentError.message,
            recoverable: agentError.recoverable,
        });
        // Group-chat errors get one canonical `groupChat:message` (same
        // messageId/timestamp as chat.log) from the notice writer. The renderer
        // is told not to append its own temporary copy. `session_not_found` is
        // excluded: the renderer suppresses it and the exit listener owns the
        // one-shot recovery and its notices.
        const groupChatTurn = resolveGroupChatTurnKey(sessionId);
        const diagnosticGroupChat = Boolean(groupChatTurn) && agentError?.type !== 'session_not_found';
        const forwardedAgentError = diagnosticGroupChat
            ? { ...agentError, canonicalNoticeEmitted: true }
            : agentError;
        // The output that led up to this error is still sitting in the data
        // listener's coalescing buffer, and it has to reach the renderer first.
        // The renderer reads any `process:data` that lands after an error as the
        // agent having recovered: it deletes the error card and clears the error
        // state. Sent in the wrong order, a turn that died on an expired login
        // rendered its "Failed to authenticate" text as an ordinary reply, and
        // because nothing was left blocking the agent, the execution queue fed
        // every waiting message into the same dead credential, one per second.
        // The flush sits beside the send on purpose, rather than in an
        // `agent-error` handler of the data listener's own, so the order does not
        // hang on which listener happened to register first.
        flushPendingData(sessionId);
        safeSend('agent:error', sessionId, forwardedAgentError);
        if (diagnosticGroupChat) {
            const role = groupChatTurn.participantName === GROUP_CHAT_MODERATOR_NAME
                ? 'Moderator'
                : groupChatTurn.participantName;
            const content = `⚠️ ${role} error: ${agentError?.message ?? 'Unknown error'}`;
            void postRoomNotice(groupChatTurn.groupChatId, {
                kind: 'agent-error',
                turnId: sessionId,
                terminal: true,
                emit: true,
                content,
            }, {
                emitMessage: deps.groupChatEmitters?.emitMessage?.bind(deps.groupChatEmitters),
                loadGroupChat: deps.groupChatStorage?.loadGroupChat,
            }).catch((error) => {
                logger.warn('[GroupChat] Could not persist agent-error notice', 'AgentError', {
                    sessionId,
                    groupChatId: groupChatTurn.groupChatId,
                    error: String(error),
                });
            });
        }
        const effortRejection = (0, effortRejection_1.parseAgentErrorEffortRejection)(agentError);
        if (effortRejection &&
            agentError.agentId &&
            (0, effortRejection_1.noteEffortRejection)(agentError.agentId, effortRejection)) {
            logger.warn(`Provider rejected effort "${effortRejection.value}"; turns that map to it now use the agent's own effort`, 'AgentError', { sessionId, agentId: agentError.agentId, ...effortRejection });
            if ((0, modelTiers_1.isLadderEffortValue)(agentError.agentId, effortRejection.value)) {
                void (0, sentry_1.captureMessage)('Provider rejected an effort ladder value', 'warning', {
                    agentId: agentError.agentId,
                    value: effortRejection.value,
                    model: effortRejection.model,
                    supported: effortRejection.supported,
                    viaSsh: !!agentError.sshRemoteId,
                });
            }
        }
        // Reactive capability classification: an auth-expired event means the
        // binary is present (otherwise we wouldn't have spawned it) but the
        // user needs to re-authenticate. Snapshot stays auth_required until a
        // subsequent successful detect / spawn clears it. When the spawn was
        // SSH-backed, the AgentError payload carries the remote UUID so the
        // per-remote pill flips, not the local one.
        if (agentError.type === 'auth_expired' && agentError.agentId) {
            capability_snapshot_1.capabilitySnapshots.markAuthRequired(agentError.agentId, agentError.message, agentError.sshRemoteId);
        }
    });
}
