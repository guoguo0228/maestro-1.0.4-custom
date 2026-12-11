"use strict";
/**
 * @file group-chat-storage.ts
 * @description Storage utilities for Group Chat feature.
 *
 * Group chats are stored in the Maestro config directory under 'group-chats/'.
 * Each group chat has its own directory containing:
 * - metadata.json: GroupChat metadata
 * - chat.log: Pipe-delimited message log
 * - images/: Directory for image attachments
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateGroupWorkspace = validateGroupWorkspace;
exports.getGroupChatDir = getGroupChatDir;
exports.createGroupChat = createGroupChat;
exports.loadGroupChat = loadGroupChat;
exports.listGroupChats = listGroupChats;
exports.deleteGroupChat = deleteGroupChat;
exports.updateGroupChat = updateGroupChat;
exports.addParticipantToChat = addParticipantToChat;
exports.removeParticipantFromChat = removeParticipantFromChat;
exports.removeParticipantFromChatWithResult = removeParticipantFromChatWithResult;
exports.getParticipant = getParticipant;
exports.updateParticipant = updateParticipant;
exports.addGroupChatHistoryEntry = addGroupChatHistoryEntry;
exports.getGroupChatHistory = getGroupChatHistory;
exports.deleteGroupChatHistoryEntry = deleteGroupChatHistoryEntry;
exports.clearGroupChatHistory = clearGroupChatHistory;
exports.getGroupChatHistoryFilePath = getGroupChatHistoryFilePath;
exports.extractFirstSentence = extractFirstSentence;
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const electron_1 = require("electron");
const electron_store_1 = __importDefault(require("electron-store"));
const uuid_1 = require("uuid");
const capabilities_1 = require("../agents/capabilities");
const logger_1 = require("../utils/logger");
const atomic_json_store_1 = require("../utils/atomic-json-store");
const { normalizeCodexServiceTier } = require("../security/guardian/codex-service-tier");
// ---------------------------------------------------------------------------
// Write serialization & atomic file I/O
// ---------------------------------------------------------------------------
/**
 * Per-chat write queue. Serializes all metadata writes for a given group chat
 * ID so concurrent callers (usage-listener, session-id-listener, router) don't
 * race on the same metadata.json file. Backed by the shared keyed-write-queue
 * utility; `atomicWriteJson` provides the partial-read-safe file write.
 */
const groupChatWriteQueue = (0, atomic_json_store_1.createKeyedWriteQueue)();
const enqueueWrite = (chatId, fn) => groupChatWriteQueue.enqueue(chatId, fn);
exports.isDirectRoom = chat => chat?.moderatorAgentId === "none" || chat?.discussionMode === true;
const bootstrapStore = new electron_store_1.default({
    name: 'maestro-bootstrap',
    defaults: {},
});
/** Validate a local project folder before saving or launching a group task. */
async function validateGroupWorkspace(value) {
    if (value === undefined || value === '')
        return undefined;
    if (typeof value !== 'string' || !path.isAbsolute(value.trim())) {
        throw new Error('群聊工作区必须是本机文件夹的绝对路径。');
    }
    const directory = path.resolve(value.trim());
    const stat = await fs.stat(directory).catch(() => undefined);
    if (!stat?.isDirectory())
        throw new Error('群聊工作区不存在或无法访问：' + directory);
    return directory;
}
/**
 * Get the Maestro config directory path.
 * Uses custom sync path if configured, otherwise falls back to Electron's userData.
 * This respects both the custom storage location setting and demo mode.
 */
function getConfigDir() {
    const customPath = bootstrapStore.get('customSyncPath');
    return customPath || electron_1.app.getPath('userData');
}
/**
 * Get the group chats directory path
 */
function getGroupChatsDir() {
    return path.join(getConfigDir(), 'group-chats');
}
/**
 * Get the directory path for a specific group chat
 */
function getGroupChatDir(id) {
    return path.join(getGroupChatsDir(), id);
}
/**
 * Get the metadata file path for a group chat
 */
function getMetadataPath(id) {
    return path.join(getGroupChatDir(id), 'metadata.json');
}
/**
 * Get the log file path for a group chat
 */
function getLogPath(id) {
    return path.join(getGroupChatDir(id), 'chat.log');
}
/**
 * Get the images directory path for a group chat
 */
function getImagesDir(id) {
    return path.join(getGroupChatDir(id), 'images');
}
/**
 * Normalizes a chat display name. The on-disk directory is keyed by UUID, not
 * the name (see getGroupChatDir), so filesystem-invalid characters like `/` are
 * allowed here - the same as regular agent names. We only strip control
 * characters, trim, cap the length, and fall back when empty.
 *
 * @param name - Raw chat name
 * @returns Normalized chat name
 */
function sanitizeChatName(name) {
    return (name
        .replace(/[\x00-\x1f]/g, '') // Strip control chars only; keep printable special chars
        .trim()
        .slice(0, 255) || 'Untitled Chat'); // Limit length, fallback if empty
}
// Older clients replace moderatorConfig without sending a speed field. Preserve
// the stored tier for that moderator while still allowing an explicit clear.
function moderatorConfigWithServiceTier(agentId, config, previousTier) {
    if (!config) return config;
    const { customServiceTier, ...rest } = config;
    if (agentId !== 'codex' || customServiceTier === '' || customServiceTier === null) return rest;
    const tier = normalizeCodexServiceTier(customServiceTier) ?? normalizeCodexServiceTier(previousTier);
    return tier ? { ...rest, customServiceTier: tier } : rest;
}
/**
 * Resolve the per-room moderator write policy. The explicit argument wins,
 * then the legacy moderatorConfig location, then the safe default (false).
 */
function resolveAllowModeratorDirectEdits(explicit, moderatorConfig) {
    if (typeof explicit === 'boolean')
        return explicit;
    if (moderatorConfig && typeof moderatorConfig.allowModeratorDirectEdits === 'boolean') {
        return moderatorConfig.allowModeratorDirectEdits;
    }
    return false;
}
/**
 * Creates a new group chat with the specified name and moderator agent.
 *
 * @param name - Display name for the group chat
 * @param moderatorAgentId - ID of the agent to use as moderator (e.g., 'claude-code')
 * @param moderatorConfig - Optional custom configuration for the moderator agent
 * @returns The created GroupChat object
 * @throws Error if moderatorAgentId is not a valid agent ID
 */
async function createGroupChat(name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, allowModeratorDirectEdits) {
    // Validate agent ID supports group chat moderation
    if (moderatorAgentId !== 'none' && !(0, capabilities_1.hasCapability)(moderatorAgentId, 'supportsGroupChatModeration')) {
        throw new Error(`Invalid moderator agent ID: ${moderatorAgentId}. Agent does not support group chat moderation.`);
    }
    // Sanitize the chat name
    const sanitizedName = sanitizeChatName(name);
    const workspace = await validateGroupWorkspace(workspacePath);
    const directEdits = resolveAllowModeratorDirectEdits(allowModeratorDirectEdits, moderatorConfig);
    const id = (0, uuid_1.v4)();
    const now = Date.now();
    const chatDir = getGroupChatDir(id);
    const logPath = getLogPath(id);
    const imagesDir = getImagesDir(id);
    // Create directory structure
    await fs.mkdir(chatDir, { recursive: true });
    await fs.mkdir(imagesDir, { recursive: true });
    // Create empty log file
    await fs.writeFile(logPath, '', 'utf-8');
    // Create metadata
    const groupChat = {
        id,
        name: sanitizedName,
        ...(moderatorAgentId === "none" ? {directModeSince: now} : {}),
        createdAt: now,
        updatedAt: now,
        moderatorAgentId,
        moderatorSessionId: '', // Will be set when moderator is spawned
        moderatorConfig: moderatorConfigWithServiceTier(moderatorAgentId, moderatorConfig),
        workspacePath: workspace,
        participants: [],
        logPath,
        imagesDir,
        // Persisted explicitly (rather than left undefined) so the chat's own record
        // states the choice the user made at creation time.
        requireIdleParticipants: requireIdleParticipants !== false,
        // Default false: the moderator is read-only unless the room explicitly
        // opts into direct edits. This is intentionally top-level metadata so
        // every route (desktop, CLI, group-chat router) reads one source.
        allowModeratorDirectEdits: directEdits,
    };
    // Write metadata (atomic: write tmp then rename)
    const metadataPath = getMetadataPath(id);
    await (0, atomic_json_store_1.atomicWriteJson)(metadataPath, groupChat);
    return groupChat;
}
/**
 * Loads an existing group chat by ID.
 *
 * @param id - The group chat ID
 * @returns The GroupChat object, or null if not found
 */
async function loadGroupChat(id) {
    const chat = await loadGroupChatMetadata(id);
    if (!chat) return null;
    const lastMessageAt = await require('./group-chat-log').readLastMessageTimestamp(chat.logPath);
    return { ...chat, lastMessageAt };
}
async function loadGroupChatMetadata(id) {
    try {
        const metadataPath = getMetadataPath(id);
        const content = await fs.readFile(metadataPath, 'utf-8');
        if (!content.trim()) {
            // Empty file treated as non-existent
            return null;
        }
        const parsed = JSON.parse(content);
        // Valid JSON that is not an object (`null`, an array) is as unusable as a
        // corrupt file. Reading its paths would throw past the catch below and fail
        // listGroupChats for every healthy room.
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return null;
        }
        const { lastMessageAt, ...chat } = parsed;
        // Both paths are a function of the id. Metadata that lacks them used to
        // hand `undefined` to every reader, so the chat could never open again
        // (MAESTRO-170/171). Fill them in; the next metadata write keeps them.
        return {
            ...chat,
            logPath: typeof chat.logPath === 'string' && chat.logPath ? chat.logPath : getLogPath(id),
            imagesDir: typeof chat.imagesDir === 'string' && chat.imagesDir ? chat.imagesDir : getImagesDir(id),
            // Old metadata predates this field; default to the safe read-only
            // moderator behavior rather than leaving callers with undefined.
            allowModeratorDirectEdits: chat.allowModeratorDirectEdits === true,
        };
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return null;
        }
        // Handle JSON parse errors as corrupted/invalid metadata
        if (error instanceof SyntaxError) {
            return null;
        }
        throw error;
    }
}
/**
 * Lists all group chats.
 *
 * @returns Array of all GroupChat objects
 */
async function listGroupChats() {
    const groupChatsDir = getGroupChatsDir();
    try {
        const entries = await fs.readdir(groupChatsDir, { withFileTypes: true });
        const chats = [];
        for (const entry of entries) {
            if (entry.isDirectory()) {
                const chat = await loadGroupChat(entry.name);
                if (chat) {
                    chats.push(chat);
                }
            }
        }
        return chats;
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
}
/**
 * Deletes a group chat and all its data.
 * Serialized through the write queue to prevent delete-during-write races.
 * Retries on EPERM/EBUSY errors (common on Windows with OneDrive/antivirus file locks).
 *
 * @param id - The group chat ID to delete
 */
function deleteGroupChat(id) {
    return enqueueWrite(id, async () => {
        const chatDir = getGroupChatDir(id);
        const maxRetries = 5;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                await fs.rm(chatDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
                return;
            }
            catch (err) {
                const code = err.code;
                if ((code === 'EPERM' || code === 'EBUSY' || code === 'ENOTEMPTY') &&
                    attempt < maxRetries) {
                    // Exponential backoff - file locks from OneDrive/antivirus may need time to release
                    await new Promise((resolve) => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
                    continue;
                }
                throw err;
            }
        }
    });
}
/**
 * Updates a group chat's metadata.
 *
 * @param id - The group chat ID
 * @param updates - Partial update object
 * @returns The updated GroupChat object
 * @throws Error if the group chat doesn't exist
 */
function updateGroupChat(id, updates) {
    return enqueueWrite(id, async () => {
        const chat = await loadGroupChatMetadata(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const directEdits = typeof updates.allowModeratorDirectEdits === 'boolean'
            ? updates.allowModeratorDirectEdits
            : (updates.moderatorConfig && typeof updates.moderatorConfig.allowModeratorDirectEdits === 'boolean'
                ? updates.moderatorConfig.allowModeratorDirectEdits
                : undefined);
        const updated = {
            ...chat,
            ...updates,
            ...(directEdits !== undefined ? { allowModeratorDirectEdits: directEdits } : {}),
            // Keep renames consistent with creation: normalize the display name.
            ...(updates.name !== undefined ? { name: sanitizeChatName(updates.name) } : {}),
            updatedAt: Date.now(),
        };
        const moderatorChanged = updated.moderatorAgentId !== chat.moderatorAgentId;
        if (moderatorChanged) updated.moderatorAgentSessionId = undefined;
        if (exports.isDirectRoom(chat) !== exports.isDirectRoom(updated)) updated.directModeSince = Date.now();
        if (moderatorChanged || 'moderatorConfig' in updates) {
            const config = updated.moderatorConfig;
            // A change of provider may reuse the old config when no new one was supplied.
            const candidate = moderatorChanged && !('moderatorConfig' in updates) && config
                ? { ...config, customServiceTier: undefined }
                : config;
            updated.moderatorConfig = moderatorConfigWithServiceTier(updated.moderatorAgentId, candidate,
                moderatorChanged ? undefined : chat.moderatorConfig?.customServiceTier);
        }
        if (updates.workspacePath !== undefined) {
            const next = await validateGroupWorkspace(updates.workspacePath);
            updated.workspacePath = next;
            const moved = next && chat.workspacePath
                ? path.relative(next, chat.workspacePath) !== ''
                : next !== chat.workspacePath;
            if (moved) {
                // Native sessions can be bound to their original cwd. Group transcripts stay in place.
                updated.moderatorAgentSessionId = undefined;
                updated.participants = updated.participants.map(member => ({
                    ...member, agentSessionId: undefined, contextUsage: undefined,
                }));
            }
        }
        const metadataPath = getMetadataPath(id);
        await (0, atomic_json_store_1.atomicWriteJson)(metadataPath, updated);
        return updated;
    });
}
/**
 * Add a participant to a group chat.
 *
 * @param id - The group chat ID
 * @param participant - The participant to add
 * @returns The updated GroupChat object
 */
function addParticipantToChat(id, participant) {
    return enqueueWrite(id, async () => {
        const chat = await loadGroupChatMetadata(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        // Idempotent: if participant already exists, return current state
        if (require("./group-chat-membership").findExisting(chat.participants, participant.name, participant.sourceSessionId)) {
            return chat;
        }
        const updated = {
            ...chat,
            participants: [...chat.participants, participant],
            updatedAt: Date.now(),
        };
        const metadataPath = getMetadataPath(id);
        await (0, atomic_json_store_1.atomicWriteJson)(metadataPath, updated);
        return updated;
    });
}
/**
 * Remove a participant from a group chat by name.
 *
 * @param id - The group chat ID
 * @param participantName - The name of the participant to remove
 * @returns The updated GroupChat object
 */
function removeParticipantFromChat(id, participantName) {
    return removeParticipantFromChatWithResult(id, participantName).then((result) => result.chat);
}
/**
 * Remove a participant from a group chat by name and report whether storage changed.
 *
 * @param id - The group chat ID
 * @param participantName - The name of the participant to remove
 * @returns The updated group chat and whether a participant was removed
 */
function removeParticipantFromChatWithResult(id, participantName) {
    return enqueueWrite(id, async () => {
        const chat = await loadGroupChatMetadata(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const participants = chat.participants.filter((p) => p.name !== participantName);
        const removed = participants.length !== chat.participants.length;
        if (!removed) {
            return { chat, removed };
        }
        const updated = {
            ...chat,
            participants,
            updatedAt: Date.now(),
        };
        const metadataPath = getMetadataPath(id);
        await (0, atomic_json_store_1.atomicWriteJson)(metadataPath, updated);
        return { chat: updated, removed };
    });
}
/**
 * Get a participant by name from a group chat.
 *
 * @param id - The group chat ID
 * @param participantName - The name of the participant
 * @returns The participant, or undefined if not found
 */
async function getParticipant(id, participantName) {
    const chat = await loadGroupChat(id);
    if (!chat) {
        return undefined;
    }
    return chat.participants.find((p) => p.name === participantName);
}
/**
 * Update a participant's stats in a group chat.
 *
 * @param id - The group chat ID
 * @param participantName - The name of the participant to update
 * @param updates - Partial update object for stats
 * @returns The updated GroupChat object
 */
function updateParticipant(id, participantName, updates, expectedSessionId) {
    return enqueueWrite(id, async () => {
        const chat = await loadGroupChatMetadata(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const participantIndex = chat.participants.findIndex((p) => p.name === participantName);
        if (participantIndex === -1 || (expectedSessionId !== undefined && chat.participants[participantIndex].sessionId !== expectedSessionId)) {
            throw new Error(`Participant '${participantName}' not found in group chat`);
        }
        // Update the participant with new stats
        const updatedParticipants = [...chat.participants];
        updatedParticipants[participantIndex] = {
            ...updatedParticipants[participantIndex],
            ...updates,
        };
        if (Object.hasOwn(updates, 'customServiceTier')) {
            const participant = updatedParticipants[participantIndex];
            const tier = updates.customServiceTier;
            const selected = participant.agentId === 'codex' && tier !== null && tier !== ''
                ? normalizeCodexServiceTier(tier) ?? normalizeCodexServiceTier(chat.participants[participantIndex].customServiceTier)
                : undefined;
            if (selected) participant.customServiceTier = selected;
            else delete participant.customServiceTier;
        }
        const updated = {
            ...chat,
            participants: updatedParticipants,
            updatedAt: Date.now(),
        };
        const metadataPath = getMetadataPath(id);
        await (0, atomic_json_store_1.atomicWriteJson)(metadataPath, updated);
        return updated;
    });
}
// ============================================================================
// Group Chat History Storage (JSONL format)
// ============================================================================
/**
 * Get the history file path for a group chat
 */
function getHistoryPath(id) {
    return path.join(getGroupChatDir(id), 'history.jsonl');
}
/**
 * Adds a history entry to a group chat's history log.
 *
 * @param groupChatId - The ID of the group chat
 * @param entry - The history entry to add (without id, which will be generated)
 * @returns The created history entry with generated id
 */
async function addGroupChatHistoryEntry(groupChatId, entry) {
    const historyPath = getHistoryPath(groupChatId);
    // Ensure the group chat directory exists
    const chatDir = getGroupChatDir(groupChatId);
    await fs.mkdir(chatDir, { recursive: true });
    // Create the full entry with generated ID
    const fullEntry = {
        ...entry,
        id: (0, uuid_1.v4)(),
    };
    // Append to JSONL file (one JSON object per line)
    const line = JSON.stringify(fullEntry) + '\n';
    await fs.appendFile(historyPath, line, 'utf-8');
    return fullEntry;
}
/**
 * Reads all history entries for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @returns Array of history entries, sorted by timestamp (newest first)
 */
async function getGroupChatHistory(groupChatId) {
    const historyPath = getHistoryPath(groupChatId);
    try {
        const content = await fs.readFile(historyPath, 'utf-8');
        if (!content.trim()) {
            return [];
        }
        const entries = [];
        const lines = content.trim().split('\n');
        for (const line of lines) {
            if (line.trim()) {
                try {
                    entries.push(JSON.parse(line));
                }
                catch {
                    // Skip malformed lines
                    logger_1.logger.warn(`[GroupChatHistory] Skipping malformed line: ${line.substring(0, 50)}...`);
                }
            }
        }
        // Sort by timestamp, newest first
        return entries.sort((a, b) => b.timestamp - a.timestamp);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
}
/**
 * Deletes a specific history entry from a group chat.
 *
 * @param groupChatId - The ID of the group chat
 * @param entryId - The ID of the entry to delete
 * @returns True if the entry was deleted, false if not found
 */
async function deleteGroupChatHistoryEntry(groupChatId, entryId) {
    const historyPath = getHistoryPath(groupChatId);
    try {
        const content = await fs.readFile(historyPath, 'utf-8');
        const lines = content.trim().split('\n');
        let found = false;
        const filteredLines = lines.filter((line) => {
            if (!line.trim())
                return false;
            try {
                const entry = JSON.parse(line);
                if (entry.id === entryId) {
                    found = true;
                    return false;
                }
                return true;
            }
            catch {
                return true; // Keep malformed lines
            }
        });
        if (found) {
            await fs.writeFile(historyPath, filteredLines.join('\n') + (filteredLines.length > 0 ? '\n' : ''), 'utf-8');
        }
        return found;
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return false;
        }
        throw error;
    }
}
/**
 * Clears all history entries for a group chat.
 *
 * @param groupChatId - The ID of the group chat
 */
async function clearGroupChatHistory(groupChatId) {
    const historyPath = getHistoryPath(groupChatId);
    try {
        await fs.writeFile(historyPath, '', 'utf-8');
    }
    catch (error) {
        if (error.code !== 'ENOENT') {
            throw error;
        }
        // File doesn't exist, nothing to clear
    }
}
/**
 * Gets the file path to the history file for a group chat.
 * Useful for AI context integration.
 *
 * @param groupChatId - The ID of the group chat
 * @returns The file path, or null if the group chat doesn't exist
 */
async function getGroupChatHistoryFilePath(groupChatId) {
    const chat = await loadGroupChat(groupChatId);
    if (!chat) {
        return null;
    }
    return getHistoryPath(groupChatId);
}
/**
 * Extract the first sentence from a message for use as summary.
 * Handles various sentence-ending patterns.
 *
 * @param message - The full message text
 * @returns The first sentence, or truncated text if no sentence found
 */
function extractFirstSentence(message) {
    // Trim and normalize whitespace
    const trimmed = message.trim().replace(/\s+/g, ' ');
    // Look for sentence-ending punctuation followed by space or end of string
    // Handle common patterns: periods, exclamation, question marks
    // Avoid matching periods in abbreviations like "e.g." or "Dr."
    const sentenceMatch = trimmed.match(/^(.+?(?<![A-Z])[.!?])(?:\s|$)/);
    if (sentenceMatch) {
        return sentenceMatch[1].trim();
    }
    // If no sentence ending found, take first 150 chars
    if (trimmed.length > 150) {
        return trimmed.substring(0, 147) + '...';
    }
    return trimmed;
}

function saveContextCheckpoint(id, expected, checkpoint) {
    return enqueueWrite(id, async () => {
        const chat = await loadGroupChatMetadata(id);
        if (!chat || chat.contextCheckpoint?.digest !== expected?.digest)
            throw new Error("群聊或压缩位置已改变，请重试。");
        await (0, atomic_json_store_1.atomicWriteJson)(getMetadataPath(id), {
            ...chat, contextCheckpoint: checkpoint, updatedAt: Date.now(),
        });
    });
}
exports.saveContextCheckpoint = saveContextCheckpoint;
