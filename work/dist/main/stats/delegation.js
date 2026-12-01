"use strict";
/**
 * Delegation queries - the `query_events` half of the interactive vs
 * autonomous split.
 *
 * `bySource` in the main aggregation counts turns but not their duration, and
 * the dashboard used to estimate the per-source time by prorating the global
 * total by turn count. That understates delegation badly: an Auto Run turn runs
 * far longer than a typed one, so a day that was mostly unattended reported as
 * mostly interactive. These queries sum the real durations instead.
 *
 * The Cue half lives in `cue-db.ts`; the IPC handler merges the two.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getQuerySourceTotals = getQuerySourceTotals;
exports.getQuerySourceByDay = getQuerySourceByDay;
const utils_1 = require("./utils");
function emptySlices() {
    return {
        interactive: { count: 0, durationMs: 0 },
        autoRun: { count: 0, durationMs: 0 },
    };
}
/**
 * Turn counts and summed durations grouped by source, for the given range.
 *
 * `range` defaults to every retained row, which is what the lifetime
 * delegation score is computed from.
 */
function getQuerySourceTotals(db, range = 'all') {
    const perfStart = utils_1.perfMetrics.start();
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const rows = db
        .prepare(`
      SELECT source,
             COUNT(*) as count,
             COALESCE(SUM(duration), 0) as duration
      FROM query_events
      WHERE start_time >= ?
      GROUP BY source
    `)
        .all(startTime);
    const totals = emptySlices();
    for (const row of rows) {
        // Anything that isn't the literal 'auto' is a turn a human waited on.
        // Rows are written by our own recorder, so this only guards against a
        // value from a future build, which should read as interactive rather
        // than silently inflating the delegated share.
        const slice = row.source === 'auto' ? totals.autoRun : totals.interactive;
        slice.count += row.count;
        slice.durationMs += row.duration;
    }
    utils_1.perfMetrics.end(perfStart, 'delegation:querySourceTotals');
    return totals;
}
/**
 * Per-local-day interactive / Auto Run split for the given range. Days with no
 * queries are omitted; the renderer zero-fills so the axis stays calendar-true.
 */
function getQuerySourceByDay(db, range = 'all') {
    const perfStart = utils_1.perfMetrics.start();
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const rows = db
        .prepare(`
      SELECT date(start_time / 1000, 'unixepoch', 'localtime') as date,
             source,
             COUNT(*) as count,
             COALESCE(SUM(duration), 0) as duration
      FROM query_events
      WHERE start_time >= ?
      GROUP BY date(start_time / 1000, 'unixepoch', 'localtime'), source
      ORDER BY date ASC
    `)
        .all(startTime);
    const byDate = new Map();
    for (const row of rows) {
        let day = byDate.get(row.date);
        if (!day) {
            day = { date: row.date, ...emptySlices() };
            byDate.set(row.date, day);
        }
        const slice = row.source === 'auto' ? day.autoRun : day.interactive;
        slice.count += row.count;
        slice.durationMs += row.duration;
    }
    utils_1.perfMetrics.end(perfStart, 'delegation:querySourceByDay', { dayCount: byDate.size });
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}
