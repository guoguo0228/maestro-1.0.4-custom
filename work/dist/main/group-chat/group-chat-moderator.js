"use strict";
/**
 * @file group-chat-moderator.ts
 * @description Moderator management for Group Chat feature.
 *
 * The moderator is an AI agent that coordinates the group chat:
 * - Spawned in read-only mode to prevent unintended modifications
 * - Receives messages from users and dispatches to participants
 * - Aggregates responses and maintains conversation flow
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getModeratorSignal = getModeratorSignal;
exports.getActiveModeratorBatchLogPath = getActiveModeratorBatchLogPath;
exports.startModeratorBatch = startModeratorBatch;
exports.finishModeratorBatch = finishModeratorBatch;
exports.stopSessionCleanup = stopSessionCleanup;
exports.getModeratorSystemPrompt = getModeratorSystemPrompt;
exports.getModeratorSynthesisPrompt = getModeratorSynthesisPrompt;
exports.spawnModerator = spawnModerator;
exports.sendToModerator = sendToModerator;
exports.killModerator = killModerator;
exports.getModeratorSessionId = getModeratorSessionId;
exports.isModeratorActive = isModeratorActive;
exports.clearAllModeratorSessions = clearAllModeratorSessions;
exports.getModeratorChatLog = getModeratorChatLog;
const os = __importStar(require("os"));
const group_chat_storage_1 = require("./group-chat-storage");
const group_chat_log_1 = require("./group-chat-log");
const prompt_manager_1 = require("../prompt-manager");
const power_manager_1 = require("../power-manager");
const logger_1 = require("../utils/logger");
const activeModeratorSessions = new Map();
let lastBatchTimestamp = 0;
function getModeratorSignal(groupChatId) {
    return activeModeratorSessions.get(groupChatId)?.lifetime.signal;
}
function getActiveModeratorBatchLogPath(groupChatId, batchId) {
    const session = activeModeratorSessions.get(groupChatId);
    if (session?.latestBatch === batchId && session.batches.has(batchId) && !session.lifetime.signal.aborted) {
        return session.logPath;
    }
    return undefined;
}
function startModeratorBatch(groupChatId) {
    const session = activeModeratorSessions.get(groupChatId);
    if (!session)
        throw new Error('Moderator is not active for group chat: ' + groupChatId);
    lastBatchTimestamp = Math.max(Date.now(), lastBatchTimestamp + 1);
    const id = session.prefix + '-' + lastBatchTimestamp;
    session.latestBatch = id;
    session.batches.add(id);
    return id;
}
/** Only the latest live batch may route a reply or disarm the room's watchdog. */
function finishModeratorBatch(groupChatId, id) {
    const session = activeModeratorSessions.get(groupChatId);
    if (!session?.batches.delete(id) || session.latestBatch !== id)
        return undefined;
    return session.lifetime.signal;
}
/**
 * Tracks last activity time for each moderator session.
 * Maps groupChatId -> timestamp
 */
const sessionActivityTimestamps = new Map();
/**
 * Cleanup interval reference for clearing on shutdown.
 */
let cleanupIntervalId = null;
/**
 * Stops the periodic session cleanup.
 * Should be called during application shutdown.
 */
function stopSessionCleanup() {
    if (cleanupIntervalId) {
        clearInterval(cleanupIntervalId);
        cleanupIntervalId = null;
    }
}
/**
 * Updates the activity timestamp for a moderator session.
 * Call this when the session is actively used.
 */
function touchSession(groupChatId) {
    sessionActivityTimestamps.set(groupChatId, Date.now());
}
/**
 * Gets the base system prompt for the moderator.
 * This is combined with participant info and chat history in routeUserMessage.
 * Loaded from src/prompts/group-chat-moderator-system.md
 */
function getModeratorSystemPrompt() {
    return (0, prompt_manager_1.getPrompt)('group-chat-moderator-system');
}
/**
 * Gets the synthesis prompt for the moderator when reviewing agent responses.
 * The moderator decides whether to continue with agents or return to the user.
 * Loaded from src/prompts/group-chat-moderator-synthesis.md
 */
function getModeratorSynthesisPrompt() {
    return (0, prompt_manager_1.getPrompt)('group-chat-moderator-synthesis');
}
/**
 * Spawns a moderator agent for a group chat.
 *
 * Note: This function is now only used for initial setup and storing the session mapping.
 * The actual moderator process is spawned per-message in batch mode (see routeUserMessage).
 *
 * @param chat - The group chat to spawn a moderator for
 * @param processManager - The process manager (not used for spawning, kept for API compatibility)
 * @param cwd - Working directory for the moderator (defaults to home directory)
 * @returns The session ID prefix that will be used for moderator messages
 */
async function spawnModerator(chat, _processManager, _cwd = os.homedir()) {
    logger_1.logger.debug(`[GroupChat:Debug] ========== SPAWNING MODERATOR ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Chat ID: ${chat.id}`);
    logger_1.logger.debug(`[GroupChat:Debug] Chat Name: ${chat.name}`);
    logger_1.logger.debug(`[GroupChat:Debug] Moderator Agent ID: ${chat.moderatorAgentId}`);
    if (group_chat_storage_1.isDirectRoom(chat)) {
        if (!activeModeratorSessions.has(chat.id)) {
            activeModeratorSessions.set(chat.id, {direct:true, logPath:chat.logPath, lifetime:new AbortController(), batches:new Set()});
        }
        return '';
    }
    // Generate a session ID prefix for this group chat's moderator
    // Each message will use this prefix with a timestamp suffix
    const sessionIdPrefix = `group-chat-${chat.id}-moderator`;
    logger_1.logger.debug(`[GroupChat:Debug] Generated session ID prefix: ${sessionIdPrefix}`);
    // Store the session mapping (using prefix as identifier)
    if (!activeModeratorSessions.has(chat.id)) {
        activeModeratorSessions.set(chat.id, {
            prefix: sessionIdPrefix,
            logPath: chat.logPath,
            lifetime: new AbortController(),
            batches: new Set(),
        });
    }
    // Track session activity for cleanup
    touchSession(chat.id);
    // Update the group chat with the moderator session ID prefix
    await (0, group_chat_storage_1.updateGroupChat)(chat.id, { moderatorSessionId: sessionIdPrefix });
    logger_1.logger.debug(`[GroupChat:Debug] Moderator initialized and stored in active sessions`);
    logger_1.logger.debug(`[GroupChat:Debug] Active moderator sessions count: ${activeModeratorSessions.size}`);
    logger_1.logger.debug(`[GroupChat:Debug] ==========================================`);
    return sessionIdPrefix;
}
/**
 * Sends a message to the moderator and logs it.
 *
 * @param groupChatId - The ID of the group chat
 * @param message - The message to send
 * @param processManager - The process manager (optional, for sending to agent)
 */
async function sendToModerator(groupChatId, message, processManager) {
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    // Log the message
    await (0, group_chat_log_1.appendToLog)(chat.logPath, 'user', message, undefined, undefined, undefined, groupChatId);
    // Update session activity
    touchSession(groupChatId);
    // If process manager is provided, also send to the moderator session
    if (processManager) {
        const sessionId = getModeratorSessionId(groupChatId);
        if (sessionId) {
            processManager.write(sessionId, message + '\n');
        }
    }
}
/**
 * Kills the moderator session for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @param processManager - The process manager (optional, for killing the process)
 */
async function killModerator(groupChatId, processManager) {
    const session = activeModeratorSessions.get(groupChatId);
    activeModeratorSessions.delete(groupChatId);
    session?.lifetime.abort();
    for (const id of session?.batches ?? [])
        processManager?.kill(id);
    sessionActivityTimestamps.delete(groupChatId);
    // Remove power block reason when moderator is killed
    power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
    // Clear the session ID in storage
    try {
        await (0, group_chat_storage_1.updateGroupChat)(groupChatId, { moderatorSessionId: '' });
    }
    catch {
        // Chat may already be deleted
    }
}
/**
 * Gets the moderator session ID for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @returns The session ID, or undefined if no moderator is active
 */
function getModeratorSessionId(groupChatId) {
    return activeModeratorSessions.get(groupChatId)?.prefix;
}
/**
 * Checks if a moderator is currently active for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @returns True if a moderator is active
 */
exports.isDirectRoomActive = id => activeModeratorSessions.get(id)?.direct === true;
function isModeratorActive(groupChatId) {
    return activeModeratorSessions.has(groupChatId);
}
/**
 * Clears all active moderator sessions.
 * Useful for cleanup during shutdown or testing.
 */
function clearAllModeratorSessions() {
    for (const session of activeModeratorSessions.values())
        session.lifetime.abort();
    activeModeratorSessions.clear();
    sessionActivityTimestamps.clear();
}
/**
 * Gets the chat log for the group chat.
 * This is useful for providing context to the moderator.
 *
 * @param groupChatId - The ID of the group chat
 * @returns Array of messages from the chat log
 */
async function getModeratorChatLog(groupChatId) {
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    return (0, group_chat_log_1.readLog)(chat.logPath);
}
