"use strict";
/**
 * Single write path for Group Chat system notices.
 *
 * Every failure that the user should be able to read back later goes through
 * `postRoomNotice`. It is deliberately one function rather than a helper per
 * call site, because the bugs this fixes were all "one more emit that forgot
 * to append": a notice that only reaches the renderer disappears when the user
 * switches chats or restarts the app.
 *
 * Invariants:
 * - the claim on `messageId` / `turnId` is taken SYNCHRONOUSLY, before the
 *   first await, so an `agent-error` emitted just before `exit` can gate the
 *   exit listener's generic "abnormal exit" notice;
 * - the line written to chat.log and the IPC message share one timestamp,
 *   one messageId and one content;
 * - `emit === false` persists without broadcasting (used for `agent:error`,
 *   which the renderer already renders itself, to avoid two live lines);
 * - a failed append still broadcasts (when allowed) with `persisted:false`
 *   and never throws into the process/room teardown path.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_NOTICE_MESSAGE_ID = void 0;
exports.describeExit = describeExit;
exports.isTurnTerminal = isTurnTerminal;
exports.markTurnTerminal = markTurnTerminal;
exports.whenTurnNoticesSettled = whenTurnNoticesSettled;
exports.postRoomNotice = postRoomNotice;
exports.resetNoticesForTests = resetNoticesForTests;
exports.getNoticeStateForTests = getNoticeStateForTests;
exports.seedNoticeIdsFromLog = seedNoticeIdsFromLog;

const fs = require("node:fs");
const path = require("node:path");
const { appendToLog } = require("./group-chat-log");
const { sanitizeNoticeContent } = require("./room-text-safety");
const { logger: defaultLogger } = require("../utils/logger");

const MAX_NOTICE_MESSAGE_ID = 160;
const MAX_IDS_PER_CHAT = 1000;
const MAX_TERMINAL_TURNS = 500;
const SEED_TAIL_BYTES = 64 * 1024;

/** chatId -> { ids: Set, diskIds: Set, seeded: bool, seedPath: string|null, order: string[] } */
const chatState = new Map();
/** turnId -> true for turns that already produced a terminal notice. */
const terminalTurns = new Set();
const terminalOrder = [];
/** chatId -> Promise (serializes notices per room in call order). */
const chatQueues = new Map();
/** turnId -> Promise that settles after that turn's queued notices finish. */
const turnPromises = new Map();
/** chatId -> last known chat.log path (avoids a metadata read per notice). */
const chatLogPaths = new Map();

function rememberTurnPromise(turnId, run) {
    const previous = turnPromises.get(turnId);
    const chained = previous
        ? Promise.allSettled([previous, run]).then(() => undefined)
        : run.then(() => undefined, () => undefined);
    turnPromises.set(turnId, chained);
    chained.then(() => {
        if (turnPromises.get(turnId) === chained)
            turnPromises.delete(turnId);
    });
}

/**
 * Wait until every notice already queued for this turn has finished its write
 * attempt. The exit listener uses this before marking a participant done, so a
 * synthesis turn cannot read the log before the failure notice lands.
 */
async function whenTurnNoticesSettled(turnId) {
    const pending = turnPromises.get(turnId);
    if (pending)
        await pending;
}

function nowIso(now) {
    return (typeof now === "function" ? new Date(now()) : new Date()).toISOString();
}

function truncateMessageId(value) {
    const text = String(value || "");
    if (text.length <= MAX_NOTICE_MESSAGE_ID)
        return text;
    return text.slice(0, MAX_NOTICE_MESSAGE_ID - 1) + "…";
}

function getChatState(chatId) {
    let state = chatState.get(chatId);
    if (!state) {
        state = { ids: new Set(), diskIds: new Set(), seeded: false, seedPath: null, order: [] };
        chatState.set(chatId, state);
    }
    return state;
}

function rememberId(state, id, fromDisk) {
    if (!id)
        return;
    if (!state.ids.has(id)) {
        state.ids.add(id);
        state.order.push(id);
        while (state.order.length > MAX_IDS_PER_CHAT) {
            const victim = state.order.shift();
            state.ids.delete(victim);
            state.diskIds.delete(victim);
        }
    }
    if (fromDisk)
        state.diskIds.add(id);
}

function describeExit(code, signal) {
    const parts = [];
    if (signal)
        parts.push(`信号 ${signal}`);
    if (code === null && signal) {
        // A signal name is the whole story; "退出码 null" reads like a bug.
    }
    else if (typeof code === "number") {
        parts.push(`退出码 ${code}`);
    }
    return parts.length > 0 ? parts.join("，") : "无退出信息";
}

function isTurnTerminal(turnId) {
    return Boolean(turnId) && terminalTurns.has(turnId);
}

/**
 * Mark a turn terminal without writing a notice. Used by paths that record
 * their own line synchronously (the shutdown handler) or that must suppress
 * residual output without telling the user anything new (a user stop).
 */
function markTurnTerminal(turnId) {
    if (!turnId || terminalTurns.has(turnId))
        return;
    terminalTurns.add(turnId);
    terminalOrder.push(turnId);
    while (terminalOrder.length > MAX_TERMINAL_TURNS) {
        terminalTurns.delete(terminalOrder.shift());
    }
}

/**
 * Read the last 64 KiB of a chat log and collect persisted messageIds.
 * A partially cut first line is discarded; a missing file is an empty set.
 */
async function seedNoticeIdsFromLog(logPath) {
    const ids = new Set();
    if (!logPath)
        return ids;
    let handle;
    try {
        handle = await fs.promises.open(logPath, "r");
        const stat = await handle.stat();
        const start = Math.max(0, stat.size - SEED_TAIL_BYTES);
        const length = stat.size - start;
        if (length <= 0)
            return ids;
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, start);
        let text = buffer.toString("utf8");
        if (start > 0) {
            const newline = text.indexOf("\n");
            text = newline >= 0 ? text.slice(newline + 1) : "";
        }
        const re = /messageId:([^|\r\n]+)/g;
        let match;
        while ((match = re.exec(text)) !== null) {
            try {
                ids.add(decodeURIComponent(match[1].trim()));
            }
            catch {
                // Legacy or malformed marker: ignore rather than fail the notice.
            }
        }
    }
    catch (error) {
        if (error?.code !== "ENOENT") {
            defaultLogger.warn("[GroupChatNotices] Could not seed messageIds from chat log", "GroupChat", {
                logPath,
                error: String(error),
            });
        }
    }
    finally {
        if (handle) {
            try { await handle.close(); } catch { /* already closed */ }
        }
    }
    return ids;
}

function enqueueChat(chatId, task) {
    const previous = chatQueues.get(chatId) || Promise.resolve();
    const run = previous.then(task);
    const tail = run.then(() => undefined, () => undefined);
    chatQueues.set(chatId, tail);
    tail.then(() => {
        if (chatQueues.get(chatId) === tail)
            chatQueues.delete(chatId);
    });
    return run;
}

function defaultEmitMessage() {
    // Lazy require avoids a cycle at module load: the emitters live on the IPC
    // handler module, which itself requires the router.
    try {
        const { groupChatEmitters } = require("../ipc/handlers/groupChat");
        return groupChatEmitters?.emitMessage;
    }
    catch {
        return undefined;
    }
}

async function defaultLoadGroupChat(chatId) {
    // Lazy require keeps this module loadable in plain Node unit tests, where
    // electron is not available.
    const { loadGroupChat } = require("./group-chat-storage");
    return loadGroupChat(chatId);
}

/**
 * Post one system notice to a room.
 *
 * @param {string} groupChatId
 * @param {{
 *   kind: string, content: string, turnId?: string, messageId?: string,
 *   terminal?: boolean, emit?: boolean, logPath?: string, maxChars?: number
 * }} notice
 * @param {{
 *   emitMessage?: (chatId: string, message: object) => void,
 *   loadGroupChat?: (chatId: string) => Promise<any>,
 *   appendToLog?: Function, logger?: object, now?: () => number
 * }} deps
 * @returns {Promise<{posted: boolean, timestamp?: string, messageId: string, persisted?: boolean, reason?: string}>}
 */
async function postRoomNotice(groupChatId, notice, deps = {}) {
    const chatId = String(groupChatId || "");
    const kind = String(notice?.kind || "system");
    const turnId = String(notice?.turnId || `room:${chatId}`);
    const messageId = truncateMessageId(notice?.messageId || `notice:${kind}:${turnId}`);
    const terminal = notice?.terminal === true;
    const shouldEmit = notice?.emit !== false;
    const state = getChatState(chatId);
    const log = deps.logger || defaultLogger;
    const content = sanitizeNoticeContent(notice?.content, notice?.maxChars ? { maxChars: notice.maxChars } : {});

    // ---- synchronous claim (must stay before the first await) ----
    if (state.ids.has(messageId)) {
        log.debug("[GroupChatNotices] Suppressed duplicate notice", "GroupChat", {
            groupChatId: chatId,
            kind,
            messageId,
            turnId,
            contentPreview: content.slice(0, 200),
        });
        return { posted: false, messageId, reason: "duplicate" };
    }
    if (terminalTurns.has(turnId)) {
        log.debug("[GroupChatNotices] Suppressed notice for a terminal turn", "GroupChat", {
            groupChatId: chatId,
            kind,
            messageId,
            turnId,
            contentPreview: content.slice(0, 200),
        });
        return { posted: false, messageId, reason: "turn-terminal" };
    }
    rememberId(state, messageId, false);
    if (terminal)
        markTurnTerminal(turnId);

    const emitMessage = deps.emitMessage || (shouldEmit ? defaultEmitMessage() : undefined);

    const run = enqueueChat(chatId, async () => {
        let logPath = notice?.logPath;
        if (logPath) {
            chatLogPaths.set(chatId, logPath);
        }
        else {
            logPath = chatLogPaths.get(chatId);
            // The cached path is only a shortcut for ordering. If the room was
            // deleted in the meantime, appending would recreate its directory;
            // the caller explicitly requires chat-missing, not resurrection.
            if (logPath && !fs.existsSync(path.join(path.dirname(logPath), "metadata.json"))) {
                chatLogPaths.delete(chatId);
                logPath = undefined;
            }
        }
        if (!logPath) {
            try {
                const load = deps.loadGroupChat || defaultLoadGroupChat;
                const chat = await load(chatId);
                if (!chat || !chat.logPath) {
                    log.warn("[GroupChatNotices] Chat not found; notice not persisted", "GroupChat", {
                        groupChatId: chatId,
                        kind,
                        messageId,
                    });
                    return { posted: false, messageId, reason: "chat-missing" };
                }
                logPath = chat.logPath;
                chatLogPaths.set(chatId, logPath);
            }
            catch (error) {
                log.error("[GroupChatNotices] Could not load chat for notice", "GroupChat", {
                    groupChatId: chatId,
                    kind,
                    messageId,
                    error: String(error),
                });
                if (shouldEmit && emitMessage) {
                    try {
                        emitMessage(chatId, {
                            timestamp: nowIso(deps.now),
                            from: "system",
                            content,
                            messageId,
                            kind,
                            persisted: false,
                        });
                    }
                    catch { /* renderer gone */ }
                }
                return { posted: false, messageId, persisted: false, reason: "chat-load-failed" };
            }
        }

        if (!state.seeded || state.seedPath !== logPath) {
            const diskIds = await seedNoticeIdsFromLog(logPath);
            for (const id of diskIds) {
                rememberId(state, id, true);
            }
            state.seeded = true;
            state.seedPath = logPath;
        }
        if (state.diskIds.has(messageId)) {
            log.debug("[GroupChatNotices] Notice already persisted; skipping replay", "GroupChat", {
                groupChatId: chatId,
                kind,
                messageId,
            });
            return { posted: false, messageId, reason: "already-on-disk" };
        }

        const append = deps.appendToLog || appendToLog;
        const timestamp = nowIso(deps.now);
        try {
            const writtenAt = await append(logPath, "system", content, undefined, undefined, { messageId }, chatId);
            const finalTimestamp = writtenAt || timestamp;
            if (shouldEmit && emitMessage) {
                try {
                    emitMessage(chatId, {
                        timestamp: finalTimestamp,
                        from: "system",
                        content,
                        messageId,
                        kind,
                        persisted: true,
                    });
                }
                catch (error) {
                    log.warn("[GroupChatNotices] Notice persisted but broadcast failed", "GroupChat", {
                        groupChatId: chatId,
                        kind,
                        messageId,
                        error: String(error),
                    });
                }
            }
            log.info("[GroupChatNotices] Posted room notice", "GroupChat", {
                groupChatId: chatId,
                kind,
                messageId,
                turnId,
                terminal,
                persisted: true,
            });
            return { posted: true, timestamp: finalTimestamp, messageId, persisted: true };
        }
        catch (error) {
            log.error("[GroupChatNotices] Failed to persist room notice", "GroupChat", {
                groupChatId: chatId,
                kind,
                messageId,
                turnId,
                error: String(error),
            });
            if (shouldEmit && emitMessage) {
                try {
                    emitMessage(chatId, {
                        timestamp,
                        from: "system",
                        content,
                        messageId,
                        kind,
                        persisted: false,
                    });
                }
                catch { /* renderer gone */ }
            }
            // Keep the claim: retrying the same logical failure would spam the
            // room. The next distinct turn has a new turnId/messageId.
            return { posted: false, timestamp, messageId, persisted: false, reason: "append-failed" };
        }
    });
    rememberTurnPromise(turnId, run);
    return run;
}

function resetNoticesForTests() {
    chatState.clear();
    terminalTurns.clear();
    terminalOrder.length = 0;
    chatQueues.clear();
    turnPromises.clear();
    chatLogPaths.clear();
}

function getNoticeStateForTests() {
    return {
        chats: chatState.size,
        terminalTurns: terminalTurns.size,
    };
}
