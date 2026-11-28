"use strict";
/**
 * Cue Stats IPC Handlers
 *
 * Exposes the Phase 03 aggregation query (`getCueStatsAggregation`) to the
 * renderer over a single IPC channel. Mirrors the structure of `stats.ts` -
 * thin transport that delegates to domain code.
 *
 * Gated at the handler on BOTH Encore flags (`encoreFeatures.usageStats` AND
 * `encoreFeatures.maestroCue`). The dashboard fuses Cue lineage with token
 * data, so disabling either feature must hide it. Failure mode is throwing
 * `'CueStatsDisabled'` rather than returning an empty payload - the renderer
 * needs to distinguish "feature off" from "no data in window".
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCueStatsHandlers = registerCueStatsHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const cue_stats_query_1 = require("../../cue/stats/cue-stats-query");
const cue_db_1 = require("../../cue/cue-db");
const encoreFeatureDefaults_1 = require("../../../shared/encoreFeatureDefaults");
const LOG_CONTEXT = '[CueStats]';
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Build a `subscriptionName → pipelineName` lookup from the engine's current
 * graph data. Subscriptions without a `pipeline_name` field are skipped - they
 * legitimately don't belong to a pipeline. When the engine isn't available
 * (or has no sessions registered yet), returns an empty map.
 */
function buildSubscriptionToPipelineMap(getCueEngine) {
    const result = new Map();
    const engine = getCueEngine?.();
    if (!engine)
        return result;
    let graph;
    try {
        graph = engine.getGraphData();
    }
    catch {
        // Engine isn't started or threw while reading config. The query falls
        // back to the persisted `pipeline_id` column, so an empty map is fine.
        return result;
    }
    for (const session of graph) {
        for (const sub of session.subscriptions) {
            const pipeline = typeof sub.pipeline_name === 'string' && sub.pipeline_name.length > 0
                ? sub.pipeline_name
                : null;
            if (pipeline)
                result.set(sub.name, pipeline);
        }
    }
    return result;
}
/**
 * Returns true only when BOTH `encoreFeatures.usageStats` and
 * `encoreFeatures.maestroCue` are enabled (their default, unless the user
 * turned one off). Reads on every call so
 * the renderer sees toggle changes without an app restart.
 */
function isCueStatsEnabled(settingsStore) {
    const ef = (0, encoreFeatureDefaults_1.resolveEncoreFeatures)(settingsStore.get('encoreFeatures'));
    return ef.usageStats && ef.maestroCue;
}
/**
 * Register the Cue Stats IPC handler.
 */
function registerCueStatsHandlers(deps) {
    const { settingsStore, getCueEngine } = deps;
    // Run the disabled-flag gate OUTSIDE withIpcErrorLogging so the
    // `CueStatsDisabled` sentinel isn't treated as an unexpected IPC error and
    // doesn't pollute Sentry/log output for what is the renderer's expected
    // recovery path. Real errors from the aggregation query stay wrapped.
    const wrappedAggregation = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAggregation'), async (range, excludeTriggerTypes) => {
        const subscriptionToPipeline = buildSubscriptionToPipelineMap(getCueEngine);
        return (0, cue_stats_query_1.getCueStatsAggregation)(range, { subscriptionToPipeline, excludeTriggerTypes });
    });
    electron_1.ipcMain.handle('cue-stats:get-aggregation', async (event, range, excludeTriggerTypes) => {
        if (!isCueStatsEnabled(settingsStore)) {
            throw new Error('CueStatsDisabled');
        }
        // The filter arrives from the renderer, so narrow it here rather than
        // trusting the wire shape - a stray value would otherwise reach the
        // query's Set and silently exclude nothing (or everything).
        const excluded = Array.isArray(excludeTriggerTypes)
            ? excludeTriggerTypes.filter((t) => typeof t === 'string' && t.length > 0)
            : [];
        return wrappedAggregation(event, range, excluded);
    });
    // Runs, run time and tokens only, for the Overview's source chart. Same
    // gate and sentinel as the full aggregation.
    const wrappedSourceTotals = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getSourceTotals'), async (range) => (0, cue_stats_query_1.getCueStatsSourceTotals)(range));
    electron_1.ipcMain.handle('cue-stats:get-source-totals', async (event, range) => {
        if (!isCueStatsEnabled(settingsStore)) {
            throw new Error('CueStatsDisabled');
        }
        return wrappedSourceTotals(event, range);
    });
    // Deliberately NOT behind `isCueStatsEnabled`: this feeds the one-time
    // `cueTimeMs` backfill, which reads durations the Cue engine already
    // credited toward the Conductor level. That credit accrues regardless of the
    // usageStats dashboard flag, so gating the read would leave users who never
    // turned that flag on with a permanently blank Cue subtotal.
    electron_1.ipcMain.handle('cue-stats:get-historical-conductor-credit', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getHistoricalConductorCredit'), async () => (0, cue_db_1.getHistoricalConductorCreditMs)()));
}
