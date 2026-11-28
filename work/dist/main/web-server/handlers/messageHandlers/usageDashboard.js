"use strict";
/**
 * Usage Dashboard reads and export over the WebSocket bridge, behind the
 * `maestro-cli stats-*` verbs.
 *
 * Handles: get_delegation_stats, get_cue_stats, get_plan_usage,
 * get_agent_count_stats, get_activity_stats, stats_export.
 *
 * Every handler calls the same main-process function the dashboard's IPC
 * handler does (`src/main/stats/usage-dashboard-reads.ts`,
 * `src/main/stats/usage-export.ts`), so the CLI and the panels cannot disagree.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleGetDelegationStats = handleGetDelegationStats;
exports.handleGetCueStats = handleGetCueStats;
exports.handleGetPlanUsage = handleGetPlanUsage;
exports.handleGetAgentCountStats = handleGetAgentCountStats;
exports.handleGetActivityStats = handleGetActivityStats;
exports.handleStatsExport = handleStatsExport;
const electron_1 = require("electron");
const getters_1 = require("../../../stores/getters");
const usage_dashboard_reads_1 = require("../../../stats/usage-dashboard-reads");
const usage_export_1 = require("../../../stats/usage-export");
const VALID_RANGES = new Set(['day', 'week', 'month', 'quarter', 'year', 'all']);
/** The message's range (default week), or null after reporting an invalid one. */
function readRange(ctx, client, message) {
    const range = message.range || 'week';
    if (!VALID_RANGES.has(range)) {
        fail(ctx, client, message, 'Invalid range. Must be one of: day, week, month, quarter, year, all');
        return null;
    }
    return range;
}
/** An error frame carrying the request id, so the CLI fails fast instead of timing out. */
function fail(ctx, client, message, text) {
    ctx.sendError(client, text, { requestId: message.requestId });
}
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
function reply(ctx, client, message, type, data) {
    ctx.send(client, { type, data, requestId: message.requestId, timestamp: Date.now() });
}
/** get_delegation_stats - interactive vs Auto Run vs Cue, totals and by day. */
function handleGetDelegationStats(ctx, client, message) {
    const range = readRange(ctx, client, message);
    if (!range)
        return;
    try {
        reply(ctx, client, message, 'delegation_stats', (0, usage_dashboard_reads_1.getDelegationStats)(range));
    }
    catch (error) {
        fail(ctx, client, message, `Failed to get delegation stats: ${errorText(error)}`);
    }
}
/** get_cue_stats - the Cue tab's statistics for a range. */
function handleGetCueStats(ctx, client, message) {
    const range = readRange(ctx, client, message);
    if (!range)
        return;
    const excludeTriggerTypes = Array.isArray(message.excludeTriggerTypes)
        ? message.excludeTriggerTypes.filter((t) => typeof t === 'string' && t.length > 0)
        : [];
    (0, usage_dashboard_reads_1.getUsageDashboardCueStats)(range, (0, getters_1.getSettingsStore)(), { excludeTriggerTypes })
        .then((data) => {
        if (!data) {
            fail(ctx, client, message, 'Cue statistics are off: turn on the Usage Dashboard and Maestro Cue Encore Features');
            return;
        }
        reply(ctx, client, message, 'cue_stats', data);
    })
        .catch((error) => {
        fail(ctx, client, message, `Failed to get Cue stats: ${errorText(error)}`);
    });
}
/** get_plan_usage - the cached Anthropic / OpenAI plan usage per account. */
function handleGetPlanUsage(ctx, client, message) {
    (0, usage_dashboard_reads_1.getPlanUsageReport)()
        .then((data) => reply(ctx, client, message, 'plan_usage', data))
        .catch((error) => {
        fail(ctx, client, message, `Failed to get plan usage: ${errorText(error)}`);
    });
}
/** get_agent_count_stats - Agents Over Time for a range. */
function handleGetAgentCountStats(ctx, client, message) {
    const range = readRange(ctx, client, message);
    if (!range)
        return;
    try {
        reply(ctx, client, message, 'agent_count_stats', (0, usage_dashboard_reads_1.getAgentCountStats)(range));
    }
    catch (error) {
        fail(ctx, client, message, `Failed to get agent count: ${errorText(error)}`);
    }
}
/** get_activity_stats - Auto Run, wizard, resilience and shortcut daily counts. */
function handleGetActivityStats(ctx, client, message) {
    const range = readRange(ctx, client, message);
    if (!range)
        return;
    try {
        reply(ctx, client, message, 'activity_stats', (0, usage_dashboard_reads_1.getUsageActivityStats)(range));
    }
    catch (error) {
        fail(ctx, client, message, `Failed to get activity stats: ${errorText(error)}`);
    }
}
/** stats_export - write the dashboard export to an absolute path. */
function handleStatsExport(ctx, client, message) {
    const range = readRange(ctx, client, message);
    if (!range)
        return;
    const format = message.format;
    const filePath = message.path;
    (0, usage_export_1.exportUsageData)({
        range,
        format,
        filePath,
        settingsStore: (0, getters_1.getSettingsStore)(),
        appVersion: electron_1.app.getVersion(),
    })
        .then((data) => reply(ctx, client, message, 'stats_export_result', data))
        .catch((error) => {
        fail(ctx, client, message, `Export failed: ${errorText(error)}`);
    });
}
