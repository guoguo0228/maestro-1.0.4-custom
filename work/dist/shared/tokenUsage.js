"use strict";
/**
 * Token-usage shapes for the Cost & Tokens dashboard.
 *
 * These sit in `shared/` so the Electron main process (which reads each agent's
 * on-disk session transcripts and does the aggregation) and the renderer (which
 * renders the charts) speak the same vocabulary. No Electron imports here.
 *
 * Ground truth is each agent's own session storage, not the stats SQLite DB:
 * every storage already parses its transcript into per-session token totals, and
 * three of the five (claude, opencode, copilot) additionally know the model id
 * behind every usage record. The types below carry that per-model split all the
 * way to the UI. Cost math reuses `modelPricing.ts` (provider-reported cost when
 * present, rate-table estimate otherwise - flagged via `costEstimated`).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_ACCOUNT_KEY = void 0;
exports.tokenUsageQueryForRange = tokenUsageQueryForRange;
const statsTimeRange_1 = require("./statsTimeRange");
/** Account key for agents with no multi-account concept (everything but Claude today). */
exports.DEFAULT_ACCOUNT_KEY = 'default';
/**
 * The token-usage query for a dashboard time range. One definition so the
 * Tokens tab, the Overview speed cards, the chart Tokens modes, and
 * `maestro-cli stats-tokens` all read the same window. The window is
 * calendar-aligned (`getTimeRangeStart`), and the granularity is left to the
 * accessor so All Time is sliced by the history it actually has.
 */
function tokenUsageQueryForRange(range, nowMs = Date.now()) {
    if (range === 'all')
        return {};
    return { sinceMs: (0, statsTimeRange_1.getTimeRangeStart)(range, nowMs) };
}
