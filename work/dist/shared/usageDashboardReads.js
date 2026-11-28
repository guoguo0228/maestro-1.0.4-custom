"use strict";
/**
 * Payload shapes for the Usage Dashboard reads `maestro-cli` reaches over the
 * WebSocket bridge (`stats-delegation`, `stats-activity`, `stats-agents`,
 * `stats-plan-usage`), plus the pure builders behind them.
 *
 * The main process fills these from the same stores and queries the dashboard
 * panels read (`src/main/stats/usage-dashboard-reads.ts`). They live here,
 * electron-free, because the CLI bundle types its responses against them and
 * cannot import main-process modules.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.usageReadWindow = void 0;
exports.fillDelegationDays = fillDelegationDays;
exports.buildUsageActivityStats = buildUsageActivityStats;
const daySeries_1 = require("./daySeries");
const autoRunMetrics_1 = require("./autoRunMetrics");
const localDay_1 = require("./localDay");
const statsTimeRange_1 = require("./statsTimeRange");
Object.defineProperty(exports, "usageReadWindow", { enumerable: true, get: function () { return statsTimeRange_1.usageReadWindow; } });
function emptyDelegationDay(date) {
    return {
        date,
        interactive: { count: 0, durationMs: 0 },
        autoRun: { count: 0, durationMs: 0 },
        cue: { count: 0, durationMs: 0 },
    };
}
/** Gap-fill the sparse by-day rows main returns over the range's window. */
function fillDelegationDays(days, range, now = Date.now()) {
    const window = (0, statsTimeRange_1.usageReadWindow)(range, days[0]?.date ?? null, now);
    return {
        window,
        byDay: (0, daySeries_1.fillDaySeries)(days, window.startYmd, window.endYmd, emptyDelegationDay),
    };
}
function emptyActivityDay(date) {
    return {
        date,
        autoRuns: 0,
        autoRunTasksCompleted: 0,
        wizardRuns: 0,
        resilienceEvents: 0,
        shortcutPresses: 0,
    };
}
/**
 * Daily counts and range totals for the Auto Run, wizard, resilience and
 * shortcut panels, from the rows those panels read. Each row lands on the local
 * day of its own timestamp: an Auto Run or wizard run on the day it started, an
 * outage on the day it resolved (the moment it was recorded).
 */
function buildUsageActivityStats(input) {
    const now = input.now ?? Date.now();
    const days = new Map();
    const dayFor = (ms) => {
        const date = (0, localDay_1.toLocalYmd)(ms);
        let day = days.get(date);
        if (!day) {
            day = emptyActivityDay(date);
            days.set(date, day);
        }
        return day;
    };
    // Run and task totals come from the Auto Run tab's own rules (goal runs and
    // unfinished runs stay out of task math), so the CLI cannot disagree with it.
    const autoRun = (0, autoRunMetrics_1.computeAutoRunMetrics)([...input.autoRunSessions]);
    const totals = {
        autoRuns: autoRun.totalRuns,
        autoRunGoalRuns: autoRun.goalRuns,
        autoRunUnfinished: autoRun.unfinishedRuns,
        autoRunDurationMs: autoRun.avgRunDuration * autoRun.finishedRuns,
        autoRunTasksTotal: autoRun.totalTasksAttempted,
        autoRunTasksCompleted: autoRun.totalTasksCompleted,
        autoRunSuccessRate: autoRun.successRate,
        wizardRuns: 0,
        wizardRunsGenerated: 0,
        wizardDocuments: 0,
        wizardTasks: 0,
        wizardActiveMs: 0,
        resilienceEvents: 0,
        resilienceRecovered: 0,
        resilienceRetries: 0,
        shortcutPresses: input.shortcutTotal,
    };
    for (const run of input.autoRunSessions) {
        const day = dayFor(run.startTime);
        day.autoRuns++;
        if ((0, autoRunMetrics_1.isFinishedAutoRun)(run) && (0, autoRunMetrics_1.isDocumentAutoRun)(run)) {
            day.autoRunTasksCompleted += run.tasksCompleted ?? 0;
        }
    }
    for (const run of input.wizardRuns) {
        dayFor(run.startedAt).wizardRuns++;
        totals.wizardRuns++;
        if (run.outcome === 'generated')
            totals.wizardRunsGenerated++;
        totals.wizardDocuments += run.documents;
        totals.wizardTasks += run.tasks;
        totals.wizardActiveMs += run.activeMs ?? 0;
    }
    for (const event of input.resilienceEvents) {
        dayFor(event.resolvedAt).resilienceEvents++;
        totals.resilienceEvents++;
        if (event.outcome === 'recovered')
            totals.resilienceRecovered++;
        totals.resilienceRetries += event.retries;
    }
    for (const row of input.shortcutUsageByDay) {
        let day = days.get(row.date);
        if (!day) {
            day = emptyActivityDay(row.date);
            days.set(row.date, day);
        }
        day.shortcutPresses += row.count;
    }
    const sorted = Array.from(days.values()).sort((a, b) => a.date.localeCompare(b.date));
    const window = (0, statsTimeRange_1.usageReadWindow)(input.range, sorted[0]?.date ?? null, now);
    return {
        range: input.range,
        window,
        totals,
        byDay: (0, daySeries_1.fillDaySeries)(sorted, window.startYmd, window.endYmd, emptyActivityDay),
        byShortcut: [...(input.shortcutUsageByShortcut ?? [])].sort((a, b) => b.count - a.count),
        autoRunTurnsByHour: [...(input.autoRunTurnsByHour ?? [])],
    };
}
