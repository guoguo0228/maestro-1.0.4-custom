"use strict";
/**
 * @file group-chat-turn-metrics.ts
 * @description Measures one group chat turn: how long it ran, how many tokens
 * it burned, what it cost.
 *
 * Group chat turns never touch the renderer's agent pipeline - they are batch
 * processes spawned and reaped in the main process - so none of them reach the
 * per-turn stats row that ordinary AI tabs record. Without this, the only
 * timing a chat can report is the wall clock between its first and last
 * message, which counts every night the room sat idle as work.
 *
 * The lifecycle is one turn wide:
 *
 *   spawnGroupChatAgent()  -> beginGroupChatTurn(sessionId)
 *   process 'usage' event  -> recordGroupChatTurnUsage(sessionId, usage)
 *   history entry written  -> finishGroupChatTurn(groupChatId, participantName)
 *
 * Tokens accumulate in the shared `turnUsageLedger` keyed by the raw session
 * id, exactly as the renderer does for ordinary turns - `process.onUsage`
 * events are per-turn deltas, so they are summed, never max'd or overwritten.
 *
 * The finish side keys by participant instead, because the history entry knows
 * who answered and not which batch session did it. Participants run in
 * parallel, so a single "current turn" would hand one agent's tokens to
 * whichever finished first.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GROUP_CHAT_MODERATOR_NAME = void 0;
exports.resolveGroupChatTurnKey = resolveGroupChatTurnKey;
exports.beginGroupChatTurn = beginGroupChatTurn;
exports.recordGroupChatTurnUsage = recordGroupChatTurnUsage;
exports.takeGroupChatTurn = takeGroupChatTurn;
exports.finishGroupChatTurn = finishGroupChatTurn;
exports.getGroupChatTurnCount = getGroupChatTurnCount;
exports.resetGroupChatTurnMetricsForTests = resetGroupChatTurnMetricsForTests;
const constants_1 = require("../constants");
const sleep_tracker_1 = require("../utils/sleep-tracker");
const session_parser_1 = require("./session-parser");
const turnUsageLedger_1 = require("../../shared/turnUsageLedger");
/**
 * Name the router stamps on moderator history entries. The metrics key has to
 * match it byte for byte or a moderator turn is measured and then never claimed.
 */
exports.GROUP_CHAT_MODERATOR_NAME = 'Moderator';
/**
 * Hard cap on tracked turns. Every entry is normally claimed by the history
 * entry that follows the turn, but a process that dies without producing one
 * (a crash, a timeout, a killed chat) would otherwise leak for the life of the
 * app. Map preserves insertion order, so the oldest entry is the one least
 * likely to still be running.
 */
const MAX_TRACKED_TURNS = 200;
/** turnKey -> the turn currently running for that participant. */
const inFlight = new Map();
function turnKey(groupChatId, participantName) {
    return `${groupChatId}::${participantName}`;
}
/**
 * Resolve a group chat session id to the participant it belongs to.
 *
 * Returns null for anything that is not a group chat turn, so callers can pass
 * raw session ids without pre-filtering.
 */
function resolveGroupChatTurnKey(sessionId) {
    const participant = (0, session_parser_1.parseParticipantSessionId)(sessionId);
    if (participant)
        return participant;
    const moderator = sessionId.match(constants_1.REGEX_MODERATOR_SESSION);
    if (moderator) {
        return { groupChatId: moderator[1], participantName: exports.GROUP_CHAT_MODERATOR_NAME };
    }
    return null;
}
/**
 * Start measuring a turn. Called from the single spawn choke point, so every
 * turn shape (moderator, participant, synthesis, recovery) is covered without
 * each site remembering to opt in.
 */
function beginGroupChatTurn(sessionId, options = {}) {
    const key = resolveGroupChatTurnKey(sessionId);
    if (!key)
        return;
    // A respawn (recovery) replaces the turn in flight for that participant -
    // the abandoned one can no longer produce a history entry to claim it.
    const mapKey = turnKey(key.groupChatId, key.participantName);
    const previous = inFlight.get(mapKey);
    if (previous)
        (0, turnUsageLedger_1.drainTurnUsage)(previous.sessionId);
    if (inFlight.size >= MAX_TRACKED_TURNS) {
        const oldest = inFlight.keys().next();
        if (!oldest.done) {
            const stale = inFlight.get(oldest.value);
            if (stale)
                (0, turnUsageLedger_1.drainTurnUsage)(stale.sessionId);
            inFlight.delete(oldest.value);
        }
    }
    inFlight.set(mapKey, {
        sessionId,
        agentType: typeof options.agentType === 'string' ? options.agentType : undefined,
        span: (0, sleep_tracker_1.beginSleepAwareSpan)(),
        startedAt: Date.now(),
    });
}
/**
 * Fold one usage event into the turn's running total.
 *
 * Safe to call for every group chat usage event - a session with no turn in
 * flight is ignored rather than opening one, so a late event from an abandoned
 * process cannot resurrect it.
 */
function recordGroupChatTurnUsage(sessionId, usage) {
    const key = resolveGroupChatTurnKey(sessionId);
    if (!key)
        return;
    const turn = inFlight.get(turnKey(key.groupChatId, key.participantName));
    if (!turn || turn.sessionId !== sessionId)
        return;
    (0, turnUsageLedger_1.recordTurnUsage)(sessionId, usage);
}
function tokensOf(usage, agentType) {
    // Cache reads are real billed tokens, but for Codex/Antigravity they are
    // already inside inputTokens. Subtract them first so the four-bucket total
    // counts each token exactly once. An explicit parser flag wins over the
    // agent-name fallback (Antigravity can report the two representations
    // depending on CLI version; normalizeUsage stores inclusive input + flag).
    const cacheReadTokens = usage.cacheReadTokens || 0;
    const cacheReadIsSubset = usage.cacheReadIsSubsetOfInput === true ||
        (usage.cacheReadIsSubsetOfInput === undefined &&
            (agentType === 'codex' || agentType === 'antigravity'));
    const inputTokens = cacheReadIsSubset
        ? Math.max(0, usage.inputTokens - cacheReadTokens)
        : usage.inputTokens;
    return inputTokens + usage.outputTokens + cacheReadTokens + (usage.cacheCreationTokens || 0);
}
/**
 * Close out a participant's turn and report what it cost.
 *
 * Fields are omitted rather than zeroed when nothing was measured: a turn that
 * reported no usage is UNKNOWN, and a zero would make it look free forever.
 * Returns an empty object when there is no turn in flight, so a caller can
 * spread it unconditionally.
 */
function takeGroupChatTurn(groupChatId, participantName) {
    const mapKey = turnKey(groupChatId, participantName);
    const turn = inFlight.get(mapKey);
    if (!turn)
        return { metrics: {}, usage: null, startTime: null };
    inFlight.delete(mapKey);
    const elapsedTimeMs = (0, sleep_tracker_1.sleepAwareElapsedMs)(turn.span);
    const metrics = { elapsedTimeMs };
    const usage = (0, turnUsageLedger_1.drainTurnUsage)(turn.sessionId);
    if (usage) {
        const tokens = tokensOf(usage, turn.agentType);
        if (tokens > 0) {
            metrics.tokenCount = tokens;
            // Marks this history entry as a post-fix per-turn total. The v1
            // entries lack it and are the only ones the backfill may diff (Codex)
            // or treat as unreconstructable (Antigravity).
            metrics.tokenCountMode = 'per-turn';
        }
        if (usage.costUsd > 0)
            metrics.cost = usage.costUsd;
    }
    return {
        metrics,
        usage,
        startTime: typeof turn.startedAt === 'number' && Number.isFinite(turn.startedAt)
            ? turn.startedAt
            : Math.max(0, Date.now() - elapsedTimeMs),
    };
}
/**
 * Close a turn and return the exact payload a stats row needs, while keeping
 * {@link finishGroupChatTurn}'s public shape intact for history.jsonl callers.
 */
function finishGroupChatTurn(groupChatId, participantName) {
    return takeGroupChatTurn(groupChatId, participantName).metrics;
}
/** Number of turns being measured. Test/diagnostic helper. */
function getGroupChatTurnCount() {
    return inFlight.size;
}
/** Reset in-flight turns. Tests only. */
function resetGroupChatTurnMetricsForTests() {
    for (const turn of inFlight.values())
        (0, turnUsageLedger_1.drainTurnUsage)(turn.sessionId);
    inFlight.clear();
}
