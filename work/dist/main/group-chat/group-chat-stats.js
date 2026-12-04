"use strict";
/**
 * Group-chat turn -> `query_events` writer.
 *
 * Group chat turns are spawned and reaped entirely in the main process, so the
 * renderer's per-turn stats path never sees them. `group-chat-turn-metrics`
 * already measures the turn (sleep-aware duration + the four token buckets from
 * the shared ledger); this module is the only place that turns those metrics
 * into the same `query_events` row an ordinary AI tab writes.
 *
 * Design constraints:
 *  - best-effort: a stats/db failure must never break the chat message flow;
 *  - schema v15 only: `source` is strictly `'user'` or `'auto'`, token columns
 *    stay NULL when the provider reported nothing, `cost_usd` only > 0;
 *  - no duplicate rows for the renderer-delegated `!autorun` batch, which is
 *    recorded by the renderer's own Auto Run stats path under the source
 *    session id. Callers only reach here for a turn measured by the group-chat
 *    spawner, i.e. a normal group-chat process.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GROUP_CHAT_STATS_SESSION_PREFIX = void 0;
exports.groupChatStatsSessionId = groupChatStatsSessionId;
exports.buildGroupChatStatsEvent = buildGroupChatStatsEvent;
exports.recordGroupChatStats = recordGroupChatStats;
const logger_1 = require("../utils/logger");
const LOG_CONTEXT = '[GroupChatStats]';
/** Prefix of the stable synthetic session id used when no source session exists. */
exports.GROUP_CHAT_STATS_SESSION_PREFIX = 'group-chat:';
/** Stable id for a participant with no real Maestro source session. */
function groupChatStatsSessionId(groupChatId, participantName) {
    const name = participantName === 'Moderator' ? 'moderator' : String(participantName);
    return `${exports.GROUP_CHAT_STATS_SESSION_PREFIX}${groupChatId}:${name}`;
}
function count(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}
/** Four token buckets + cost, or `{}` when the provider reported nothing. */
function usageFields(usage) {
    if (!usage || typeof usage !== 'object')
        return {};
    const inputTokens = count(usage.inputTokens);
    const outputTokens = count(usage.outputTokens);
    const cacheReadTokens = count(usage.cacheReadTokens);
    const cacheCreationTokens = count(usage.cacheCreationTokens);
    const costUsd = typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd > 0
        ? usage.costUsd
        : 0;
    if (inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens <= 0)
        return costUsd > 0 ? { costUsd } : {};
    const fields = {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
    };
    if (costUsd > 0)
        fields.costUsd = costUsd;
    return fields;
}
function findParticipant(chat, participantName) {
    if (!chat || !Array.isArray(chat.participants))
        return null;
    const exact = chat.participants.find((participant) => participant && participant.name === participantName);
    if (exact)
        return exact;
    const lower = String(participantName).toLowerCase();
    return chat.participants.find((participant) => participant && typeof participant.name === 'string' && participant.name.toLowerCase() === lower) || null;
}
/**
 * Shape one measured group-chat turn into a `query_events` event.
 *
 * Returns `{event: null, reason}` when the participant/agent cannot be resolved
 * rather than writing a row with a guessed agent type.
 */
function buildGroupChatStatsEvent(input) {
    const { chat, groupChatId, participantName, startTime, duration, usage } = input || {};
    if (!chat || typeof groupChatId !== 'string' || typeof participantName !== 'string' || !participantName.trim()) {
        return { event: null, reason: 'missing-chat-or-participant' };
    }
    const isModerator = participantName === 'Moderator';
    const participant = isModerator ? null : findParticipant(chat, participantName);
    const agentType = isModerator
        ? (typeof chat.moderatorAgentId === 'string' ? chat.moderatorAgentId : null)
        : (participant && typeof participant.agentId === 'string' ? participant.agentId : null);
    if (!agentType) {
        return {
            event: null,
            reason: isModerator ? 'moderator-agent-missing' : (participant ? 'participant-agent-missing' : 'participant-unmapped'),
        };
    }
    const sourceSessionId = participant && typeof participant.sourceSessionId === 'string' && participant.sourceSessionId.trim()
        ? participant.sourceSessionId.trim()
        : null;
    const sessionId = isModerator
        ? groupChatStatsSessionId(groupChatId, participantName)
        : (sourceSessionId || groupChatStatsSessionId(groupChatId, participantName));
    const isRemote = isModerator
        ? Boolean(chat.moderatorConfig && chat.moderatorConfig.sshRemoteConfig && chat.moderatorConfig.sshRemoteConfig.enabled)
        : Boolean(participant && ((participant.sshRemoteConfig && participant.sshRemoteConfig.enabled) || participant.sshRemoteName));
    const elapsed = typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0;
    const started = typeof startTime === 'number' && Number.isFinite(startTime) && startTime > 0
        ? Math.round(startTime)
        : Math.max(0, Date.now() - elapsed);
    const source = input.source === 'auto' ? 'auto' : 'user';
    const projectPath = typeof chat.workspacePath === 'string' && chat.workspacePath.length > 0
        ? chat.workspacePath
        : undefined;
    const event = {
        sessionId,
        agentType,
        source,
        startTime: started,
        duration: elapsed,
        projectPath,
        isRemote,
        ...usageFields(usage),
    };
    return { event, reason: null };
}
function statsCollectionEnabled() {
    try {
        const { getSettingsStore } = require('../stores/getters');
        const { isStatsCollectionEnabled } = require('../stats/utils');
        return isStatsCollectionEnabled(getSettingsStore());
    }
    catch {
        // Store not wired (early boot / tests): the stats feature defaults on.
        return true;
    }
}
/**
 * Best-effort write of one group-chat turn to `query_events`.
 *
 * Uses the same buffered query-event path the renderer uses, so the dashboard's
 * existing `stats:updated` broadcast fires after the batch commits and a panel
 * open at the time refreshes without a restart.
 */
async function recordGroupChatStats(input) {
    try {
        const built = buildGroupChatStatsEvent(input);
        if (!built.event) {
            logger_1.logger.debug('Skipped group chat stats row', LOG_CONTEXT, {
                groupChatId: input && input.groupChatId,
                participantName: input && input.participantName,
                reason: built.reason,
            });
            return { recorded: false, reason: built.reason };
        }
        if (!statsCollectionEnabled())
            return { recorded: false, reason: 'stats-disabled' };
        const { getStatsDB } = require('../stats/singleton');
        const { enqueueQueryEvent } = require('../stats/query-events-buffer');
        const db = getStatsDB();
        if (!db || typeof db.isReady !== 'function' || !db.isReady())
            return { recorded: false, reason: 'db-not-ready' };
        enqueueQueryEvent(db.database, built.event);
        logger_1.logger.debug('Recorded group chat turn in stats', LOG_CONTEXT, {
            groupChatId: input.groupChatId,
            participantName: input.participantName,
            agentType: built.event.agentType,
            duration: built.event.duration,
            tokens: (built.event.inputTokens || 0) + (built.event.outputTokens || 0) +
                (built.event.cacheReadTokens || 0) + (built.event.cacheCreationTokens || 0),
        });
        return { recorded: true, event: built.event, reason: null };
    }
    catch (error) {
        // Never let telemetry break the room. The history entry has already been
        // written by the caller; this is a supplementary row.
        logger_1.logger.warn('Failed to record group chat stats (non-fatal)', LOG_CONTEXT, {
            error: error instanceof Error ? error.message : String(error),
            groupChatId: input && input.groupChatId,
            participantName: input && input.participantName,
        });
        return { recorded: false, reason: 'error', error: error instanceof Error ? error.message : String(error) };
    }
}
