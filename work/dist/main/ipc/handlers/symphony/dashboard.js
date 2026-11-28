"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDashboardHandlers = registerDashboardHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../../utils/logger");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const shared_1 = require("./shared");
/**
 * Filter out orphaned contributions whose sessions no longer exist.
 * Returns only contributions that have a corresponding session in the sessions store.
 *
 * Pass logOrphans: false for callers that run on a poll timer. getStats is
 * polled every 5 seconds, and the orphaned ids it would report are already
 * logged by the getState / getActive paths, so logging there is pure duplication.
 */
function filterOrphanedContributions(contributions, sessionsStore, logOrphans = true) {
    const sessions = sessionsStore.get('sessions', []);
    const sessionIds = new Set(sessions.map((s) => s.id));
    const validContributions = [];
    const orphanedIds = [];
    for (const contribution of contributions) {
        if (sessionIds.has(contribution.sessionId)) {
            validContributions.push(contribution);
        }
        else {
            orphanedIds.push(contribution.id);
        }
    }
    if (logOrphans && orphanedIds.length > 0) {
        logger_1.logger.info(`Filtering ${orphanedIds.length} orphaned contribution(s) with missing sessions`, shared_1.LOG_CONTEXT, { orphanedIds });
    }
    return validContributions;
}
/**
 * Register dashboard Symphony IPC handlers: getState, getActive, getCompleted, getStats.
 */
function registerDashboardHandlers({ app, sessionsStore, }) {
    /**
     * Get current symphony state.
     * Filters out contributions whose sessions no longer exist.
     */
    electron_1.ipcMain.handle('symphony:getState', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getState', false), async () => {
        const state = await (0, shared_1.readState)(app);
        // Filter out orphaned contributions whose sessions are gone
        state.active = filterOrphanedContributions(state.active, sessionsStore);
        return { state };
    }));
    /**
     * Get active contributions.
     * Filters out contributions whose sessions no longer exist.
     */
    electron_1.ipcMain.handle('symphony:getActive', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getActive', false), async () => {
        const state = await (0, shared_1.readState)(app);
        const validContributions = filterOrphanedContributions(state.active, sessionsStore);
        return { contributions: validContributions };
    }));
    /**
     * Get completed contributions.
     */
    electron_1.ipcMain.handle('symphony:getCompleted', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getCompleted', false), async (limit) => {
        const state = await (0, shared_1.readState)(app);
        const sorted = [...state.history].sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());
        return {
            contributions: limit ? sorted.slice(0, limit) : sorted,
        };
    }));
    /**
     * Get contributor statistics.
     * Includes real-time stats from active contributions for live updates.
     */
    electron_1.ipcMain.handle('symphony:getStats', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('getStats', false), async () => {
        const state = await (0, shared_1.readState)(app);
        // Start with base completed stats
        const baseStats = state.stats;
        // Aggregate stats from active contributions for real-time display
        let activeTokens = 0;
        let activeTime = 0;
        let activeCost = 0;
        let activeDocs = 0;
        let activeTasks = 0;
        const validActive = filterOrphanedContributions(state.active, sessionsStore, false);
        for (const contribution of validActive) {
            activeTokens +=
                contribution.tokenUsage.inputTokens + contribution.tokenUsage.outputTokens;
            activeTime += contribution.timeSpent;
            activeCost += contribution.tokenUsage.estimatedCost;
            activeDocs += contribution.progress.completedDocuments;
            activeTasks += contribution.progress.completedTasks;
        }
        // Return combined stats (completed + active in-progress)
        return {
            stats: {
                ...baseStats,
                // Add active contribution stats to totals
                totalTokensUsed: baseStats.totalTokensUsed + activeTokens,
                totalTimeSpent: baseStats.totalTimeSpent + activeTime,
                estimatedCostDonated: baseStats.estimatedCostDonated + activeCost,
                totalDocumentsProcessed: baseStats.totalDocumentsProcessed + activeDocs,
                totalTasksCompleted: baseStats.totalTasksCompleted + activeTasks,
            },
        };
    }));
}
