"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isFinishedAutoRun = isFinishedAutoRun;
exports.isDocumentAutoRun = isDocumentAutoRun;
exports.groupSessionsByDate = groupSessionsByDate;
exports.computeAutoRunMetrics = computeAutoRunMetrics;
exports.getAutoRunChartMax = getAutoRunChartMax;
const goalRunLabel_1 = require("./goalDriven/goalRunLabel");
const localDay_1 = require("./localDay");
const daySeries_1 = require("./daySeries");
const statsTimeRange_1 = require("./statsTimeRange");
/** A run that recorded its end (`endAutoRun` writes a duration). */
function isFinishedAutoRun(session) {
    return session.duration > 0;
}
/** A checkbox-document run (not a goal run). */
function isDocumentAutoRun(session) {
    return !(0, goalRunLabel_1.isGoalRunDocument)(session.documentPath);
}
/**
 * Ticked vs total checkboxes per local day, over the range's whole window
 * (zero-filled), from finished document runs only.
 */
function groupSessionsByDate(sessions, timeRange, now = Date.now()) {
    const grouped = new Map();
    let earliest = null;
    for (const session of sessions) {
        const date = (0, localDay_1.toLocalYmd)(session.startTime);
        if (earliest === null || date < earliest)
            earliest = date;
        if (!isFinishedAutoRun(session) || !isDocumentAutoRun(session))
            continue;
        const day = grouped.get(date) ?? { date, count: 0, successCount: 0 };
        day.count += session.tasksTotal ?? 0;
        day.successCount += session.tasksCompleted ?? 0;
        grouped.set(date, day);
    }
    if (sessions.length === 0)
        return [];
    const window = (0, statsTimeRange_1.usageReadWindow)(timeRange, earliest, now);
    return (0, daySeries_1.fillDaySeries)([...grouped.values()], window.startYmd, window.endYmd, (date) => ({
        date,
        count: 0,
        successCount: 0,
    }));
}
function computeAutoRunMetrics(sessions) {
    const finished = sessions.filter(isFinishedAutoRun);
    const finishedDocs = finished.filter(isDocumentAutoRun);
    const goalRuns = sessions.filter((s) => !isDocumentAutoRun(s)).length;
    const totalTasksCompleted = finishedDocs.reduce((sum, s) => sum + (s.tasksCompleted ?? 0), 0);
    const totalTasksAttempted = finishedDocs.reduce((sum, s) => sum + (s.tasksTotal ?? 0), 0);
    const finishedDuration = finished.reduce((sum, s) => sum + s.duration, 0);
    const finishedDocDuration = finishedDocs.reduce((sum, s) => sum + s.duration, 0);
    return {
        totalRuns: sessions.length,
        finishedRuns: finished.length,
        unfinishedRuns: sessions.length - finished.length,
        goalRuns,
        totalTasksCompleted,
        totalTasksAttempted,
        avgTasksPerRun: finishedDocs.length > 0 ? (totalTasksCompleted / finishedDocs.length).toFixed(1) : '0',
        // Main stores tasks_total >= tasks_completed for every finished run, so
        // this cannot pass 100; the clamp covers rows written before that rule.
        successRate: totalTasksAttempted > 0
            ? Math.min(100, Math.round((totalTasksCompleted / totalTasksAttempted) * 100))
            : 0,
        avgRunDuration: finished.length > 0 ? finishedDuration / finished.length : 0,
        avgTimePerTask: totalTasksCompleted > 0 ? finishedDocDuration / totalTasksCompleted : 0,
    };
}
function getAutoRunChartMax(tasksByDate) {
    if (tasksByDate.length === 0)
        return 0;
    return Math.max(...tasksByDate.map((day) => Math.max(day.successCount, day.count)));
}
