"use strict";
/**
 * @file group-chat-agent.ts
 * @description Participant (agent) management for Group Chat feature.
 *
 * Participants are AI agents that work together in a group chat:
 * - Each participant has a unique name within the chat
 * - Participants receive messages from the moderator
 * - Participants can collaborate by referencing the shared chat log
 *
 * Participants are registered up front, but their actual work runs in
 * one-shot task processes spawned by the router for each moderator handoff.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.markParticipantRemoved = markParticipantRemoved;
exports.wasParticipantRecentlyRemoved = wasParticipantRecentlyRemoved;
exports.getParticipantSystemPrompt = getParticipantSystemPrompt;
exports.addParticipant = addParticipant;
exports.setActiveParticipantSession = setActiveParticipantSession;
exports.clearActiveParticipantSession = clearActiveParticipantSession;
exports.sendToParticipant = sendToParticipant;
exports.removeParticipant = removeParticipant;
exports.getParticipantSessionId = getParticipantSessionId;
exports.isParticipantActive = isParticipantActive;
exports.getActiveParticipants = getActiveParticipants;
exports.clearAllParticipantSessions = clearAllParticipantSessions;
exports.clearAllParticipantSessionsGlobal = clearAllParticipantSessionsGlobal;
const uuid_1 = require("uuid");
const group_chat_storage_1 = require("./group-chat-storage");
const group_chat_log_1 = require("./group-chat-log");
const group_chat_moderator_1 = require("./group-chat-moderator");
const prompt_manager_1 = require("../prompt-manager");
const logger_1 = require("../utils/logger");
/**
 * In-memory store for active participant sessions.
 * Maps `${groupChatId}:${participantName}` -> currently running task sessionId
 */
const activeParticipantSessions = new Map();
/**
 * Generate a key for the participant sessions map.
 */
function getParticipantKey(groupChatId, participantName) {
    return `${groupChatId}:${participantName}`;
}
/**
 * Participants the user has explicitly removed this session, keyed like
 * activeParticipantSessions. The moderator's turn-completion handler auto-adds
 * any @mentioned session that isn't currently a participant. Without this
 * guard, a moderator turn that was already in flight when the user removed a
 * participant would re-add them the moment it finished (and its output almost
 * always @mentions that participant), silently reverting the removal on disk.
 * The race window is wider the larger the chat - long moderator turns and a
 * removed participant that is more likely to be mentioned - which is why the
 * removal appeared not to persist in large group chats (issue #1100). The
 * entry is cleared once the participant is added back through any path.
 */
const recentlyRemovedParticipants = new Set();
/**
 * Record that the user explicitly removed a participant so an in-flight or
 * subsequent moderator turn cannot auto-add them before the user re-adds them.
 */
function markParticipantRemoved(groupChatId, participantName) {
    recentlyRemovedParticipants.add(getParticipantKey(groupChatId, participantName));
}
/**
 * Whether the user explicitly removed this participant and has not re-added them.
 */
function wasParticipantRecentlyRemoved(groupChatId, participantName) {
    return recentlyRemovedParticipants.has(getParticipantKey(groupChatId, participantName));
}
/**
 * Generate the system prompt for a participant.
 * Uses template from src/prompts/group-chat-participant.md
 */
function getParticipantSystemPrompt(participantName, groupChatName, logPath) {
    return (0, prompt_manager_1.getPrompt)('group-chat-participant')
        .replace(/\{\{GROUP_CHAT_NAME\}\}/g, groupChatName)
        .replace(/\{\{PARTICIPANT_NAME\}\}/g, participantName)
        .replace(/\{\{LOG_PATH\}\}/g, logPath);
}
/**
 * Adds a participant to a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @param name - The participant's name (must be unique within the chat)
 * @param agentId - The agent type to use (e.g., 'claude-code')
 * @param processManager - Unused, kept for API compatibility with existing call sites
 * @returns The created participant
 */
async function addParticipant(groupChatId, name, agentId, _processManager, _cwd, _agentDetector, _agentConfigValues, _customEnvVars, sessionOverrides, _sshStore, withStatus = false) {
    logger_1.logger.debug(`[GroupChat:Debug] ========== ADD PARTICIPANT ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat ID: ${groupChatId}`);
    logger_1.logger.debug(`[GroupChat:Debug] Participant Name: ${name}`);
    logger_1.logger.debug(`[GroupChat:Debug] Agent ID: ${agentId}`);
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Group chat not found!`);
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] Chat loaded: "${chat.name}"`);
    // Check if moderator is active
    if (!(0, group_chat_moderator_1.isModeratorActive)(groupChatId)) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Moderator not active!`);
        throw new Error(`Moderator must be active before adding participants to group chat: ${groupChatId}`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] Moderator is active: true`);
    // Idempotent: if participant already exists, return it without spawning a new process.
    // The same agent under a new name (renamed since it joined) is the same participant.
    const sourceSessionId = sessionOverrides?.sourceSessionId;
    const existingParticipant = require("./group-chat-membership").findExisting(chat.participants, name, sourceSessionId);
    if (existingParticipant) {
        logger_1.logger.debug(`[GroupChat:Debug] Participant '${name}' already exists, returning existing`);
        return withStatus ? { participant: existingParticipant, alreadyMember: true } : existingParticipant;
    }
    // Generate a stable participant record ID. Actual task runs use separate
    // batch session IDs created by the router per moderator handoff.
    const sessionId = `group-chat-${groupChatId}-participant-${name}-${(0, uuid_1.v4)()}`;
    logger_1.logger.debug(`[GroupChat:Debug] Generated participant record ID: ${sessionId}`);
    // Create participant record
    const participant = {
        name,
        agentId,
        sessionId,
        addedAt: Date.now(),
        sshRemoteName: sessionOverrides?.sshRemoteName,
        ...(sourceSessionId ? { sourceSessionId } : {}),
    };
    // Add participant to the group chat
    const saved = await (0, group_chat_storage_1.addParticipantToChat)(groupChatId, participant);
    const stored = require("./group-chat-membership").findExisting(saved.participants, name, sourceSessionId);
    if (stored.sessionId !== sessionId) return withStatus ? { participant: stored, alreadyMember: true } : stored;
    // The participant is a member again, so drop any removal guard. This keeps
    // the guard from going stale and lets an explicit re-add (or a user @mention)
    // override an earlier removal. The moderator auto-add path checks the guard
    // before it ever reaches here, so this cannot defeat that block.
    recentlyRemovedParticipants.delete(getParticipantKey(groupChatId, name));
    logger_1.logger.debug(`[GroupChat:Debug] Participant added to chat storage`);
    logger_1.logger.debug(`[GroupChat:Debug] =====================================`);
    return withStatus ? { participant, alreadyMember: false } : participant;
}
/**
 * Tracks the currently running task session for a participant.
 */
function setActiveParticipantSession(groupChatId, participantName, sessionId) {
    activeParticipantSessions.set(getParticipantKey(groupChatId, participantName), sessionId);
}
/**
 * Clears the currently running task session for a participant.
 */
function clearActiveParticipantSession(groupChatId, participantName) {
    activeParticipantSessions.delete(getParticipantKey(groupChatId, participantName));
}
/**
 * Sends a message to a specific participant in a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @param participantName - The name of the participant
 * @param message - The message to send
 * @param processManager - The process manager (optional)
 */
async function sendToParticipant(groupChatId, participantName, message, processManager) {
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    // Find the participant
    const participant = await (0, group_chat_storage_1.getParticipant)(groupChatId, participantName);
    if (!participant) {
        throw new Error(`Participant '${participantName}' not found in group chat`);
    }
    // Get the session ID
    const sessionId = activeParticipantSessions.get(getParticipantKey(groupChatId, participantName));
    if (!sessionId && processManager) {
        throw new Error(`No active session for participant '${participantName}'`);
    }
    // Log the message as coming from the moderator to this participant
    await (0, group_chat_log_1.appendToLog)(chat.logPath, `moderator->${participantName}`, message, undefined, undefined, undefined, groupChatId);
    // Send to the participant's session if process manager is provided
    if (processManager && sessionId) {
        processManager.write(sessionId, message + '\n');
    }
}
/**
 * Removes a participant from a group chat and kills their session.
 *
 * @param groupChatId - The ID of the group chat
 * @param participantName - The name of the participant to remove
 * @param processManager - The process manager (optional, for killing the process)
 * @returns The persisted removal result, or null if the chat no longer exists
 */
async function removeParticipant(groupChatId, participantName, processManager) {
    // Removal is idempotent: the UI may fire this for a stale participant that was
    // already removed (e.g. a duplicate click, or removal via another code path).
    // Treat chat-missing and participant-missing as no-ops rather than throwing.
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat)
        return null;
    // Get the session ID from our active sessions map
    const key = getParticipantKey(groupChatId, participantName);
    const sessionId = activeParticipantSessions.get(key);
    // Kill the session if process manager provided and session exists
    if (processManager && sessionId) {
        processManager.kill(sessionId);
    }
    // Remove from active sessions
    activeParticipantSessions.delete(key);
    // Remove from group chat and return the persisted state to callers.
    // The pre-check above and this write run under separate awaits, so the chat
    // can disappear in between (the storage helper reloads and throws if so).
    // Preserve the idempotent "chat-missing is a no-op" contract rather than
    // leaking that race to IPC callers.
    try {
        const result = await (0, group_chat_storage_1.removeParticipantFromChatWithResult)(groupChatId, participantName);
        // Guard against the moderator's turn-completion auto-add re-adding this
        // participant before the user re-adds them (issue #1100).
        markParticipantRemoved(groupChatId, participantName);
        return result;
    }
    catch (error) {
        if (error instanceof Error && error.message === `Group chat not found: ${groupChatId}`) {
            return null;
        }
        throw error;
    }
}
/**
 * Gets the session ID for a participant.
 *
 * @param groupChatId - The ID of the group chat
 * @param participantName - The name of the participant
 * @returns The session ID, or undefined if not active
 */
function getParticipantSessionId(groupChatId, participantName) {
    return activeParticipantSessions.get(getParticipantKey(groupChatId, participantName));
}
/**
 * Checks if a participant is currently active.
 *
 * @param groupChatId - The ID of the group chat
 * @param participantName - The name of the participant
 * @returns True if the participant is active
 */
function isParticipantActive(groupChatId, participantName) {
    return activeParticipantSessions.has(getParticipantKey(groupChatId, participantName));
}
/**
 * Gets all active participants for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @returns Array of participant names that are currently active
 */
function getActiveParticipants(groupChatId) {
    const prefix = `${groupChatId}:`;
    const participants = [];
    for (const key of activeParticipantSessions.keys()) {
        if (key.startsWith(prefix)) {
            participants.push(key.slice(prefix.length));
        }
    }
    return participants;
}
/**
 * Clears all active participant sessions for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @param processManager - The process manager (optional, for killing processes)
 */
async function clearAllParticipantSessions(groupChatId, processManager) {
    const prefix = `${groupChatId}:`;
    for (const [key, sessionId] of activeParticipantSessions.entries()) {
        if (key.startsWith(prefix)) {
            activeParticipantSessions.delete(key);
            if (processManager) {
                processManager.kill(sessionId);
            }
        }
    }
}
/**
 * Clears ALL active participant sessions (all group chats).
 * Useful for cleanup during shutdown or testing.
 */
function clearAllParticipantSessionsGlobal() {
    activeParticipantSessions.clear();
}
