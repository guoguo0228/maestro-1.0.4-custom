"use strict";
/**
 * Cue Token Accessor
 *
 * Unified, agent-agnostic token-usage lookup for Cue dashboard attribution.
 *
 * Two distinct id spaces are in play and conflating them is what made every
 * Cue token figure read zero:
 * - **Maestro agent id** - what `cue_events` / `session_lifecycle` store. Used
 *   here only to resolve `(agentType, projectPath, isRemote)` from the
 *   `session_lifecycle` stats table.
 * - **Provider session id** - Claude's `session_id` etc., the key the agents'
 *   on-disk session files (and `AgentSessionInfo.sessionId`) use. Used here to
 *   actually match token totals.
 *
 * Callers therefore pass `{ maestroSessionId, providerSessionId }` pairs and
 * get back a map keyed by **providerSessionId**. Each Cue run spawns a fresh
 * agent process (no `--resume`), so one provider session == one Cue event ==
 * one token total; the "credit-the-whole-session" model is exact, not an
 * over-count, for this caller.
 *
 * Design notes (see `AGENT-TOKEN-AUDIT.md` for the full audit):
 * - All five priority agents already aggregate token data into the uniform
 *   `AgentSessionInfo` shape via `listSessions(projectPath)`. We rely on that
 *   shape rather than hand-rolling per-agent parsers.
 * - Token attribution credits the entire session (Phase 02 Q2 decision).
 *   `sinceMs`/`untilMs` only filter which sessions are *included* in the
 *   result; included sessions report full session totals.
 * - SSH remote sessions are not supported in Phase 02 - `session_lifecycle`
 *   stores `is_remote` but not the SSH remote ID, so we cannot resolve the
 *   `SshRemoteConfig` from the stats DB alone. Remote sessions are returned
 *   with `coverage: 'partial'` and zeros, plus a warn-level log. Phase 04 may
 *   thread an SSH resolver through if remote attribution becomes a
 *   requirement.
 * - Per-`sessionId` results are cached in-memory for 30s to avoid re-reading
 *   storage when the dashboard polls multiple times in quick succession.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSessionTokenSummaries = getSessionTokenSummaries;
exports.getAgentTypesForSessions = getAgentTypesForSessions;
exports._resetCueTokenAccessorCache = _resetCueTokenAccessorCache;
const agents_1 = require("../../agents");
const stats_1 = require("../../stats");
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const LOG_CONTEXT = '[CueTokenAccessor]';
const CACHE_TTL_MS = 30 * 1000;
/**
 * Per-agent base coverage label, applied when the storage returned data.
 *
 * - `full` → all 4 token fields populated; `costUsd` present when the agent
 *   tracks cost (claude-code, opencode), otherwise absent (factory-droid).
 * - `partial` → at least one structural gap:
 *     - `codex`: `cacheCreationTokens` always 0; no `costUsd`.
 *     - `copilot-cli`: tokens only emitted at `session.shutdown`; in-flight
 *       sessions report zeros.
 *
 * Agents not in this map fall through to `unsupported`.
 */
const COVERAGE_BY_AGENT = {
    'claude-code': 'full',
    opencode: 'full',
    'factory-droid': 'full',
    codex: 'partial',
    'copilot-cli': 'partial',
};
const cache = new Map();
/**
 * Look up `(agentType, projectPath, isRemote)` for a batch of session IDs.
 * Sessions absent from `session_lifecycle` are simply missing from the
 * returned map - callers should treat that as "session doesn't exist".
 */
function lookupSessions(db, sessionIds) {
    const map = new Map();
    if (sessionIds.length === 0)
        return map;
    const placeholders = sessionIds.map(() => '?').join(', ');
    const rows = db
        .prepare(`SELECT session_id, agent_type, project_path, is_remote
			 FROM session_lifecycle
			 WHERE session_id IN (${placeholders})`)
        .all(...sessionIds);
    for (const row of rows) {
        map.set(row.session_id, row);
    }
    return map;
}
/** Parse an ISO timestamp string into ms-since-epoch. Returns 0 on failure. */
function parseTimestamp(iso) {
    if (!iso)
        return 0;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
}
function buildSummaryFromInfo(sessionId, agentType, info) {
    const baseCoverage = COVERAGE_BY_AGENT[agentType];
    return {
        sessionId,
        agentType,
        inputTokens: info.inputTokens || 0,
        outputTokens: info.outputTokens || 0,
        cacheReadTokens: info.cacheReadTokens || 0,
        cacheCreationTokens: info.cacheCreationTokens || 0,
        costUsd: typeof info.costUsd === 'number' ? info.costUsd : null,
        windowStartMs: parseTimestamp(info.timestamp),
        windowEndMs: parseTimestamp(info.modifiedAt),
        coverage: baseCoverage ?? 'unsupported',
    };
}
function buildEmptySummary(sessionId, agentType, coverage) {
    return {
        sessionId,
        agentType,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        costUsd: null,
        windowStartMs: 0,
        windowEndMs: 0,
        coverage,
    };
}
function matchesWindow(summary, opts) {
    if (!opts)
        return true;
    if (opts.sinceMs != null && summary.windowEndMs > 0 && summary.windowEndMs < opts.sinceMs) {
        return false;
    }
    if (opts.untilMs != null && summary.windowStartMs > 0 && summary.windowStartMs > opts.untilMs) {
        return false;
    }
    return true;
}
/**
 * Resolve token totals for a batch of `{ maestroSessionId, providerSessionId }`
 * lookups.
 *
 * @param lookups - Pairs of Maestro agent id (resolves agent type / project via
 *   `session_lifecycle`) and the provider session id the run produced (matches
 *   on-disk token totals). Deduped by `providerSessionId`.
 * @param opts.sinceMs - Optional window lower bound. Sessions whose
 *   `windowEndMs` falls before this are excluded from the result. Token
 *   counts on included sessions are NOT clipped - the simple model credits
 *   the full session.
 * @param opts.untilMs - Optional window upper bound. Sessions whose
 *   `windowStartMs` falls after this are excluded from the result. Same
 *   "no clipping" semantics.
 * @returns Map keyed by `providerSessionId`. Provider sessions whose Maestro
 *   agent id isn't in `session_lifecycle` are absent from the map (not zeroed).
 *   Sessions for unknown agents are present with `coverage: 'unsupported'` and
 *   zeros.
 */
async function getSessionTokenSummaries(lookups, opts) {
    const result = new Map();
    if (lookups.length === 0)
        return result;
    const now = Date.now();
    // Dedupe by providerSessionId (globally unique), remembering each one's
    // Maestro agent id so we can resolve its agent type / project below.
    const maestroByProvider = new Map();
    for (const { maestroSessionId, providerSessionId } of lookups) {
        if (!providerSessionId || !maestroSessionId)
            continue;
        if (!maestroByProvider.has(providerSessionId)) {
            maestroByProvider.set(providerSessionId, maestroSessionId);
        }
    }
    // First pass - serve from cache, collect uncached provider ids.
    const uncached = [];
    for (const providerSessionId of maestroByProvider.keys()) {
        const entry = cache.get(providerSessionId);
        if (entry && entry.expiresAt > now) {
            if (matchesWindow(entry.summary, opts)) {
                result.set(providerSessionId, entry.summary);
            }
            continue;
        }
        uncached.push(providerSessionId);
    }
    if (uncached.length === 0)
        return result;
    // Resolve agent type / project / remote flag for the uncached batch's
    // Maestro agent ids (that's what `session_lifecycle` is keyed by).
    let lifecycle;
    try {
        const db = (0, stats_1.getStatsDB)().database;
        const maestroIds = Array.from(new Set(uncached.map((p) => maestroByProvider.get(p))));
        lifecycle = lookupSessions(db, maestroIds);
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn(`Failed to look up sessions in stats DB: ${error}`, LOG_CONTEXT);
        return result;
    }
    const groups = new Map();
    for (const providerSessionId of uncached) {
        const maestroId = maestroByProvider.get(providerSessionId);
        const row = lifecycle.get(maestroId);
        if (!row) {
            // Maestro agent isn't in session_lifecycle (aged out, or stats were
            // off when it was created): "a session that doesn't exist returns
            // nothing in the map."
            continue;
        }
        // No project path: we can't call listSessions(). Treat as partial.
        if (!row.project_path) {
            const coverage = COVERAGE_BY_AGENT[row.agent_type] ? 'partial' : 'unsupported';
            const summary = buildEmptySummary(providerSessionId, row.agent_type, coverage);
            result.set(providerSessionId, summary);
            cache.set(providerSessionId, { summary, expiresAt: now + CACHE_TTL_MS });
            continue;
        }
        const isRemote = row.is_remote === 1;
        const key = `${row.agent_type}::${row.project_path}::${isRemote ? 1 : 0}`;
        let group = groups.get(key);
        if (!group) {
            group = {
                agentType: row.agent_type,
                projectPath: row.project_path,
                isRemote,
                providerSessionIds: [],
            };
            groups.set(key, group);
        }
        group.providerSessionIds.push(providerSessionId);
    }
    await Promise.all(Array.from(groups.values()).map(async (group) => {
        const baseCoverage = COVERAGE_BY_AGENT[group.agentType];
        // Unknown agent - mark unsupported.
        if (!baseCoverage) {
            for (const providerSessionId of group.providerSessionIds) {
                const summary = buildEmptySummary(providerSessionId, group.agentType, 'unsupported');
                cache.set(providerSessionId, { summary, expiresAt: now + CACHE_TTL_MS });
                if (matchesWindow(summary, opts))
                    result.set(providerSessionId, summary);
            }
            return;
        }
        // Remote session token data lives on the remote host. We don't thread
        // SSH config through here; mark partial and warn.
        if (group.isRemote) {
            logger_1.logger.warn(`Skipping token attribution for ${group.providerSessionIds.length} remote session(s) (agent=${group.agentType}, project=${group.projectPath}); SSH config is not threaded through the token accessor`, LOG_CONTEXT);
            for (const providerSessionId of group.providerSessionIds) {
                const summary = buildEmptySummary(providerSessionId, group.agentType, 'partial');
                cache.set(providerSessionId, { summary, expiresAt: now + CACHE_TTL_MS });
                if (matchesWindow(summary, opts))
                    result.set(providerSessionId, summary);
            }
            return;
        }
        const storage = (0, agents_1.getSessionStorage)(group.agentType);
        if (!storage) {
            // Defensive: agent in COVERAGE_BY_AGENT but no storage registered.
            logger_1.logger.warn(`No session storage registered for agent ${group.agentType}; returning unsupported summaries`, LOG_CONTEXT);
            for (const providerSessionId of group.providerSessionIds) {
                const summary = buildEmptySummary(providerSessionId, group.agentType, 'unsupported');
                cache.set(providerSessionId, { summary, expiresAt: now + CACHE_TTL_MS });
                if (matchesWindow(summary, opts))
                    result.set(providerSessionId, summary);
            }
            return;
        }
        let sessions = [];
        try {
            sessions = await storage.listSessions(group.projectPath);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to list ${group.agentType} sessions for ${group.projectPath}: ${error}`, LOG_CONTEXT);
        }
        const byId = new Map();
        for (const session of sessions)
            byId.set(session.sessionId, session);
        for (const providerSessionId of group.providerSessionIds) {
            const info = byId.get(providerSessionId);
            const summary = info
                ? buildSummaryFromInfo(providerSessionId, group.agentType, info)
                : buildEmptySummary(providerSessionId, group.agentType, 'partial');
            cache.set(providerSessionId, { summary, expiresAt: now + CACHE_TTL_MS });
            if (matchesWindow(summary, opts))
                result.set(providerSessionId, summary);
        }
    }));
    return result;
}
/**
 * Resolve `agentType` for a batch of Maestro agent ids from `session_lifecycle`.
 *
 * Kept separate from token resolution because agent type is keyed by the
 * Maestro agent id (what `cue_events` stores) and is available even for events
 * that never recorded a provider session id - so the dashboard can still label
 * a run's agent when its token total is unknown. Maestro agent ids absent from
 * `session_lifecycle` are simply missing from the returned map.
 */
function getAgentTypesForSessions(maestroSessionIds) {
    const result = new Map();
    const unique = Array.from(new Set(maestroSessionIds.filter(Boolean)));
    if (unique.length === 0)
        return result;
    try {
        const db = (0, stats_1.getStatsDB)().database;
        const rows = lookupSessions(db, unique);
        for (const [maestroId, row] of rows) {
            if (row.agent_type)
                result.set(maestroId, row.agent_type);
        }
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn(`Failed to resolve agent types from stats DB: ${error}`, LOG_CONTEXT);
    }
    return result;
}
/**
 * Clear the in-memory token-summary cache. Intended for tests and explicit
 * invalidation flows; production callers should rely on the 30s TTL.
 */
function _resetCueTokenAccessorCache() {
    cache.clear();
}
