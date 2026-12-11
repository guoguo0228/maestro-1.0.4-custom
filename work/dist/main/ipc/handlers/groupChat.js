"use strict";
/**
 * @file groupChat.ts
 * @description IPC handlers for Group Chat feature.
 *
 * Provides handlers for:
 * - Group chat CRUD operations (create, list, load, delete, rename)
 * - Chat log operations (append, get messages, save images)
 * - Moderator management (start, send, stop)
 * - Participant management (add, send, remove)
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
exports.groupChatEmitters = exports.sendToModerator = void 0;
exports.resolveParticipantSshRemoteConfig = resolveParticipantSshRemoteConfig;
exports.resolveParticipantClaudeTokenSource = resolveParticipantClaudeTokenSource;
exports.resolveParticipantWorkspaceTrust = resolveParticipantWorkspaceTrust;
exports.isExpectedGroomingFailure = isExpectedGroomingFailure;
exports.registerGroupChatHandlers = registerGroupChatHandlers;
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const keyedWriteQueue_1 = require("../../../shared/keyedWriteQueue");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
// Group chat storage imports
const group_chat_storage_1 = require("../../group-chat/group-chat-storage");
// Group chat history type
const group_chat_types_1 = require("../../../shared/group-chat-types");
// Group chat log imports
const group_chat_log_1 = require("../../group-chat/group-chat-log");
const group_chat_queue_1 = require("../../group-chat/group-chat-queue");
// Group chat moderator imports
const group_chat_moderator_1 = require("../../group-chat/group-chat-moderator");
Object.defineProperty(exports, "sendToModerator", { enumerable: true, get: function () { return group_chat_moderator_1.sendToModerator; } });
const group_chat_notices_1 = require("../../group-chat/group-chat-notices");
const { randomUUID } = require("node:crypto");
// Group chat agent imports
const group_chat_agent_1 = require("../../group-chat/group-chat-agent");
// Group chat router imports
const group_chat_router_1 = require("../../group-chat/group-chat-router");
const claudeSpawnCore_1 = require("../../agents/claudeSpawnCore");
const context_groomer_1 = require("../../utils/context-groomer");
const ssh_remote_resolver_1 = require("../../utils/ssh-remote-resolver");
const stores_1 = require("../../stores");
const uuid_1 = require("uuid");
const sentry_1 = require("../../utils/sentry");
const modelTiers_1 = require("../../../shared/modelTiers");
const { normalizeCodexServiceTier } = require("../../security/guardian/codex-service-tier");
const claudeTokenMode_1 = require("../../../shared/claudeTokenMode");
const LOG_CONTEXT = '[GroupChat]';

const areGroupChatProviderProcessesDisabled = () => process.env.MAESTRO_DISABLE_GROUP_CHAT_PROVIDERS === '1';
const assertGroupChatProviderProcessesEnabled = () => {
    if (areGroupChatProviderProcessesDisabled()) {
        throw Object.assign(new Error('Group Chat provider processes are disabled for this load demo'), {code: 'GROUP_CHAT_UNAVAILABLE'});
    }
};
/**
 * Module-level object to store emitter functions after initialization.
 * These can be used by other modules to emit messages and state changes.
 */
exports.groupChatEmitters = {};
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Resolve the SSH remote config for a participant by looking up the agent it was
 * added from. Participant records store only the remote's display name, while
 * spawning needs the full `{ enabled, remoteId }` config, so we read it off the
 * agent whose name matches the participant.
 *
 * A participant linked by `sourceSessionId` resolves by that GUID, as the
 * router does. A participant from a chat saved before the link existed falls
 * back to a name match.
 *
 * Persisted sessions store this as `sessionSshRemoteConfig`; the flat
 * `sshRemoteConfig` field only exists on the mapped view the router consumes
 * (see `setGetSessionsCallback` in `src/main/index.ts`).
 *
 * Returns undefined for local participants (and for participants whose source
 * agent has since been renamed or deleted, which keeps the summary local rather
 * than failing the reset).
 */
function resolveParticipantSshRemoteConfig(participant) {
    return findParticipantSourceSession(participant)?.sessionSshRemoteConfig;
}
/**
 * The Claude token source of the agent a participant was added from, resolved
 * by the same name match as {@link resolveParticipantSshRemoteConfig}, so a
 * participant whose agent is set to TUI summarizes through maestro-p like its
 * turns do. Undefined when the source agent is gone (the summary runs as API).
 */
function resolveParticipantClaudeTokenSource(participant) {
    const match = findParticipantSourceSession(participant);
    // StoredSession keeps these fields behind its index signature.
    return match ? (0, claudeTokenMode_1.getClaudeTokenSourceFields)(match) : undefined;
}
/**
 * Whether a participant's context summary may accept claude's folder-trust
 * prompt: only when it runs in the source agent's own directory (#1872), the
 * same rule the router applies to the participant's turns. The summary can be
 * the first TUI spawn there, and the prompt defaults to "No, exit".
 */
function resolveParticipantWorkspaceTrust(participant, cwd) {
    return (0, claudeSpawnCore_1.isAgentOwnWorkingDirectory)(cwd, findParticipantSourceSession(participant));
}
function findParticipantSourceSession(participant) {
    const sessions = (0, stores_1.getSessionsStore)().get('sessions', []);
    // By GUID when the participant is linked, so a renamed agent is still found
    // and a deleted one never resolves to a newer agent that took its name.
    if (typeof participant !== 'string' && participant.sourceSessionId) {
        return sessions.find((session) => session.id === participant.sourceSessionId);
    }
    const participantName = typeof participant === 'string' ? participant : participant.name;
    return sessions.find((session) => (0, group_chat_types_1.mentionMatches)(session.name, participantName) || session.name === participantName);
}
/**
 * Agent error categories that describe the user's account or connection, not
 * a fault in Maestro. `agent_crashed`, `permission_denied` and `unknown` are
 * deliberately absent: those are the shapes a real grooming bug would take.
 */
const EXPECTED_GROOMING_AGENT_ERRORS = new Set([
    'auth_expired',
    'rate_limited',
    'token_exhaustion',
    'network_error',
    'session_not_found',
]);
/**
 * Grooming failures that are expected, user-environment conditions rather than
 * Maestro bugs. `resetContext` below always recovers from them by starting the
 * participant on a fresh session, so reporting them to Sentry is pure noise.
 *
 * - "Session not found ..." - the participant's provider session was deleted
 *   mid-summary (MAESTRO-JB).
 * - "Agent <id> is not available" - the participant's agent binary isn't
 *   installed or detected on this machine (MAESTRO-KA).
 * - "Failed to spawn grooming process for <id>" - the binary cleared the
 *   availability probe but wouldn't launch: gone from PATH by the time we
 *   spawn, not executable, or an SSH remote that went away. Nothing we can fix
 *   from here (MAESTRO-JS).
 * - Revoked / unrefreshable provider credentials - the user has to sign back
 *   in; grooming just happened to be the call that surfaced it (MAESTRO-K7).
 * - Any agent-reported error the provider's parser already classified as the
 *   user's account or connection (`EXPECTED_GROOMING_AGENT_ERRORS`): a login
 *   that expired, a plan out of quota, a rate limit, a network drop. The
 *   message wording differs per provider ("Authentication failed. Sign in
 *   again", "Unauthorized access. Please check your API key.", "Individual
 *   quota reached"), which is why this reads the parser's category rather than
 *   another regex (MAESTRO-K7).
 * - Provider wordings of a missing session that do not say "Session not
 *   found" verbatim: Oh My Pi's `Session "<id>" not found` and Codex's
 *   "Previous Codex session could not be found" (MAESTRO-JB).
 *
 * Anything else still reports, so a genuine fault in the grooming path keeps
 * surfacing - including a crashed agent (`agent_crashed`, "Agent exited with
 * code N") and a summary that timed out with no output.
 */
function isExpectedGroomingFailure(error) {
    if (error instanceof context_groomer_1.GroomingAgentError &&
        error.agentErrorType !== undefined &&
        EXPECTED_GROOMING_AGENT_ERRORS.has(error.agentErrorType)) {
        return true;
    }
    const message = error instanceof Error ? error.message : String(error);
    return (/Session not found/i.test(message) ||
        /\bsession\b(?: "[^"]*")? (?:not found|could not be found)/i.test(message) ||
        /Agent .* is not available/i.test(message) ||
        /Failed to spawn grooming process for /i.test(message) ||
        /(access token could not be refreshed|refresh token was revoked)/i.test(message));
}
/**
 * Register all Group Chat IPC handlers.
 *
 * These handlers provide:
 * - Storage: create, list, load, delete, rename
 * - Chat log: appendMessage, getMessages, saveImage
 * - Moderator: startModerator, sendToModerator, stopModerator
 * - Participants: addParticipant, sendToParticipant, removeParticipant
 */
function registerGroupChatHandlers(deps) {
    // Order changes to workspace settings against launches that have not spawned their child yet.
    const roomSetup = (0, keyedWriteQueue_1.createKeyedWriteQueue)();
    const { getMainWindow, getProcessManager, getAgentDetector, getCustomEnvVars, getAgentConfig } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    (0, group_chat_log_1.onMessageAppended)((id, timestamp) => safeSend('groupChat:messageTime', id, timestamp));
    const membership = require("../../group-chat/group-chat-membership");
    const roster = {
        load: group_chat_storage_1.loadGroupChat,
        async prepare(chat) {
            assertGroupChatProviderProcessesEnabled();
            const manager = getProcessManager();
            if (!manager) throw new Error('进程管理器尚未就绪，请重试。');
            if (!group_chat_moderator_1.isModeratorActive(chat.id)) {
                await group_chat_moderator_1.spawnModerator(chat, manager);
            }
            return { manager, detector: getAgentDetector() ?? undefined };
        },
        addById: (id, sourceId, ctx) => group_chat_router_1.addParticipantByAgentId(id, sourceId, ctx.manager, ctx.detector),
        emit: (id, members) => exports.groupChatEmitters.emitParticipantsChanged?.(id, members),
    };
    electron_1.ipcMain.handle('groupChat:addParticipantsByAgentIds', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('addParticipantsByAgentIds'), async (id, sources) => {
        membership.validateChatId(id);
        const ids = membership.sourceIds(sources, true);
        return roomSetup.enqueue(id, async () => {
            const chat = await roster.load(id);
            if (!chat) throw new Error('群聊已不存在。');
            const { report } = await membership.addSelected(chat, ids, roster);
            return report;
        });
    }));
    // ========== Storage Handlers ==========
    // Create a new group chat (also initializes the moderator so it's ready immediately)
    electron_1.ipcMain.handle('groupChat:create', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('create'), async (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, initialParticipantIds) => {
        logger_1.logger.info(`Creating group chat: ${name}`, LOG_CONTEXT, {
            moderatorAgentId,
            hasConfig: !!moderatorConfig,
            requireIdleParticipants: requireIdleParticipants !== false,
        });
        const ids = initialParticipantIds === undefined ? [] : membership.sourceIds(initialParticipantIds);
        const allowModeratorDirectEdits = moderatorConfig?.allowModeratorDirectEdits === true;
        const chat = await (0, group_chat_storage_1.createGroupChat)(name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, allowModeratorDirectEdits);
        if (ids.length) {
            const { chat: updated, report } = await roomSetup.enqueue(chat.id, () => membership.addSelected(chat, ids, roster));
            return { ...updated, initialParticipantResult: report };
        }
        // Initialize the moderator immediately so it's "hot and ready"
        // This spawns the session ID prefix so the UI doesn't show "pending"
        const processManager = getProcessManager();
        if (processManager && !areGroupChatProviderProcessesDisabled()) {
            logger_1.logger.info(`Initializing moderator for group chat: ${chat.id}`, LOG_CONTEXT);
            await (0, group_chat_moderator_1.spawnModerator)(chat, processManager);
            // Reload the chat to get the updated moderatorSessionId
            const updatedChat = await (0, group_chat_storage_1.loadGroupChat)(chat.id);
            if (updatedChat) {
                logger_1.logger.info(`Created and initialized group chat: ${chat.id}`, LOG_CONTEXT);
                return updatedChat;
            }
        }
        logger_1.logger.info(`Created group chat: ${chat.id}`, LOG_CONTEXT);
        return chat;
    }));
    // List all group chats
    electron_1.ipcMain.handle('groupChat:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list'), async () => {
        logger_1.logger.debug('Listing group chats', LOG_CONTEXT);
        const chats = await (0, group_chat_storage_1.listGroupChats)();
        logger_1.logger.debug(`Found ${chats.length} group chats`, LOG_CONTEXT);
        return chats;
    }));
    // Load a specific group chat
    electron_1.ipcMain.handle('groupChat:load', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('load'), async (id) => {
        logger_1.logger.debug(`Loading group chat: ${id}`, LOG_CONTEXT);
        return (0, group_chat_storage_1.loadGroupChat)(id);
    }));
    // Delete a group chat
    electron_1.ipcMain.handle('groupChat:delete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('delete'), async (id) => {
        logger_1.logger.info(`Deleting group chat: ${id}`, LOG_CONTEXT);
        // Kill moderator and all participants first
        const processManager = getProcessManager();
        await (0, group_chat_moderator_1.killModerator)(id, processManager ?? undefined);
        await (0, group_chat_agent_1.clearAllParticipantSessions)(id, processManager ?? undefined);
        (0, group_chat_router_1.clearPendingParticipants)(id);
        // Delete the group chat data
        await (0, group_chat_storage_1.deleteGroupChat)(id);
        logger_1.logger.info(`Deleted group chat: ${id}`, LOG_CONTEXT);
        return true;
    }));
    // Archive or unarchive a group chat
    electron_1.ipcMain.handle('groupChat:archive', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('archive'), async (id, archived) => {
        logger_1.logger.info(`${archived ? 'Archiving' : 'Unarchiving'} group chat: ${id}`, LOG_CONTEXT);
        // When archiving, stop the moderator and all participants
        if (archived) {
            const processManager = getProcessManager();
            await (0, group_chat_moderator_1.killModerator)(id, processManager ?? undefined);
            await (0, group_chat_agent_1.clearAllParticipantSessions)(id, processManager ?? undefined);
        }
        const updated = await (0, group_chat_storage_1.updateGroupChat)(id, { archived });
        logger_1.logger.info(`${archived ? 'Archived' : 'Unarchived'} group chat: ${id}`, LOG_CONTEXT);
        return updated;
    }));
    // Rename a group chat
    electron_1.ipcMain.handle('groupChat:rename', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('rename'), async (id, name) => {
        logger_1.logger.info(`Renaming group chat ${id} to: ${name}`, LOG_CONTEXT);
        const updated = await (0, group_chat_storage_1.updateGroupChat)(id, { name });
        return updated;
    }));
    // Update a group chat (name, moderator agent, moderator config)
    electron_1.ipcMain.handle('groupChat:update', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('update'), async (id, updates) => roomSetup.enqueue(id, async () => {
        logger_1.logger.info(`Updating group chat ${id}`, LOG_CONTEXT, updates);
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        if (updates.workspacePath !== undefined && updates.workspacePath !== (chat.workspacePath ?? '') &&
            (lastModeratorState.get(id) ?? 'idle') !== 'idle') {
            throw new Error('请等本轮群聊结束，或停止所有活动后再更换工作区。');
        }
        // Check if moderator agent changed - if so, we need to restart it
        const moderatorChanged = updates.moderatorAgentId && updates.moderatorAgentId !== chat.moderatorAgentId;
        const resetDiscussion = moderatorChanged && (chat.moderatorAgentId === 'none' || updates.moderatorAgentId === 'none');
        const nextMode = updates.discussionMode === undefined ? (resetDiscussion ? false : chat.discussionMode) : updates.discussionMode === true;
        const directChanged = group_chat_storage_1.isDirectRoom(chat) !== group_chat_storage_1.isDirectRoom({...chat, ...updates, discussionMode:nextMode});
        if ((directChanged || moderatorChanged) && (group_chat_storage_1.isDirectRoom(chat) || directChanged)) {
            const queue = await group_chat_queue_1.getQueue(id);
            if ((lastModeratorState.get(id) ?? 'idle') !== 'idle' || queue.items.length)
                throw new Error('请等当前回复和排队消息处理完毕，或清空队列后再切换模式。');
        }
        // Release the previous room lifetime on mode changes.
        if ((moderatorChanged || directChanged) && !areGroupChatProviderProcessesDisabled()) {
            const processManager = getProcessManager();
            await (0, group_chat_moderator_1.killModerator)(id, processManager ?? undefined);
        }
        // Update the group chat
        const directEdits = updates.allowModeratorDirectEdits !== undefined
            ? updates.allowModeratorDirectEdits === true
            : (updates.moderatorConfig && typeof updates.moderatorConfig.allowModeratorDirectEdits === 'boolean'
                ? updates.moderatorConfig.allowModeratorDirectEdits
                : undefined);
        const updated = await (0, group_chat_storage_1.updateGroupChat)(id, {
            ...(updates.name !== undefined ? { name: updates.name } : {}),
            ...(updates.moderatorAgentId !== undefined ? { moderatorAgentId: updates.moderatorAgentId } : {}),
            ...(updates.discussionMode !== undefined || resetDiscussion ? {discussionMode:nextMode} : {}),
            ...('moderatorConfig' in updates ? { moderatorConfig: updates.moderatorConfig } : {}),
            ...(updates.workspacePath !== undefined ? { workspacePath: updates.workspacePath } : {}),
            ...(directEdits !== undefined ? { allowModeratorDirectEdits: directEdits } : {}),
            // Only written when the caller actually stated it: `updateGroupChat`
            // spreads its updates, so an explicit `undefined` would erase the
            // stored choice and silently fall back to the default.
            ...(updates.requireIdleParticipants !== undefined
                ? { requireIdleParticipants: updates.requireIdleParticipants }
                : {}),
        });
        // Initialize the appropriate room lifetime.
        if ((moderatorChanged || directChanged) && !areGroupChatProviderProcessesDisabled()) {
            const processManager = getProcessManager();
            if (processManager) {
                logger_1.logger.info(`Restarting moderator for group chat: ${id} with new agent: ${updates.moderatorAgentId}`, LOG_CONTEXT);
                await (0, group_chat_moderator_1.spawnModerator)(updated, processManager);
                // Reload to get updated moderatorSessionId
                const reloaded = await (0, group_chat_storage_1.loadGroupChat)(id);
                if (reloaded) {
                    return reloaded;
                }
            }
        }
        return updated;
    })));
    // ========== Chat Log Handlers ==========
    // Append a message to the chat log
    electron_1.ipcMain.handle('groupChat:appendMessage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('appendMessage'), async (id, from, content) => {
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        await (0, group_chat_log_1.appendToLog)(chat.logPath, from, content, undefined, undefined, undefined, id);
        logger_1.logger.debug(`Appended message to ${id} from ${from}`, LOG_CONTEXT);
    }));
    // Get all messages from the chat log
    electron_1.ipcMain.handle('groupChat:getMessages', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getMessages'), async (id) => {
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const messages = await (0, group_chat_log_1.readLog)(chat.logPath);
        // Convert stored image filenames to base64 data URLs for display
        for (const msg of messages) {
            if (msg.images && msg.images.length > 0) {
                const dataUrls = [];
                for (const filename of msg.images) {
                    try {
                        const filePath = path.join(chat.imagesDir, filename);
                        const buffer = await fs.readFile(filePath);
                        const ext = path.extname(filename).slice(1).toLowerCase();
                        const mimeType = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
                        dataUrls.push(`data:${mimeType};base64,${buffer.toString('base64')}`);
                    }
                    catch {
                        // Skip images that can't be read (deleted, etc.)
                        logger_1.logger.warn(`Failed to read image ${filename} for group chat ${id}`, LOG_CONTEXT);
                    }
                }
                msg.images = dataUrls.length > 0 ? dataUrls : undefined;
            }
        }
        logger_1.logger.debug(`Read ${messages.length} messages from ${id}`, LOG_CONTEXT);
        return messages;
    }));
    // Save an image to the group chat's images directory
    electron_1.ipcMain.handle('groupChat:saveImage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('saveImage'), async (id, imageData, filename) => {
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const buffer = Buffer.from(imageData, 'base64');
        const savedFilename = await (0, group_chat_log_1.saveImage)(chat.imagesDir, buffer, filename);
        logger_1.logger.debug(`Saved image to ${id}: ${savedFilename}`, LOG_CONTEXT);
        return savedFilename;
    }));
    // ========== Moderator Handlers ==========
    // Start the moderator for a group chat
    electron_1.ipcMain.handle('groupChat:startModerator', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('startModerator'), async (id) => {
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        if (areGroupChatProviderProcessesDisabled()) {
            logger_1.logger.info(`Moderator process disabled for group chat load demo: ${id}`, LOG_CONTEXT);
            return chat.moderatorSessionId || `group-chat-${id}-moderator-disabled`;
        }
        const processManager = getProcessManager();
        if (!processManager) {
            throw new Error('Process manager not initialized');
        }
        logger_1.logger.info(`Starting moderator for group chat: ${id}`, LOG_CONTEXT);
        const sessionId = await (0, group_chat_moderator_1.spawnModerator)(chat, processManager);
        logger_1.logger.info(`Moderator started with session: ${sessionId}`, LOG_CONTEXT);
        return sessionId;
    }));
    /**
     * Deliver one user message to a group chat's moderator.
     *
     * Extracted verbatim from the `groupChat:sendToModerator` handler body so the
     * main-process execution queue can send an item itself. The queue is drained
     * by main rather than by whichever client happens to be watching, so the send
     * has to be reachable from somewhere other than an IPC callback - and it
     * cannot be the low-level `sendToModerator` primitive re-exported at the top
     * of this file, which skips the Encore gate and the auto-restart below.
     *
     * Kept inside `registerGroupChatHandlers` because it closes over
     * `getProcessManager` and `getAgentDetector`, which are per-registration
     * dependencies rather than module state.
     *
     * It deliberately does NOT catch: the IPC handler is wrapped in
     * `withIpcErrorLogging`, and the queue drainer does its own catching so it can
     * keep the item and warn the user rather than dropping it silently.
     */
    const newMessageMode = (readOnly, mode) => {
        if (mode === undefined && readOnly === undefined) {
            return require('../../security/runtime').getSecurityRuntime().getPolicy().defaultPermissionMode === 'full' ? 'full' : 'standard';
        }
        return group_chat_queue_1.resolveGroupChatMode(readOnly, mode);
    };
    const sendUserMessageToModerator = async (id, message, images, readOnly, permissionMode, messageId) => roomSetup.enqueue(id, async () => {
        assertGroupChatProviderProcessesEnabled();
        permissionMode = newMessageMode(readOnly, permissionMode);
        readOnly = permissionMode === 'readonly';
        // Every accepted send gets a stable id, even the legacy direct-invoke
        // path that predates the execution queue. It is the user-turn dedupe key
        // and the turnId for a moderator-start failure notice.
        const stableMessageId = messageId || ('direct:' + Date.now() + ':' + randomUUID());
        logger_1.logger.info(`[GroupChat:Debug] ========== USER MESSAGE RECEIVED ==========`);
        logger_1.logger.info(`[GroupChat:Debug] Group Chat ID: ${id}`);
        logger_1.logger.info(`[GroupChat:Debug] Message: "${message.substring(0, 200)}${message.length > 200 ? '...' : ''}"`);
        logger_1.logger.info(`[GroupChat:Debug] Read-only: ${readOnly ?? false}`);
        logger_1.logger.info(`[GroupChat:Debug] Images: ${images?.length ?? 0}`);
        const processManager = getProcessManager();
        const agentDetector = getAgentDetector();
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat || !processManager || !agentDetector)
            throw Object.assign(new Error(!chat ? 'Group chat not found: ' + id : '群聊进程服务尚未就绪。'), {code:'GROUP_CHAT_UNAVAILABLE'});
        logger_1.logger.info(`[GroupChat:Debug] Process manager available: ${!!processManager}`);
        logger_1.logger.info(`[GroupChat:Debug] Agent detector available: ${!!agentDetector}`);
        if (group_chat_storage_1.isDirectRoom(chat) && (lastModeratorState.get(id) ?? 'idle') !== 'idle')
            throw new Error('成员正在回复，请将新消息加入队列。');
        try {
            // Auto-restart moderator if it exited (e.g., after completing a turn)
            if (!(0, group_chat_moderator_1.isModeratorActive)(id) && processManager) {
                logger_1.logger.info(`[GroupChat:Debug] Moderator not active, auto-restarting...`);
                await (0, group_chat_moderator_1.spawnModerator)(chat, processManager);
                logger_1.logger.info(`[GroupChat:Debug] Moderator auto-restarted`);
            }
            // Route through the user message router which handles logging and forwarding
            await (0, group_chat_router_1.routeUserMessage)(id, message, processManager ?? undefined, agentDetector ?? undefined,
                readOnly, images, undefined, undefined, permissionMode, stableMessageId);
        }
        catch (error) {
            // A user stop is not a start failure; do not leave a misleading
            // "moderator did not start" line in the transcript.
            if (error?.name === 'AbortError' || error?.code === 'ABORT_ERR')
                throw error;
            // The router persists the specific spawn failure; this catch covers
            // failures before it reaches the router (missing chat/process/agent).
            // The shared messageId makes the two sites idempotent: whichever
            // runs first wins and the other is dropped as a duplicate.
            await (0, group_chat_notices_1.postRoomNotice)(id, {
                kind: 'moderator-spawn-failed',
                turnId: stableMessageId,
                terminal: true,
                content: (group_chat_storage_1.isDirectRoom(chat) ? '本轮成员派发失败：' : '❌ 主持人本轮没有启动：') +
                    (error instanceof Error ? error.message : String(error)) +
                    '。未派发任何参与者任务。请稍后重试。',
            }, {
                emitMessage: (chatId, notice) => exports.groupChatEmitters.emitMessage?.(chatId, notice),
            }).catch(() => { });
            throw error;
        }
        logger_1.logger.info(`[GroupChat:Debug] User message routed to moderator`);
        logger_1.logger.info(`[GroupChat:Debug] ===========================================`);
        logger_1.logger.debug(`Sent message to moderator in ${id}`, LOG_CONTEXT, {
            messageLength: message.length,
            imageCount: images?.length ?? 0,
            readOnly: readOnly ?? false,
        });
    });
electron_1.ipcMain.handle('groupChat:decideInvitation', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('decideInvitation'), async (id, key, accept, requestedMode) => {
        membership.validateChatId(id);
        if (typeof key !== 'string' || !/^invite:[\da-f-]{36}$/i.test(key) || typeof accept !== 'boolean') throw new Error('无效的接力邀请。');
        return roomSetup.enqueue(id, async () => {
            const chat = await group_chat_storage_1.loadGroupChat(id);
            if (!chat || chat.archived || !group_chat_storage_1.isDirectRoom(chat)) throw new Error('本群当前未开启成员讨论。');
            const log = await group_chat_log_1.readLog(chat.logPath);
            const original = log.find(row=>row.messageId === key && row.invitation);
            if (!original || original.invitation.since !== chat.directModeSince) throw new Error('邀请已过期。');
            const decisionId = 'decision:'+key;
            if (log.some(row=>row.messageId===decisionId)) return;
            if (!accept) {
                const content = '已跳过 '+original.from+' 的接力邀请。';
                const timestamp = await group_chat_log_1.appendToLog(chat.logPath,'system',content,false,undefined,{messageId:decisionId},id);
                exports.groupChatEmitters.emitMessage?.(id,{timestamp,from:'system',content,messageId:decisionId});
                return;
            }
            assertGroupChatProviderProcessesEnabled();
            if ((lastModeratorState.get(id) ?? 'idle') !== 'idle' || (await group_chat_queue_1.getQueue(id)).items.length)
                throw new Error('请等当前回复和排队消息处理完毕后再继续。');
            const targets = original.invitation.targets.map(t=>chat.participants.find(p=>p.sessionId===t.sessionId));
            if (!targets.length || targets.some(t=>!t)) throw new Error('被邀请的成员已发生变化，请重新点名。');
            const manager = getProcessManager(), detector = getAgentDetector();
            if (!manager || !detector) throw new Error('群聊进程服务尚未就绪。');
            // A click authorizes this one reply. It cannot raise the originating
            // turn's permission or override a more restrictive current selector.
            const levels = ['readonly','standard','full'];
            const mode = levels[Math.max(0,Math.min(levels.indexOf(original.permissionMode),levels.indexOf(requestedMode)))];
            if (!group_chat_moderator_1.isModeratorActive(id)) await group_chat_moderator_1.spawnModerator(chat,manager);
            const names = targets.map(t=>t.name);
            const message = '同意 '+original.from+' 的邀请，请 '+names.map(n=>'@'+n).join('、')+' 继续讨论。';
            await group_chat_router_1.routeUserMessage(id,message,manager,detector,mode==='readonly',undefined,undefined,undefined,mode,decisionId,{
                names,request:message+'\n\n'+original.from+' 的原回复\n'+original.content,
            });
        });
    }));
    // Send a message to the moderator
    electron_1.ipcMain.handle('groupChat:sendToModerator', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('sendToModerator'), async (id, message, images, readOnly, launchRequest, permissionMode) => {
        return sendUserMessageToModerator(id, message, images, readOnly, permissionMode);
    }));
    // =====================================================================
    // Execution queue
    //
    // The queue lives in MAIN (`group-chat-queue.ts`) rather than in each
    // client's store. Every change is answered with the whole state AND
    // broadcast on `groupChat:queueState`, so a phone and the desktop are
    // looking at the same list rather than two private ones.
    // =====================================================================
    /**
     * Hand a freshly composed message to the queue.
     *
     * MAIN decides whether it is sent now or queued, not the client. A client
     * decides from its own copy, and a copy that is even slightly stale sends
     * directly while items are already waiting - so the newest message reaches
     * the moderator ahead of older ones.
     */
    const submitQueueItem = (method, id, item) => {
        const { launchRequest, sending, failed, failureReason, deliveryUncertain, ...queued } = item;
        return method(id, { ...queued, permissionMode: newMessageMode(queued.readOnlyMode, queued.permissionMode) });
    };
    electron_1.ipcMain.handle('groupChat:submitMessage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('submitMessage'), async (id, item, launchRequest) => {
        assertGroupChatProviderProcessesEnabled();
        return submitQueueItem(group_chat_queue_1.submitMessage, id, item, launchRequest);
    }));
    electron_1.ipcMain.handle('groupChat:getQueue', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getQueue'), async (id) => (0, group_chat_queue_1.getQueue)(id)));
    electron_1.ipcMain.handle('groupChat:queueAdd', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('queueAdd'), async (id, item, launchRequest) =>
        submitQueueItem(group_chat_queue_1.addToQueue, id, item, launchRequest)));
    electron_1.ipcMain.handle('groupChat:queueRemove', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('queueRemove'), async (id, itemId) => (0, group_chat_queue_1.removeFromQueue)(id, itemId)));
    electron_1.ipcMain.handle('groupChat:queueReorder', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('queueReorder'), async (id, itemId, toIndex) => (0, group_chat_queue_1.reorderQueue)(id, itemId, toIndex)));
    electron_1.ipcMain.handle('groupChat:queueResume', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('queueResume'), async (id, itemId) => (0, group_chat_queue_1.resumeQueueFor)(id, itemId)));
    // Stop the moderator for a group chat
    electron_1.ipcMain.handle('groupChat:stopModerator', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('stopModerator'), async (id) => {
        const processManager = getProcessManager();
        await (0, group_chat_moderator_1.killModerator)(id, processManager ?? undefined);
        logger_1.logger.info(`Stopped moderator for group chat: ${id}`, LOG_CONTEXT);
    }));
    // Stop all activity in a group chat (moderator + all participants)
    electron_1.ipcMain.handle('groupChat:stopAll', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('stopAll'), async (id) => {
        const processManager = getProcessManager();
        logger_1.logger.info(`Stopping all activity in group chat: ${id}`, LOG_CONTEXT);
        if (group_chat_moderator_1.isDirectRoomActive(id) && processManager) {
            for (const name of group_chat_agent_1.getActiveParticipants(id)) {
                const sessionId = group_chat_agent_1.getParticipantSessionId(id,name);
                const child = processManager.get?.(sessionId);
                if (child) child.interrupted = true;
            }
        }
        // Clear pending participant tracking so next round starts clean.
        // Without this, a subsequent user message would inherit the old pending Set
        // and trigger synthesis prematurely when those (now-dead) processes "respond".
        (0, group_chat_router_1.clearPendingParticipants)(id);
        await Promise.all([
            (0, group_chat_queue_1.pauseQueueFor)(id),
            (0, group_chat_moderator_1.killModerator)(id, processManager ?? undefined),
            (0, group_chat_agent_1.clearAllParticipantSessions)(id, processManager ?? undefined),
        ]);
        // Load participants to emit idle states for each
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (chat) {
            for (const participant of chat.participants) {
                exports.groupChatEmitters.emitParticipantState?.(id, participant.name, 'idle');
            }
        }
        // Emit idle state for the group chat
        // D8: Stop All holds the queue. Nobody presses it expecting the room to
        // start again, and the send path auto-restarts a moderator that is not
        // running - so without this the next queued item respawns what was just
        // killed.
        exports.groupChatEmitters.emitStateChange?.(id, 'idle');
        logger_1.logger.info(`Stopped all activity in group chat: ${id}`, LOG_CONTEXT);
    }));
    // Report that an Auto Run batch triggered by !autorun has completed
    // Called by the renderer's batch processor onComplete handler to notify the
    // group chat router so it can trigger the synthesis round.
    electron_1.ipcMain.handle('groupChat:reportAutoRunComplete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('reportAutoRunComplete'), async (groupChatId, participantName, summary) => {
        assertGroupChatProviderProcessesEnabled();
        logger_1.logger.info(`Auto Run complete for participant ${participantName} in ${groupChatId}`, LOG_CONTEXT);
        const processManager = getProcessManager();
        // Log the autorun summary as the participant's response
        await (0, group_chat_router_1.routeAgentResponse)(groupChatId, participantName, summary, processManager ?? undefined, 'auto');
        // Reset participant state to idle (mirrors what exit-listener does for regular participants).
        // Without this the participant card stays "Working" because no process exit fires for
        // autorun participants (the batch runs in a separate Maestro session, not a group-chat session).
        exports.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'idle');
        // Signal the renderer to definitively complete the batch run for this participant.
        // In the happy path this is a no-op (COMPLETE_BATCH was already dispatched by startBatchRun).
        // In edge cases (synthesis re-triggered a second batch, or the process was slow to exit)
        // this ensures the AUTO badge and progress bar are always cleared.
        exports.groupChatEmitters.emitAutoRunBatchComplete?.(groupChatId, participantName);
        // Mark participant as done and trigger synthesis if all participants have responded.
        // Unlike regular participants (whose process exit triggers this via exit-listener),
        // autorun participants never exit a group-chat process - the batch runs as a separate
        // Maestro session - so we must call markParticipantResponded here.
        const agentDetector = getAgentDetector();
        const isLast = (0, group_chat_router_1.markParticipantResponded)(groupChatId, participantName);
        if (isLast) {
            // Same split as the exit listener and the participant timeout: the
            // room is finished whether or not synthesis can run, so the clear
            // must not ride on the spawn's preconditions. A synthesis THROW has
            // to settle the room too - this one is awaited rather than caught,
            // so a rejection used to leave the room on 'agent-working' with its
            // power block held, which the quit dialog reports as a running chat.
            if (processManager && agentDetector) {
                logger_1.logger.info(`All participants responded after autorun, spawning synthesis for ${groupChatId}`, LOG_CONTEXT);
                try {
                    await (0, group_chat_router_1.spawnModeratorSynthesis)(groupChatId, processManager, agentDetector);
                }
                catch (err) {
                    logger_1.logger.error(`Failed to spawn synthesis after autorun for ${groupChatId}`, LOG_CONTEXT, { error: err, participantName });
                    (0, group_chat_router_1.settleGroupChatToIdle)(groupChatId);
                    throw err;
                }
            }
            else {
                (0, group_chat_router_1.settleGroupChatToIdle)(groupChatId);
            }
        }
    }));
    // Get the moderator session ID (for checking if active)
    electron_1.ipcMain.handle('groupChat:getModeratorSessionId', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getModeratorSessionId'), async (id) => {
        return (0, group_chat_moderator_1.getModeratorSessionId)(id) ?? null;
    }));
    // ========== Participant Handlers ==========
    // Add a participant to the group chat
    electron_1.ipcMain.handle('groupChat:addParticipant', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('addParticipant'), async (id, name, agentId, cwd) => {
        assertGroupChatProviderProcessesEnabled();
        const processManager = getProcessManager();
        if (!processManager) {
            throw new Error('Process manager not initialized');
        }
        const agentDetector = getAgentDetector();
        const customEnvVars = getCustomEnvVars?.(agentId);
        const agentConfigValues = getAgentConfig?.(agentId) || {};
        logger_1.logger.info(`Adding participant ${name} (${agentId}) to ${id}`, LOG_CONTEXT);
        const participant = await (0, group_chat_agent_1.addParticipant)(id, name, agentId, processManager, cwd || os.homedir(), agentDetector ?? undefined, agentConfigValues, customEnvVars);
        logger_1.logger.info(`Added participant: ${name}`, LOG_CONTEXT);
        return participant;
    }));
    // Send a message to a specific participant
    electron_1.ipcMain.handle('groupChat:sendToParticipant', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('sendToParticipant'), async (id, name, message, images) => {
        assertGroupChatProviderProcessesEnabled();
        const processManager = getProcessManager();
        await (0, group_chat_agent_1.sendToParticipant)(id, name, message, processManager ?? undefined);
        logger_1.logger.debug(`Sent message to participant ${name} in ${id}`, LOG_CONTEXT, {
            messageLength: message.length,
            imageCount: images?.length ?? 0,
        });
    }));
    electron_1.ipcMain.handle('groupChat:setParticipantModelSettings', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setParticipantModelSettings'), async (id, name, sessionId, model, effort, serviceTier) => {
        if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id) ||
            typeof name !== 'string' || !name || typeof sessionId !== 'string' || !sessionId ||
            [model, effort].some(value => typeof value !== 'string' || value.length > 512 || /[\x00-\x1f]/.test(value))) {
            throw new Error('群聊成员或模型设置无效');
        }
        const updated = await (0, group_chat_storage_1.updateParticipant)(id, name, {
            customModel: model.trim() || undefined,
            customEffort: effort.trim() || undefined,
            ...(serviceTier !== undefined ? { customServiceTier: serviceTier } : {}),
        }, sessionId);
        exports.groupChatEmitters.emitParticipantsChanged?.(id, updated.participants);
    }));
    // Remove a participant from the group chat
    electron_1.ipcMain.handle('groupChat:removeParticipant', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('removeParticipant'), async (id, name) => {
        const processManager = getProcessManager();
        const removal = await (0, group_chat_agent_1.removeParticipant)(id, name, processManager ?? undefined);
        if (removal) {
            if (removal.removed) {
                exports.groupChatEmitters.emitParticipantsChanged?.(id, removal.chat.participants);
            }
            logger_1.logger.info(removal.removed
                ? `Removed participant ${name} from ${id}`
                : `Remove participant no-op for ${name} in ${id}`, LOG_CONTEXT, {
                participantCount: removal.chat.participants.length,
            });
        }
        else {
            logger_1.logger.info(`Remove participant skipped for missing group chat ${id}`, LOG_CONTEXT, {
                participant: name,
            });
        }
        return removal?.chat ?? null;
    }));
    electron_1.ipcMain.handle('groupChat:compactContext', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('compactContext'), async id => {
        membership.validateChatId(id);
        assertGroupChatProviderProcessesEnabled();
        return require('../../group-chat/context-compaction').compact(id, {
            load: group_chat_storage_1.loadGroupChat, read: group_chat_log_1.readLog,
            save: group_chat_storage_1.saveContextCheckpoint,
            summarize: (chat, prompt) => group_chat_router_1.summarizeRoom(chat, prompt, getProcessManager(), getAgentDetector()),
        });
    }));
    // Reset participant context - summarize current session and start fresh
    electron_1.ipcMain.handle('groupChat:resetParticipantContext', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('resetParticipantContext'), async (groupChatId, participantName, cwd) => {
        assertGroupChatProviderProcessesEnabled();
        logger_1.logger.info(`Resetting context for participant ${participantName} in ${groupChatId}`, LOG_CONTEXT);
        const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
        if (!chat) {
            throw new Error(`Group chat not found: ${groupChatId}`);
        }
        const participant = chat.participants.find((p) => p.name === participantName);
        if (!participant) {
            throw new Error(`Participant not found: ${participantName}`);
        }
        const processManager = getProcessManager();
        if (!processManager) {
            throw new Error('Process manager not initialized');
        }
        const agentDetector = getAgentDetector();
        if (!agentDetector) {
            throw new Error('Agent detector not initialized');
        }
        // Get the group chat folder for file access
        const groupChatFolder = (0, group_chat_storage_1.getGroupChatDir)(groupChatId);
        const effectiveCwd = cwd || os.homedir();
        // Build a context summary prompt to ask the agent to summarize its current state
        const summaryPrompt = `You are "${participantName}" in the group chat "${chat.name}".
The shared group chat folder is: ${groupChatFolder}

Your context window is getting full. Please provide a concise summary of:
1. What you've been working on in this group chat
2. Key decisions made and their rationale
3. Current state of any ongoing tasks
4. Important context that should be preserved for continuity

This summary will be used to initialize your fresh session so you can continue seamlessly.

Respond with ONLY the summary text, no additional commentary.`;
        // A participant record only carries `sshRemoteName`, not the remote's
        // id, so resolve the SSH config off the agent this participant was
        // added from. Participants are always named after that agent (see
        // the auto-add path in group-chat-router), so an exact name match is
        // the same association the router uses when it dispatches a turn.
        // Without this the summary would resume a remote agent session on the
        // local machine, where that session does not exist (issue #1416).
        const participantSshRemoteConfig = resolveParticipantSshRemoteConfig(participant);
        const cheapSummary = (0, modelTiers_1.cheapTurnSettings)(participant.agentId);
        // Use the shared groomContext utility to get the summary
        // This spawns a batch process, collects the response, and handles cleanup
        let summaryResponse = '';
        try {
            const result = await (0, context_groomer_1.groomContext)({
                projectRoot: effectiveCwd,
                agentType: participant.agentId,
                prompt: summaryPrompt,
                agentSessionId: chat.contextCheckpoint ? undefined : participant.agentSessionId, // Resume existing session for context
                readOnlyMode: true, // Summary is read-only
                timeoutMs: 60000, // 60 second timeout for summary
                // Pinned to the bottom of both ladders, same as a history
                // synopsis. Safe because this is a LEAF turn: it resumes the
                // participant's finished session and the caller keeps only
                // `response` and `durationMs`, discarding any session id - so
                // the cheap model cannot follow the conversation forward into
                // the participant's next real turn.
                sessionCustomModel: cheapSummary.model,
                sessionCustomEffort: cheapSummary.effort,
                sessionCustomServiceTier: participant.agentId === 'codex'
                    ? normalizeCodexServiceTier(participant.customServiceTier) ?? findParticipantSourceSession(participant)?.customServiceTier
                    : undefined,
                sessionSshRemoteConfig: participantSshRemoteConfig,
                claudeTokenSource: resolveParticipantClaudeTokenSource(participant),
                acceptWorkspaceTrust: resolveParticipantWorkspaceTrust(participant, effectiveCwd),
                sshStore: participantSshRemoteConfig?.enabled
                    ? (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)((0, stores_1.getSettingsStore)())
                    : undefined,
            }, processManager, agentDetector);
            summaryResponse = result.response;
            logger_1.logger.info(`Context summary collected for ${participantName}`, LOG_CONTEXT, {
                responseLength: summaryResponse.length,
                durationMs: result.durationMs,
            });
        }
        catch (error) {
            // Expected grooming failures are fully recovered by the fresh-session
            // fallback just below, so they aren't worth a Sentry breadcrumb. Only
            // unexpected grooming failures get reported.
            if (!isExpectedGroomingFailure(error)) {
                void (0, sentry_1.captureException)(error);
            }
            logger_1.logger.warn(`Summary generation failed for ${participantName}: ${error}`, LOG_CONTEXT);
            summaryResponse = 'No summary available - starting fresh session.';
        }
        // Generate a new agent session ID (the actual UUID will be set when the agent responds)
        const newSessionMarker = (0, uuid_1.v4)();
        // Update the participant with a cleared agentSessionId
        // The next interaction will establish a new session
        await (0, group_chat_storage_1.updateParticipant)(groupChatId, participantName, {
            agentSessionId: undefined, // Clear to force new session
            contextUsage: 0, // Reset context usage
        });
        // Emit participants changed event
        const updatedChat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
        if (updatedChat) {
            exports.groupChatEmitters.emitParticipantsChanged?.(groupChatId, updatedChat.participants);
        }
        logger_1.logger.info(`Reset context for ${participantName}, new session marker: ${newSessionMarker}`, LOG_CONTEXT);
        return { newAgentSessionId: newSessionMarker };
    }));
    // ========== History Handlers ==========
    // Get all history entries for a group chat
    electron_1.ipcMain.handle('groupChat:getHistory', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getHistory'), async (id) => {
        logger_1.logger.debug(`Getting history for group chat: ${id}`, LOG_CONTEXT);
        const entries = await (0, group_chat_storage_1.getGroupChatHistory)(id);
        logger_1.logger.debug(`Retrieved ${entries.length} history entries for ${id}`, LOG_CONTEXT);
        return entries;
    }));
    // Add a history entry (called internally by the moderator flow)
    electron_1.ipcMain.handle('groupChat:addHistoryEntry', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('addHistoryEntry'), async (id, entry) => {
        logger_1.logger.debug(`Adding history entry to ${id}`, LOG_CONTEXT, {
            type: entry.type,
            participant: entry.participantName,
        });
        const created = await (0, group_chat_storage_1.addGroupChatHistoryEntry)(id, entry);
        // Emit to renderer
        exports.groupChatEmitters.emitHistoryEntry?.(id, created);
        return created;
    }));
    // Delete a history entry
    electron_1.ipcMain.handle('groupChat:deleteHistoryEntry', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('deleteHistoryEntry'), async (groupChatId, entryId) => {
        logger_1.logger.debug(`Deleting history entry ${entryId} from ${groupChatId}`, LOG_CONTEXT);
        return (0, group_chat_storage_1.deleteGroupChatHistoryEntry)(groupChatId, entryId);
    }));
    // Clear all history for a group chat
    electron_1.ipcMain.handle('groupChat:clearHistory', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('clearHistory'), async (id) => {
        logger_1.logger.info(`Clearing history for group chat: ${id}`, LOG_CONTEXT);
        await (0, group_chat_storage_1.clearGroupChatHistory)(id);
    }));
    // Get the history file path (for AI context integration)
    electron_1.ipcMain.handle('groupChat:getHistoryFilePath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getHistoryFilePath'), async (id) => {
        return (0, group_chat_storage_1.getGroupChatHistoryFilePath)(id);
    }));
    // Get all images from a group chat as base64 data URLs
    electron_1.ipcMain.handle('groupChat:getImages', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getImages'), async (id) => {
        const chat = await (0, group_chat_storage_1.loadGroupChat)(id);
        if (!chat) {
            throw new Error(`Group chat not found: ${id}`);
        }
        const images = {};
        const fs = await Promise.resolve().then(() => __importStar(require('fs/promises')));
        const path = await Promise.resolve().then(() => __importStar(require('path')));
        try {
            const files = await fs.readdir(chat.imagesDir);
            const imageExtensions = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
            for (const file of files) {
                const ext = path.extname(file).toLowerCase();
                if (imageExtensions.includes(ext)) {
                    const filePath = path.join(chat.imagesDir, file);
                    const buffer = await fs.readFile(filePath);
                    const mimeType = ext === '.png'
                        ? 'image/png'
                        : ext === '.gif'
                            ? 'image/gif'
                            : ext === '.webp'
                                ? 'image/webp'
                                : 'image/jpeg';
                    images[file] = `data:${mimeType};base64,${buffer.toString('base64')}`;
                }
            }
        }
        catch (error) {
            // Directory might not exist or be empty, that's fine
            if (error.code !== 'ENOENT') {
                logger_1.logger.warn(`Error reading images directory: ${error}`, LOG_CONTEXT);
            }
        }
        logger_1.logger.debug(`Retrieved ${Object.keys(images).length} images from ${id}`, LOG_CONTEXT);
        return images;
    }));
    // ========== Event Emission Helpers ==========
    // These are stored in module scope for access by the exported emitters
    /**
     * Emit a new message event to the renderer.
     * Called when a new message is added to any group chat.
     */
    exports.groupChatEmitters.emitMessage = (groupChatId, message) => {
        safeSend('groupChat:message', groupChatId, message);
    };
    /**
     * Each chat's last known moderator state.
     *
     * Main owns the queue now, so it cannot ask a renderer whether the moderator
     * is idle: a client may be asleep, reloading, or absent entirely. Recorded
     * from `emitStateChange` below, which is the single funnel every transition
     * already goes through.
     */
    const lastModeratorState = new Map();
    (0, group_chat_queue_1.installGroupChatQueue)({
        broadcast: (groupChatId, state) => safeSend('groupChat:queueState', groupChatId, state),
        send: sendUserMessageToModerator,
        postSystemMessage: async (groupChatId, content, options = {}) => {
            // Same path a normal system message takes: write to the chat's own log
            // and tell every client, so the warning survives a reload rather than
            // living only in whichever renderer happened to be open. The queue
            // passes the item id so a retry cannot duplicate the line.
            await (0, group_chat_notices_1.postRoomNotice)(groupChatId, {
                kind: 'queue-send-failed',
                turnId: options.messageId || `room:${groupChatId}:queue`,
                messageId: options.messageId
                    ? `notice:queue-send-failed:${options.messageId}`
                    : undefined,
                terminal: false,
                content,
            }, {
                emitMessage: (chatId, message) => exports.groupChatEmitters.emitMessage?.(chatId, message),
            });
        },
        // Absent means nothing has run yet, which is idle.
        isIdle: (groupChatId) => (lastModeratorState.get(groupChatId) ?? 'idle') === 'idle',
    });
    /**
     * Emit a state change event to the renderer.
     * Called when the group chat state changes (idle, moderator-thinking, agent-working).
     */
    exports.groupChatEmitters.emitStateChange = (groupChatId, state) => {
        // The queue drains in MAIN, so main needs its own answer to "is the
        // moderator free?". This emitter is the one funnel every state change
        // already passes through, so the map is recorded here rather than being
        // re-derived somewhere that could disagree with what clients were told.
        lastModeratorState.set(groupChatId, state);
        safeSend('groupChat:stateChange', groupChatId, state);
        (0, group_chat_queue_1.onModeratorStateChanged)(groupChatId, state === 'idle');
    };
    /**
     * Emit a participants changed event to the renderer.
     * Called when participants are added or removed from a group chat.
     */
    exports.groupChatEmitters.emitParticipantsChanged = (groupChatId, participants) => {
        safeSend('groupChat:participantsChanged', groupChatId, participants);
    };
    /**
     * Emit moderator usage stats to the renderer.
     * Called when the moderator process reports usage statistics.
     */
    exports.groupChatEmitters.emitModeratorUsage = (groupChatId, usage) => {
        safeSend('groupChat:moderatorUsage', groupChatId, usage);
    };
    /**
     * Emit a new history entry event to the renderer.
     * Called when a new history entry is added to any group chat.
     */
    exports.groupChatEmitters.emitHistoryEntry = (groupChatId, entry) => {
        safeSend('groupChat:historyEntry', groupChatId, entry);
    };
    /**
     * Emit a participant state change event to the renderer.
     * Called when a participant starts or finishes working.
     */
    exports.groupChatEmitters.emitParticipantState = (groupChatId, participantName, state) => {
        logger_1.logger.info(`[GroupChat:IPC] emitParticipantState: chatId=${groupChatId}, participant=${participantName}, state=${state}`);
        safeSend('groupChat:participantState', groupChatId, participantName, state);
        logger_1.logger.info(`[GroupChat:IPC] Sent 'groupChat:participantState' event`);
    };
    /**
     * Emit a moderator session ID change event to the renderer.
     * Called when the moderator's real agent session ID is captured.
     */
    exports.groupChatEmitters.emitModeratorSessionIdChanged = (groupChatId, sessionId) => {
        safeSend('groupChat:moderatorSessionIdChanged', groupChatId, sessionId);
    };
    /**
     * Emit an Auto Run trigger event to the renderer.
     * Called when the moderator issues !autorun @AgentName so the renderer can
     * start a proper batch run through useBatchProcessor for full UI feedback.
     */
    exports.groupChatEmitters.emitAutoRunTriggered = (groupChatId, participantName, filename, permissionMode) => {
        safeSend('groupChat:autoRunTriggered', groupChatId, participantName, filename, permissionMode);
    };
    /**
     * Tell the renderer to force-complete the batch run for an autorun participant.
     * Fired on both normal completion (reportAutoRunComplete) and on the timeout path,
     * so the AUTO badge and progress bar are always cleaned up regardless of how the
     * participant's involvement ends.
     */
    exports.groupChatEmitters.emitAutoRunBatchComplete = (groupChatId, participantName) => {
        safeSend('groupChat:autoRunBatchComplete', groupChatId, participantName);
    };
    /**
     * Emit live output chunks from a participant to the renderer.
     * Called as data streams in from participant processes.
     */
    exports.groupChatEmitters.emitParticipantLiveOutput = (groupChatId, participantName, chunk) => {
        safeSend('groupChat:participantLiveOutput', groupChatId, participantName, chunk);
    };
    logger_1.logger.info('Registered Group Chat IPC handlers', LOG_CONTEXT);
}
