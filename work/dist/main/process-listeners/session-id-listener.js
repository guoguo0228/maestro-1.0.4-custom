"use strict";
/**
 * Session ID listener.
 * Handles agent session ID events for group chat participant/moderator tracking.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupSessionIdListener = setupSessionIdListener;
const types_1 = require("./types");
const { getParticipantSessionId } = require("../group-chat/group-chat-agent");
const { getActiveModeratorBatchLogPath } = require("../group-chat/group-chat-moderator");
const { isSessionRecoveryStale } = require("../group-chat/session-recovery");
/**
 * Sets up the session-id listener.
 * Handles:
 * - Group chat participant session ID storage
 * - Group chat moderator session ID storage
 * - Regular session ID forwarding to renderer
 */
function setupSessionIdListener(processManager, deps) {
    const { safeSend, outputParser, groupChatEmitters, groupChatStorage, logger, patterns } = deps;
    const { REGEX_MODERATOR_SESSION_TIMESTAMP } = patterns;
    processManager.on('session-id', (sessionId, agentSessionId) => {
        // Fast path: skip regex for non-group-chat sessions (performance optimization)
        const isGroupChatSession = sessionId.startsWith(types_1.GROUP_CHAT_PREFIX);
        // Handle group chat participant session ID - store the agent's session ID
        // Session ID format: group-chat-{groupChatId}-participant-{name}-{uuid|timestamp}
        const participantSessionInfo = isGroupChatSession
            ? outputParser.parseParticipantSessionId(sessionId)
            : null;
        if (participantSessionInfo) {
            const { groupChatId, participantName } = participantSessionInfo;
            // A late session-id from an attempt that already failed and was
            // replaced by recovery must not overwrite the fresh session id.
            // Both checks are synchronous with the update call: recovery marks
            // the old id stale before its first await, and a newer attempt sets
            // the active session before its event can be processed.
            const activeSessionId = getParticipantSessionId(groupChatId, participantName);
            const stale = isSessionRecoveryStale(sessionId) ||
                (activeSessionId !== undefined && activeSessionId !== sessionId);
            if (!stale) {
                // Update the participant with the agent's session ID
                groupChatStorage
                    .updateParticipant(groupChatId, participantName, { agentSessionId })
                    .then((updatedChat) => {
                    // The write may have been queued behind a recovery reset;
                    // re-check before telling the UI to render this attempt.
                    if (isSessionRecoveryStale(sessionId))
                        return;
                    const current = getParticipantSessionId(groupChatId, participantName);
                    if (current !== undefined && current !== sessionId)
                        return;
                    // Emit participants changed so UI updates with the new session ID
                    // Note: updateParticipant returns the updated chat, avoiding extra DB read
                    groupChatEmitters.emitParticipantsChanged?.(groupChatId, updatedChat.participants);
                })
                    .catch((err) => {
                    logger.error('[GroupChat] Failed to update participant agentSessionId', 'ProcessListener', { error: String(err), participant: participantName });
                });
            }
            // Don't return - still send to renderer for logging purposes
        }
        // Handle group chat moderator session ID - store the real agent session ID
        // Session ID format: group-chat-{groupChatId}-moderator-{timestamp}
        const moderatorMatch = isGroupChatSession
            ? sessionId.match(REGEX_MODERATOR_SESSION_TIMESTAMP)
            : null;
        if (moderatorMatch) {
            const groupChatId = moderatorMatch[1];
            // Only the live latest batch may write its agent session id. A late
            // event from a finished/superseded batch would overwrite the id the
            // next turn is already using.
            if (getActiveModeratorBatchLogPath(groupChatId, sessionId)) {
                // Update the group chat with the moderator's real agent session ID
                // Store in moderatorAgentSessionId (not moderatorSessionId which is the routing prefix)
                groupChatStorage
                    .updateGroupChat(groupChatId, { moderatorAgentSessionId: agentSessionId })
                    .then(() => {
                    if (!getActiveModeratorBatchLogPath(groupChatId, sessionId))
                        return;
                    // Emit session ID change event so UI updates with the new session ID
                    groupChatEmitters.emitModeratorSessionIdChanged?.(groupChatId, agentSessionId);
                })
                    .catch((err) => {
                    logger.error('[GroupChat] Failed to update moderator agent session ID', 'ProcessListener', { error: String(err), groupChatId });
                });
            }
            // Don't return - still send to renderer for logging purposes
        }
        safeSend('process:session-id', sessionId, agentSessionId);
    });
}
