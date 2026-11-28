"use strict";
/**
 * How many agents existed on each day of a Usage Dashboard range.
 *
 * Rebuilt from two sources, because neither alone covers the fleet:
 *
 * - The LIVE agent list. Every agent still in the Left Bar carries its own
 *   `createdAt`, including agents created before `session_lifecycle` existed or
 *   by a path that did not record a creation row.
 * - The `session_lifecycle` table. It is the only record of an agent that was
 *   deleted: its creation and closure timestamps. Stats rows are never pruned,
 *   so a deleted agent is missing here only when it was created before the
 *   table existed, or by a creation path that never recorded a row.
 *
 * An agent counts on day D when it existed at the END of D (created before the
 * next local midnight, not yet deleted then). Today's point is therefore the
 * live agent count. A lifecycle row with no closure whose agent is gone is
 * dropped: there is no way to know when it stopped existing, and guessing
 * "still here" would inflate every later day.
 *
 * Terminals are not agents anywhere in the dashboard, so both sources skip them.
 *
 * Pure and electron-free so the renderer and the CLI share it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildAgentLifespans = buildAgentLifespans;
exports.agentCountByDay = agentCountByDay;
exports.buildAgentCountTimeline = buildAgentCountTimeline;
const localDay_1 = require("./localDay");
const statsTimeRange_1 = require("./statsTimeRange");
const TERMINAL = 'terminal';
function isValidTimestamp(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}
/**
 * One lifespan per agent. A live agent's own `createdAt` wins; its lifecycle
 * row fills in when the agent has none. An agent with neither is treated as
 * having always existed (`createdAt: 0`), which is the only reading that keeps
 * today's point equal to the live count.
 */
function buildAgentLifespans(liveAgents, lifecycle) {
    // Earliest creation and latest closure per id: a re-recorded agent keeps
    // the span it really had.
    const rows = new Map();
    for (const row of lifecycle) {
        if (row.agentType === TERMINAL || !isValidTimestamp(row.createdAt))
            continue;
        const closedAt = isValidTimestamp(row.closedAt) ? row.closedAt : null;
        const prev = rows.get(row.sessionId);
        rows.set(row.sessionId, {
            createdAt: prev ? Math.min(prev.createdAt, row.createdAt) : row.createdAt,
            closedAt: Math.max(closedAt ?? 0, prev?.closedAt ?? 0) || null,
        });
    }
    const spans = [];
    const liveIds = new Set();
    for (const agent of liveAgents) {
        if (agent.toolType === TERMINAL)
            continue;
        liveIds.add(agent.id);
        const createdAt = isValidTimestamp(agent.createdAt)
            ? agent.createdAt
            : (rows.get(agent.id)?.createdAt ?? 0);
        spans.push({ id: agent.id, createdAt, closedAt: null });
    }
    for (const [id, row] of rows) {
        if (liveIds.has(id) || row.closedAt === null)
            continue;
        spans.push({ id, createdAt: row.createdAt, closedAt: row.closedAt });
    }
    return spans;
}
/** Local midnight (ms) that ends `ymd`. */
function endOfLocalDay(ymd) {
    return (0, localDay_1.parseLocalYmd)((0, localDay_1.addLocalDays)(ymd, 1))?.getTime() ?? Number.POSITIVE_INFINITY;
}
/**
 * Agent count at the end of every day from `startYmd` to `endYmd` inclusive.
 * One sweep over sorted creation (+1) and deletion (-1) events, so a multi-year
 * range costs the same per day as a week.
 */
function agentCountByDay(spans, startYmd, endYmd) {
    if (startYmd > endYmd)
        return [];
    const events = [];
    for (const span of spans) {
        events.push([span.createdAt, 1]);
        if (span.closedAt !== null)
            events.push([span.closedAt, -1]);
    }
    events.sort((a, b) => a[0] - b[0]);
    const points = [];
    let count = 0;
    let next = 0;
    for (let day = startYmd; day <= endYmd; day = (0, localDay_1.addLocalDays)(day, 1)) {
        const boundary = endOfLocalDay(day);
        while (next < events.length && events[next][0] < boundary) {
            count += events[next][1];
            next++;
        }
        points.push({ date: day, count });
    }
    return points;
}
/**
 * The agent-count series for one dashboard range, plus how many agents were
 * created and deleted inside it. All-time starts on the day of the earliest
 * known creation.
 */
function buildAgentCountTimeline(spans, range, now = Date.now()) {
    let rangeStart = (0, statsTimeRange_1.getTimeRangeStart)(range, now);
    if (rangeStart === 0) {
        const known = spans.map((s) => s.createdAt).filter((t) => t > 0);
        rangeStart = known.length > 0 ? Math.min(...known) : now;
    }
    let created = 0;
    let removed = 0;
    for (const span of spans) {
        if (span.createdAt >= rangeStart && span.createdAt <= now)
            created++;
        if (span.closedAt !== null && span.closedAt >= rangeStart && span.closedAt <= now)
            removed++;
    }
    return {
        points: agentCountByDay(spans, (0, localDay_1.toLocalYmd)(rangeStart), (0, localDay_1.toLocalYmd)(now)),
        created,
        removed,
    };
}
