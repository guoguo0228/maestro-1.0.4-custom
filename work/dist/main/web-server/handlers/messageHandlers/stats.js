"use strict";
/**
 * Stats domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles:
 * get_stats_aggregation, get_token_usage, get_stats_indexing, stats_query, get_achievements,
 * generate_director_notes_synopsis.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleGetStatsAggregation = handleGetStatsAggregation;
exports.handleGetTokenUsage = handleGetTokenUsage;
exports.handleGetStatsIndexing = handleGetStatsIndexing;
exports.handleStatsQuery = handleStatsQuery;
exports.handleGetAchievements = handleGetAchievements;
exports.handleGenerateDirectorNotesSynopsis = handleGenerateDirectorNotesSynopsis;
const singleton_1 = require("../../../stats/singleton");
const readonly_query_1 = require("../../../stats/readonly-query");
const tokenUsage_1 = require("../../../../shared/tokenUsage");
const token_usage_accessor_1 = require("../../../stats/token-usage/token-usage-accessor");
const stats_indexing_1 = require("../../../stats/stats-indexing");
/**
 * Handle get_stats_aggregation message - return the Usage Dashboard's
 * aggregated stats (query counts, durations, per-agent/day/hour breakdowns)
 * for a time range. Reads the main-process stats singleton directly.
 */
function handleGetStatsAggregation(ctx, client, message) {
    const range = message.range || 'week';
    const validRanges = new Set(['day', 'week', 'month', 'quarter', 'year', 'all']);
    if (!validRanges.has(range)) {
        ctx.sendError(client, 'Invalid range. Must be one of: day, week, month, quarter, year, all');
        return;
    }
    try {
        const data = (0, singleton_1.getStatsDB)().getAggregatedStats(range);
        ctx.send(client, {
            type: 'stats_aggregation',
            data,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    }
    catch (error) {
        ctx.sendError(client, `Failed to get stats aggregation: ${error instanceof Error ? error.message : String(error)}`);
    }
}
/**
 * Handle get_token_usage message - the Usage Dashboard's Tokens payload (totals,
 * breakdowns, and per-call token speed) for a time range, read from the
 * agents' transcripts by the same accessor the Tokens tab uses.
 */
function handleGetTokenUsage(ctx, client, message) {
    const range = message.range || 'week';
    const validRanges = new Set(['day', 'week', 'month', 'quarter', 'year', 'all']);
    if (!validRanges.has(range)) {
        ctx.sendError(client, 'Invalid range. Must be one of: day, week, month, quarter, year, all');
        return;
    }
    (0, token_usage_accessor_1.getTokenUsageAggregate)((0, tokenUsage_1.tokenUsageQueryForRange)(range), message.force === true)
        .then((data) => {
        ctx.send(client, {
            type: 'token_usage',
            data,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get token usage: ${error instanceof Error ? error.message : String(error)}`);
    });
}
/**
 * Handle get_stats_indexing message - the progress of the long transcript
 * scans behind the usage caches (`maestro-cli stats-indexing`). State lives in
 * the main process, so this answers with no renderer round trip.
 */
function handleGetStatsIndexing(ctx, client, message) {
    ctx.send(client, {
        type: 'stats_indexing',
        data: (0, stats_indexing_1.getStatsIndexingState)(),
        requestId: message.requestId,
        timestamp: Date.now(),
    });
}
/**
 * Handle stats_query message - run a single read-only SQL statement against
 * the stats database and return the rows. Read-only enforcement lives in
 * runReadonlyStatsQuery (dedicated readonly connection + single-statement +
 * stmt.readonly assertion).
 */
function handleStatsQuery(ctx, client, message) {
    const sql = message.sql;
    const params = Array.isArray(message.params) ? message.params : [];
    if (!sql || typeof sql !== 'string') {
        ctx.sendError(client, 'Missing required "sql" string for stats_query');
        return;
    }
    try {
        const result = (0, readonly_query_1.runReadonlyStatsQuery)(sql, params);
        ctx.send(client, {
            type: 'stats_query_result',
            columns: result.columns,
            rows: result.rows,
            rowCount: result.rowCount,
            truncated: result.truncated,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    }
    catch (error) {
        ctx.sendError(client, `Stats query failed: ${error instanceof Error ? error.message : String(error)}`);
    }
}
/**
 * Handle get_achievements message - fetch achievement data
 */
function handleGetAchievements(ctx, client, message) {
    if (!ctx.callbacks.getAchievements) {
        ctx.sendError(client, 'Achievements not available');
        return;
    }
    ctx.callbacks
        .getAchievements()
        .then((achievements) => {
        ctx.send(client, {
            type: 'achievements',
            achievements,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get achievements: ${error.message}`);
    });
}
/**
 * Handle generate_director_notes_synopsis - generate AI synopsis via batch-mode agent
 */
function handleGenerateDirectorNotesSynopsis(ctx, client, message) {
    if (!ctx.callbacks.generateDirectorNotesSynopsis) {
        ctx.send(client, {
            type: 'generate_director_notes_synopsis_result',
            success: false,
            error: "Director's Notes synopsis generation not available",
            requestId: message.requestId,
        });
        return;
    }
    const lookbackDays = message.lookbackDays || 7;
    const provider = message.provider || 'claude-code';
    ctx.callbacks
        .generateDirectorNotesSynopsis(lookbackDays, provider)
        .then((result) => {
        ctx.send(client, {
            type: 'generate_director_notes_synopsis_result',
            ...result,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.send(client, {
            type: 'generate_director_notes_synopsis_result',
            success: false,
            error: `Synopsis generation failed: ${error.message}`,
            requestId: message.requestId,
        });
    });
}
