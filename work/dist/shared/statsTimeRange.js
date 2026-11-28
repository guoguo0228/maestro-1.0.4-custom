"use strict";
/**
 * Where a Usage Dashboard time range starts.
 *
 * One definition for the stats database (which filters rows with it) and the
 * renderer (which draws day axes from it), so a chart's first day is the same
 * boundary the query that fed it used.
 *
 * Pure and electron-free so the main process, the renderer, and the CLI share it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STATS_RANGE_DAYS = void 0;
exports.getTimeRangeStart = getTimeRangeStart;
exports.usageReadWindow = usageReadWindow;
const localDay_1 = require("./localDay");
/**
 * How many calendar days each bounded range covers, today included. The one
 * table every range reads.
 */
exports.STATS_RANGE_DAYS = {
    day: 1,
    week: 7,
    month: 30,
    quarter: 90,
    year: 365,
};
/**
 * Timestamp (ms) where `range` starts; `0` for all time.
 *
 * Calendar-aligned: local midnight N-1 days before today, so "Last 7 days" is
 * exactly seven whole local days (today included) and every per-day chart's
 * first bucket is a full day. A rolling `now - N*24h` start made the first
 * bucket a partial day and gave a week eight buckets.
 */
function getTimeRangeStart(range, now = Date.now()) {
    if (range === 'all')
        return 0;
    const days = exports.STATS_RANGE_DAYS[range];
    // Unknown range from an untyped caller (an old IPC payload): all time.
    if (days === undefined)
        return 0;
    const today = (0, localDay_1.toLocalYmd)(now);
    return (0, localDay_1.parseLocalYmd)((0, localDay_1.addLocalDays)(today, -(days - 1)))?.getTime() ?? (0, localDay_1.startOfLocalDay)(now);
}
/**
 * The window for `range` ending today. A bounded range starts on its own first
 * day; All Time starts on the earliest day the data knows about (`earliestYmd`),
 * or today when there is none.
 */
function usageReadWindow(range, earliestYmd, now = Date.now()) {
    const endYmd = (0, localDay_1.toLocalYmd)(now);
    if (range !== 'all')
        return { startYmd: (0, localDay_1.toLocalYmd)(getTimeRangeStart(range, now)), endYmd };
    const startYmd = earliestYmd && earliestYmd < endYmd ? earliestYmd : endYmd;
    return { startYmd, endYmd };
}
