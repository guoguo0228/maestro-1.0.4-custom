"use strict";
/**
 * Session Recovery for Group Chat
 *
 * This module handles detection and recovery from session-not-found errors
 * in group chat participants. When an agent's session has been deleted
 * (out of band), this module:
 *
 * 1. Detects the error from the agent's output
 * 2. Clears the participant's stored agentSessionId
 * 3. Builds rich context including the agent's prior statements
 * 4. Re-spawns the participant with this context to continue the conversation
 *
 * This enables participants to seamlessly recover from session deletion
 * without losing conversational continuity.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getGroupChatDir = void 0;
exports.detectSessionNotFoundError = detectSessionNotFoundError;
exports.detectSessionRecoverySignals = detectSessionRecoverySignals;
exports.markSessionRecoveryStale = markSessionRecoveryStale;
exports.isSessionRecoveryStale = isSessionRecoveryStale;
exports.resetSessionRecoveryForTests = resetSessionRecoveryForTests;
exports.buildRecoveryContext = buildRecoveryContext;
exports.initiateSessionRecovery = initiateSessionRecovery;
exports.needsSessionRecovery = needsSessionRecovery;
const error_patterns_1 = require("../parsers/error-patterns");
const group_chat_log_1 = require("./group-chat-log");
const group_chat_storage_1 = require("./group-chat-storage");
const { sanitizeRoomHistoryForPrompt } = require("./room-text-safety");
Object.defineProperty(exports, "getGroupChatDir", { enumerable: true, get: function () { return group_chat_storage_1.getGroupChatDir; } });
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const LOG_CONTEXT = '[SessionRecovery]';
/**
 * Process session ids whose session-id event must no longer be written back to
 * the participant record. Recovery clears `agentSessionId` and respawns; a
 * late `session-id` callback from the failed attempt must not overwrite the
 * fresh session (or resurrect the dead one).
 */
const staleSessionIds = new Set();
const staleOrder = [];
const MAX_STALE_SESSIONS = 1000;
function markSessionRecoveryStale(sessionId) {
    if (!sessionId || staleSessionIds.has(sessionId))
        return;
    staleSessionIds.add(sessionId);
    staleOrder.push(sessionId);
    while (staleOrder.length > MAX_STALE_SESSIONS) {
        staleSessionIds.delete(staleOrder.shift());
    }
}
function isSessionRecoveryStale(sessionId) {
    return Boolean(sessionId) && staleSessionIds.has(sessionId);
}
function resetSessionRecoveryForTests() {
    staleSessionIds.clear();
    staleOrder.length = 0;
}
/**
 * Check if output contains a session_not_found error
 *
 * @param output - The raw output from the agent process
 * @param agentId - The agent type for pattern matching
 * @returns true if session_not_found error detected
 */
function detectSessionNotFoundError(output, agentId) {
    if (!output)
        return false;
    // Get error patterns for this agent (or use claude-code as default)
    const patterns = (0, error_patterns_1.getErrorPatterns)(agentId || 'claude-code');
    // Check each line for session_not_found pattern
    const lines = output.split('\n');
    for (const line of lines) {
        const match = (0, error_patterns_1.matchErrorPattern)(patterns, line);
        if (match && match.type === 'session_not_found') {
            logger_1.logger.info('Detected session_not_found error', LOG_CONTEXT, {
                agentId,
                errorMessage: match.message,
                line: line.substring(0, 200),
            });
            return true;
        }
    }
    // Also check for raw error message that might not be in JSON format.
    // Anchored to the literal phrases each agent actually emits, not broad
    // `.*` wildcards, which would match any line that merely mentions both
    // words.
    const sessionNotFoundPatterns = [
        /no conversation found with session id/i,
        /\bsession not found\b/i,
        /session "[^"]+" does not exist;\s*omit --session-id/i,
        // DeepSeek Harness records a session under its working directory. When
        // the agent's cwd changes, dsh emits this on stderr (exit 1) with no
        // stdout at all - the exit listener used to drop that as "no output".
        /\bwas recorded in\b[\s\S]{0,500}?,\s*not\b/i,
    ];
    for (const pattern of sessionNotFoundPatterns) {
        if (pattern.test(output)) {
            logger_1.logger.info('Detected session_not_found error (raw pattern)', LOG_CONTEXT, {
                agentId,
                pattern: pattern.source,
            });
            return true;
        }
    }
    return false;
}
/**
 * Decide whether an exit should trigger the one-shot session rebuild.
 *
 * Pure-stderr failures (notably DeepSeek Harness when its recorded session
 * directory differs from the current cwd) never reach `stdout`, so the old
 * buffered-output check missed them entirely. `errorType` is the classified
 * signal from ExitHandler; the two text fields are fallbacks for agents whose
 * parser does not classify the phrase yet.
 */
function detectSessionRecoverySignals(signals, agentId) {
    if (!signals)
        return false;
    if (signals.errorType === 'session_not_found')
        return true;
    return detectSessionNotFoundError(signals.output, agentId) ||
        detectSessionNotFoundError(signals.stderrSummary, agentId);
}
/**
 * Build recovery context for a participant whose session was lost
 *
 * This creates a detailed context prompt that includes:
 * - All messages from the chat history
 * - Special emphasis on messages FROM this participant (their prior statements)
 * - Information about the session recovery situation
 *
 * @param groupChatId - The group chat ID
 * @param participantName - The participant who needs recovery
 * @param lastMessages - Number of messages to include (default 30)
 * @returns Context string to prepend to the retry prompt
 */
async function buildRecoveryContext(groupChatId, participantName, lastMessages = 30) {
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        logger_1.logger.warn('Cannot build recovery context - chat not found', LOG_CONTEXT, { groupChatId });
        return '';
    }
    // Read the chat history
    const chatHistory = await (0, group_chat_log_1.readLog)(chat.logPath);
    const recentMessages = chatHistory.slice(-lastMessages);
    if (recentMessages.length === 0) {
        return '';
    }
    // Diagnostic notices are dropped from the prompt entirely; ordinary system
    // announcements have their routing sigils neutralized. This mirrors every
    // history projection in group-chat-router, so a recovery prompt cannot
    // smuggle the failed turn's provider text into a fresh model context.
    const promptMessages = sanitizeRoomHistoryForPrompt(recentMessages);
    // Separate messages into "your statements" and "others' statements"
    const yourStatements = [];
    const otherStatements = [];
    for (const msg of promptMessages) {
        if (msg.from === participantName) {
            yourStatements.push(msg);
        }
        else {
            otherStatements.push(msg);
        }
    }
    // Build the recovery context
    const parts = [];
    parts.push(`## Session Recovery Context`);
    parts.push(`Your previous session was unavailable, so you're starting with a fresh session.`);
    parts.push(`To maintain continuity, here's the context from our group chat "${chat.name}":`);
    parts.push('');
    // Include the participant's own prior statements prominently
    if (yourStatements.length > 0) {
        parts.push(`### Your Previous Statements (as ${participantName})`);
        parts.push(`You previously said the following in this conversation:`);
        parts.push('');
        for (const msg of yourStatements) {
            const timestamp = new Date(msg.timestamp).toLocaleTimeString();
            parts.push(`[${timestamp}] You said: ${msg.content.substring(0, 1000)}${msg.content.length > 1000 ? '...' : ''}`);
        }
        parts.push('');
    }
    // Include full conversation history for context
    parts.push(`### Recent Conversation History`);
    parts.push(`Here's the recent conversation flow:`);
    parts.push('');
    for (const msg of promptMessages) {
        const timestamp = new Date(msg.timestamp).toLocaleTimeString();
        const isYou = msg.from === participantName;
        const prefix = isYou
            ? `[${timestamp}] **YOU (${participantName}):**`
            : `[${timestamp}] [${msg.from}]:`;
        parts.push(`${prefix} ${msg.content.substring(0, 500)}${msg.content.length > 500 ? '...' : ''}`);
    }
    parts.push('');
    parts.push(`---`);
    parts.push(`Please continue from where you left off. Maintain consistency with your previous statements.`);
    parts.push('');
    return parts.join('\n');
}
/**
 * Handle session recovery for a participant
 *
 * This should be called when a session_not_found error is detected.
 * It clears the stored agentSessionId so the next spawn uses a fresh session.
 *
 * @param groupChatId - The group chat ID
 * @param participantName - The participant who needs recovery
 * @returns true if recovery was initiated successfully
 */
async function initiateSessionRecovery(groupChatId, participantName, staleSessionId) {
    // Mark before the first await: a late session-id callback from the failed
    // attempt checks this synchronously and must already see the stale id.
    markSessionRecoveryStale(staleSessionId);
    try {
        logger_1.logger.info('Initiating session recovery', LOG_CONTEXT, {
            groupChatId,
            participantName,
        });
        // Clear the agentSessionId so next spawn uses fresh session
        await (0, group_chat_storage_1.updateParticipant)(groupChatId, participantName, {
            agentSessionId: undefined,
        });
        logger_1.logger.info('Session recovery initiated - cleared agentSessionId', LOG_CONTEXT, {
            groupChatId,
            participantName,
        });
        return true;
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error('Failed to initiate session recovery', LOG_CONTEXT, {
            groupChatId,
            participantName,
            error: String(error),
        });
        return false;
    }
}
/**
 * Check if a participant needs session recovery based on process output
 *
 * @param output - The buffered output from the participant process
 * @param agentId - The agent type
 * @returns true if session recovery is needed
 */
function needsSessionRecovery(output, agentId) {
    return detectSessionNotFoundError(output, agentId);
}
