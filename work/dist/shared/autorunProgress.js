"use strict";
/**
 * Auto Run progress math: how far along a run is, and when it will finish.
 *
 * One module so the progress bar, the percent readout and the ETA cannot
 * disagree about what "done" means. Pure and import-free, so any surface that
 * draws an Auto Run (desktop card, web-desktop mirror, CLI) can share it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTO_RUN_ETA_MIN_TASKS = void 0;
exports.autoRunProgressPercent = autoRunProgressPercent;
exports.estimateAutoRunEta = estimateAutoRunEta;
/**
 * Percent complete, 0-100 (unrounded). Goal mode reports the agent's own
 * self-assessed percent; task runs report checked tasks over all tasks, which
 * grows when a reset-on-completion document puts its tasks back.
 */
function autoRunProgressPercent(state) {
    if (state.goalMode)
        return clampPercent(state.goalProgress ?? 0);
    if (state.totalTasksAcrossAllDocs > 0) {
        return clampPercent((state.completedTasksAcrossAllDocs / state.totalTasksAcrossAllDocs) * 100);
    }
    if (state.totalTasks > 0) {
        return clampPercent((state.completedTasks / state.totalTasks) * 100);
    }
    return 0;
}
function clampPercent(value) {
    if (!Number.isFinite(value))
        return 0;
    return Math.min(100, Math.max(0, value));
}
/**
 * Tasks this run must complete before an ETA is shown. The first task of a run
 * routinely includes setup the rest do not, so an average over one or two
 * tasks swings by hours.
 */
exports.AUTO_RUN_ETA_MIN_TASKS = 3;
/**
 * Projects the time left in a task run from its own pace so far: remaining
 * tasks times the average active time per task completed in THIS run.
 *
 * The estimate is only as good as the task list. Totals grow when a reset
 * document re-arms its tasks, and a looping run only knows the tasks of its
 * current pass, so callers should present the result as approximate.
 */
function estimateAutoRunEta(input) {
    if (input.goalMode)
        return { available: false, reason: 'goal' };
    if (input.initialCompletedTasks === undefined) {
        return { available: false, reason: 'no-baseline' };
    }
    const doneThisRun = Math.max(0, input.completedTasksAcrossAllDocs - input.initialCompletedTasks);
    if (doneThisRun < exports.AUTO_RUN_ETA_MIN_TASKS || input.activeElapsedMs <= 0) {
        return {
            available: false,
            reason: 'warming-up',
            tasksUntilEstimate: Math.max(1, exports.AUTO_RUN_ETA_MIN_TASKS - doneThisRun),
        };
    }
    const msPerTask = input.activeElapsedMs / doneThisRun;
    const remainingTasks = Math.max(0, input.totalTasksAcrossAllDocs - input.completedTasksAcrossAllDocs);
    return {
        available: true,
        msPerTask,
        remainingTasks,
        remainingMs: remainingTasks * msPerTask,
    };
}
