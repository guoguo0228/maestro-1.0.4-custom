"use strict";
/**
 * Group-level stats rollup.
 *
 * The stats DB records one row per turn keyed by Maestro session id, and the
 * Left Bar's groups are a `groupId` pointer on each agent. Neither side knows
 * about the other, so "how much did this client cost me" is a join that has to
 * happen somewhere. It happens here, once, over the per-session maps the
 * aggregation already returns (`bySessionByDay`, `bySessionSource`,
 * `bySessionTokens`).
 *
 * The join is deliberately LIVE rather than snapshotted into the DB at write
 * time: moving an agent into a different group re-buckets its whole history,
 * which is what "bundle these agents under a client" implies. The cost of that
 * choice is that a deleted agent's rows can no longer be attributed to any
 * group. With `includeDeletedAgents`, they land in a synthetic "Deleted agents"
 * bucket (rows whose session id matches no supplied agent), so the buckets
 * reconcile with the dashboard's overall totals - every recorded query belongs
 * to exactly one bucket. Without it, those rows are simply not counted.
 *
 * Pure and dependency-free (structural inputs, no renderer types) so both the
 * dashboard and any future CLI/web surface can call it, and so the arithmetic
 * is unit-testable without a store.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DELETED_AGENTS_NAME = exports.DELETED_AGENTS_ID = exports.UNGROUPED_NAME = exports.UNGROUPED_ID = void 0;
exports.totalTokens = totalTokens;
exports.groupSessions = groupSessions;
exports.rollUpGroup = rollUpGroup;
exports.orphanedStatSessionIds = orphanedStatSessionIds;
exports.rollUpGroupStats = rollUpGroupStats;
/** Synthetic group id for agents with no `groupId`. Not a real group. */
exports.UNGROUPED_ID = '__ungrouped__';
/** Display name for the synthetic bucket. */
exports.UNGROUPED_NAME = 'Ungrouped';
/** Synthetic group id for queries recorded by agents that no longer exist. */
exports.DELETED_AGENTS_ID = '__deleted__';
/** Display name for the deleted-agents bucket. */
exports.DELETED_AGENTS_NAME = 'Deleted agents';
const EMPTY_TOKENS = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costUsd: 0,
    pricedQueries: 0,
};
/** Total tokens across every bucket. Cache reads are included - they are real
 *  tokens the provider processed and priced, just cheaply. */
function totalTokens(tokens) {
    return (tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheCreationTokens);
}
/**
 * Group members by `groupId`, in the order `groups` defines. Agents whose
 * `groupId` points at a group that no longer exists fall into Ungrouped, which
 * mirrors how `useSessionCategories` renders the Left Bar - a dangling pointer
 * must never make an agent disappear from a total.
 */
function groupSessions(groups, sessions) {
    const liveIds = new Set(groups.map((g) => g.id));
    const byGroup = new Map();
    const ungrouped = [];
    for (const session of sessions) {
        const id = session.groupId;
        if (!id || !liveIds.has(id)) {
            ungrouped.push(session);
            continue;
        }
        const bucket = byGroup.get(id);
        if (bucket) {
            bucket.push(session);
        }
        else {
            byGroup.set(id, [session]);
        }
    }
    const result = groups.map((group) => ({
        group,
        sessions: byGroup.get(group.id) ?? [],
    }));
    result.push({ group: null, sessions: ungrouped });
    return result;
}
/**
 * Sum one group's slice of the aggregation.
 *
 * Every input map is keyed by Maestro session id, so this is a straight
 * accumulate over the members. Days are merged into a single sorted series
 * rather than concatenated, otherwise a group of five agents would draw five
 * overlapping sawteeth instead of one activity curve.
 */
function rollUpGroup(sessions, data) {
    const dayTotals = new Map();
    let queries = 0;
    let duration = 0;
    let userQueries = 0;
    let autoQueries = 0;
    const tokens = { ...EMPTY_TOKENS };
    const providers = new Set();
    for (const session of sessions) {
        if (session.toolType)
            providers.add(session.toolType);
        for (const day of data.bySessionByDay?.[session.id] ?? []) {
            queries += day.count;
            duration += day.duration;
            const existing = dayTotals.get(day.date);
            if (existing) {
                existing.count += day.count;
                existing.duration += day.duration;
            }
            else {
                dayTotals.set(day.date, { count: day.count, duration: day.duration });
            }
        }
        const split = data.bySessionSource?.[session.id];
        if (split) {
            userQueries += split.user;
            autoQueries += split.auto;
        }
        const usage = data.bySessionTokens?.[session.id];
        if (usage) {
            // Codex/Antigravity report cacheRead inside input; strip it here so
            // totalTokens() below counts each token once. `usage.agentType` also
            // covers deleted-agent stand-ins, which have no session.toolType.
            const agentType = usage.agentType || session.toolType;
            const cacheReadIsSubset = agentType === 'codex' || agentType === 'antigravity';
            tokens.inputTokens += cacheReadIsSubset
                ? Math.max(0, usage.inputTokens - usage.cacheReadTokens)
                : usage.inputTokens;
            tokens.outputTokens += usage.outputTokens;
            tokens.cacheReadTokens += usage.cacheReadTokens;
            tokens.cacheCreationTokens += usage.cacheCreationTokens;
            tokens.costUsd += usage.costUsd;
            tokens.pricedQueries += usage.pricedQueries;
        }
    }
    const sourceTotal = userQueries + autoQueries;
    const byDay = [...dayTotals.entries()]
        .map(([date, totals]) => ({ date, ...totals }))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return {
        queries,
        duration,
        userQueries,
        autoQueries,
        autoPercent: sourceTotal > 0 ? Math.round((autoQueries / sourceTotal) * 100) : null,
        byDay,
        tokens,
        providers: [...providers].sort(),
    };
}
/**
 * Session ids with rows in the aggregation that match no supplied agent: the
 * agents deleted since they recorded work. Sorted for a stable order.
 */
function orphanedStatSessionIds(sessions, data) {
    const live = new Set(sessions.map((s) => s.id));
    const ids = new Set();
    for (const map of [data.bySessionByDay, data.bySessionSource, data.bySessionTokens]) {
        for (const id of Object.keys(map ?? {}))
            if (!live.has(id))
                ids.add(id);
    }
    return [...ids].sort();
}
/**
 * Build one rollup per group, then the Ungrouped bucket, then (when asked for)
 * the Deleted agents bucket.
 *
 * The caller owns filtering (terminal sessions) and sorting - this returns the
 * groups in their stored order so the dashboard can match the Left Bar, and any
 * other order is a display decision.
 */
function rollUpGroupStats(groups, sessions, data, options = {}) {
    const buckets = groupSessions(groups, sessions);
    const rollups = [];
    for (const { group, sessions: members } of buckets) {
        const isUngrouped = group === null;
        if (members.length === 0) {
            if (isUngrouped ? !options.includeEmptyUngrouped : !options.includeEmptyGroups) {
                continue;
            }
        }
        rollups.push({
            groupId: group?.id ?? exports.UNGROUPED_ID,
            name: group?.name ?? exports.UNGROUPED_NAME,
            emoji: group?.emoji,
            isUngrouped,
            isDeleted: false,
            sessions: members,
            memberCount: members.length,
            ...rollUpGroup(members, data),
        });
    }
    if (options.includeDeletedAgents) {
        const orphanIds = orphanedStatSessionIds(sessions, data);
        if (orphanIds.length > 0) {
            // The rows are keyed by id alone, so the reducer runs over id-only
            // stand-ins. No provider is known for a deleted agent here.
            const standIns = orphanIds.map((id) => ({ id, name: id }));
            rollups.push({
                groupId: exports.DELETED_AGENTS_ID,
                name: exports.DELETED_AGENTS_NAME,
                isUngrouped: false,
                isDeleted: true,
                sessions: [],
                memberCount: orphanIds.length,
                ...rollUpGroup(standIns, data),
            });
        }
    }
    return rollups;
}
