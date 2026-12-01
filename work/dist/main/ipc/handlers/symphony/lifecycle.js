"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerLifecycleHandlers = registerLifecycleHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../../../utils/logger");
const safe_send_1 = require("../../../utils/safe-send");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const execFile_1 = require("../../../utils/execFile");
const path_prober_1 = require("../../../agents/path-prober");
const cliDetection_1 = require("../../../utils/cliDetection");
const sentry_1 = require("../../../utils/sentry");
const shared_1 = require("./shared");
/**
 * Mark PR as ready for review.
 *
 * Only `complete` (below) calls this - it was originally placed near
 * createDraftPR in the source file but a call-site check showed it's never
 * used by the PR-creation handlers, only by the completion flow.
 */
async function markPRReady(repoPath, prNumber, upstreamSlug) {
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    const args = ['pr', 'ready', String(prNumber)];
    if (upstreamSlug) {
        args.push('--repo', upstreamSlug);
    }
    const result = await (0, execFile_1.execFileNoThrow)(ghCommand, args, repoPath, (0, path_prober_1.getExpandedEnv)());
    if (result.exitCode !== 0) {
        return { success: false, error: result.stderr };
    }
    return { success: true };
}
/**
 * Post a comment to a PR with Symphony contribution stats.
 *
 * Only `complete` (below) calls this - same call-site correction as
 * markPRReady above.
 */
async function postPRComment(repoPath, prNumber, stats, upstreamSlug) {
    // Format time spent
    const hours = Math.floor(stats.timeSpentMs / 3600000);
    const minutes = Math.floor((stats.timeSpentMs % 3600000) / 60000);
    const seconds = Math.floor((stats.timeSpentMs % 60000) / 1000);
    const timeStr = hours > 0
        ? `${hours}h ${minutes}m ${seconds}s`
        : minutes > 0
            ? `${minutes}m ${seconds}s`
            : `${seconds}s`;
    // Format token counts with commas
    const formatNumber = (n) => n.toLocaleString('en-US');
    // Build the comment body
    const commentBody = `## Symphony Contribution Summary

This pull request was created using [Maestro Symphony](https://runmaestro.ai/symphony) - connecting AI-powered contributors with open source projects.

### Contribution Stats
| Metric | Value |
|--------|-------|
| Input Tokens | ${formatNumber(stats.inputTokens)} |
| Output Tokens | ${formatNumber(stats.outputTokens)} |
| Total Tokens | ${formatNumber(stats.inputTokens + stats.outputTokens)} |
| Estimated Cost | $${stats.estimatedCost.toFixed(2)} |
| Time Spent | ${timeStr} |
| Documents Processed | ${stats.documentsProcessed} |
| Tasks Completed | ${stats.tasksCompleted} |

---
*Powered by [Maestro](https://runmaestro.ai) • [Learn about Symphony](https://docs.runmaestro.ai/symphony)*`;
    const ghCommand = await (0, cliDetection_1.resolveGhPath)();
    const commentArgs = ['pr', 'comment', String(prNumber), '--body', commentBody];
    if (upstreamSlug) {
        commentArgs.push('--repo', upstreamSlug);
    }
    const result = await (0, execFile_1.execFileNoThrow)(ghCommand, commentArgs, repoPath, (0, path_prober_1.getExpandedEnv)());
    if (result.exitCode !== 0) {
        return { success: false, error: result.stderr };
    }
    return { success: true };
}
/**
 * Register contribution lifecycle Symphony IPC handlers: registerActive,
 * updateStatus, complete, cancel.
 */
function registerLifecycleHandlers({ app, getMainWindow, }) {
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    /**
     * Register an active contribution (called when Symphony session is created).
     * Creates an entry in the persistent state for tracking in the Active tab.
     */
    electron_1.ipcMain.handle('symphony:registerActive', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('registerActive'), async (params) => {
        const { contributionId, sessionId, repoSlug, repoName, issueNumber, issueTitle, localPath, branchName, totalDocuments, agentType, draftPrNumber, draftPrUrl, } = params;
        const state = await (0, shared_1.readState)(app);
        // Check if already registered
        const existing = state.active.find((c) => c.id === contributionId);
        if (existing) {
            logger_1.logger.debug('Contribution already registered', shared_1.LOG_CONTEXT, { contributionId });
            return { success: true };
        }
        // Create active contribution entry
        const contribution = {
            id: contributionId,
            repoSlug,
            repoName,
            issueNumber,
            issueTitle,
            localPath,
            branchName,
            draftPrNumber,
            draftPrUrl,
            startedAt: new Date().toISOString(),
            status: 'running',
            progress: {
                totalDocuments,
                completedDocuments: 0,
                totalTasks: 0,
                completedTasks: 0,
            },
            tokenUsage: {
                inputTokens: 0,
                outputTokens: 0,
                estimatedCost: 0,
            },
            timeSpent: 0,
            sessionId,
            agentType,
        };
        state.active.push(contribution);
        await (0, shared_1.writeState)(app, state);
        logger_1.logger.info('Active contribution registered', shared_1.LOG_CONTEXT, {
            contributionId,
            sessionId,
            repoSlug,
            issueNumber,
        });
        (0, shared_1.broadcastSymphonyUpdate)(safeSend);
        return { success: true };
    }));
    /**
     * Update contribution status.
     */
    electron_1.ipcMain.handle('symphony:updateStatus', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('updateStatus', false), async (params) => {
        const { contributionId, status, progress, tokenUsage, timeSpent, draftPrNumber, draftPrUrl, error, } = params;
        const state = await (0, shared_1.readState)(app);
        const contribution = state.active.find((c) => c.id === contributionId);
        if (!contribution) {
            return { updated: false };
        }
        if (status)
            contribution.status = status;
        if (progress)
            contribution.progress = { ...contribution.progress, ...progress };
        if (tokenUsage)
            contribution.tokenUsage = { ...contribution.tokenUsage, ...tokenUsage };
        if (timeSpent !== undefined)
            contribution.timeSpent = timeSpent;
        if (draftPrNumber !== undefined)
            contribution.draftPrNumber = draftPrNumber;
        if (draftPrUrl !== undefined)
            contribution.draftPrUrl = draftPrUrl;
        if (error)
            contribution.error = error;
        await (0, shared_1.writeState)(app, state);
        (0, shared_1.broadcastSymphonyUpdate)(safeSend);
        return { updated: true };
    }));
    /**
     * Complete a contribution (mark PR as ready).
     * Accepts optional stats from the frontend which override stored values.
     */
    electron_1.ipcMain.handle('symphony:complete', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('complete'), async (params) => {
        const { contributionId, stats } = params;
        const state = await (0, shared_1.readState)(app);
        const contributionIndex = state.active.findIndex((c) => c.id === contributionId);
        if (contributionIndex === -1) {
            return { error: 'Contribution not found' };
        }
        const contribution = state.active[contributionIndex];
        // Can't complete if there's no draft PR yet
        if (!contribution.draftPrNumber || !contribution.draftPrUrl) {
            return { error: 'No draft PR exists yet. Make a commit to create the PR first.' };
        }
        contribution.status = 'completing';
        await (0, shared_1.writeState)(app, state);
        // Mark PR as ready (use upstreamSlug for fork contributions)
        const upstreamSlug = contribution.isFork && contribution.upstreamSlug ? contribution.upstreamSlug : undefined;
        const readyResult = await markPRReady(contribution.localPath, contribution.draftPrNumber, upstreamSlug);
        if (!readyResult.success) {
            contribution.status = 'failed';
            contribution.error = readyResult.error;
            await (0, shared_1.writeState)(app, state);
            return { error: readyResult.error };
        }
        // Post PR comment with stats (use provided stats or fall back to stored values)
        const commentStats = stats || {
            inputTokens: contribution.tokenUsage.inputTokens,
            outputTokens: contribution.tokenUsage.outputTokens,
            estimatedCost: contribution.tokenUsage.estimatedCost,
            timeSpentMs: contribution.timeSpent,
            documentsProcessed: contribution.progress.completedDocuments,
            tasksCompleted: contribution.progress.completedTasks,
        };
        const commentResult = await postPRComment(contribution.localPath, contribution.draftPrNumber, commentStats, upstreamSlug);
        if (!commentResult.success) {
            // Log but don't fail - the PR is already ready, comment is just bonus
            logger_1.logger.warn('Failed to post PR comment', shared_1.LOG_CONTEXT, {
                contributionId,
                error: commentResult.error,
            });
        }
        // Use provided stats for the completed record if available
        const finalInputTokens = stats?.inputTokens ?? contribution.tokenUsage.inputTokens;
        const finalOutputTokens = stats?.outputTokens ?? contribution.tokenUsage.outputTokens;
        const finalCost = stats?.estimatedCost ?? contribution.tokenUsage.estimatedCost;
        const finalTimeSpent = stats?.timeSpentMs ?? contribution.timeSpent;
        const finalDocsProcessed = stats?.documentsProcessed ?? contribution.progress.completedDocuments;
        const finalTasksCompleted = stats?.tasksCompleted ?? contribution.progress.completedTasks;
        // Move to completed
        const completed = {
            id: contribution.id,
            repoSlug: contribution.repoSlug,
            repoName: contribution.repoName,
            issueNumber: contribution.issueNumber,
            issueTitle: contribution.issueTitle,
            startedAt: contribution.startedAt,
            completedAt: new Date().toISOString(),
            prUrl: contribution.draftPrUrl,
            prNumber: contribution.draftPrNumber,
            tokenUsage: {
                inputTokens: finalInputTokens,
                outputTokens: finalOutputTokens,
                totalCost: finalCost,
            },
            timeSpent: finalTimeSpent,
            documentsProcessed: finalDocsProcessed,
            tasksCompleted: finalTasksCompleted,
        };
        // Update state
        state.active.splice(contributionIndex, 1);
        state.history.push(completed);
        // Update stats
        state.stats.totalContributions += 1;
        state.stats.totalDocumentsProcessed += completed.documentsProcessed;
        state.stats.totalTasksCompleted += completed.tasksCompleted;
        state.stats.totalTokensUsed +=
            completed.tokenUsage.inputTokens + completed.tokenUsage.outputTokens;
        state.stats.totalTimeSpent += completed.timeSpent;
        state.stats.estimatedCostDonated += completed.tokenUsage.totalCost;
        if (!state.stats.repositoriesContributed.includes(contribution.repoSlug)) {
            state.stats.repositoriesContributed.push(contribution.repoSlug);
        }
        state.stats.lastContributionAt = completed.completedAt;
        if (!state.stats.firstContributionAt) {
            state.stats.firstContributionAt = completed.completedAt;
        }
        // Update streak by week (check if last contribution was this week or last week)
        const getWeekNumber = (date) => {
            const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
            const dayNum = d.getUTCDay() || 7;
            d.setUTCDate(d.getUTCDate() + 4 - dayNum);
            const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
            const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
            return `${d.getUTCFullYear()}-W${weekNo}`;
        };
        const currentWeek = getWeekNumber(new Date());
        const lastWeek = state.stats.lastContributionDate;
        if (lastWeek) {
            // Calculate previous week
            const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
            const previousWeek = getWeekNumber(oneWeekAgo);
            if (lastWeek === previousWeek || lastWeek === currentWeek) {
                // Only increment if this is a new week (not same week contribution)
                if (lastWeek !== currentWeek) {
                    state.stats.currentStreak += 1;
                }
                // If same week, streak stays the same (already counted this week)
            }
            else {
                // Gap of more than one week, reset streak
                state.stats.currentStreak = 1;
            }
        }
        else {
            state.stats.currentStreak = 1;
        }
        state.stats.lastContributionDate = currentWeek;
        if (state.stats.currentStreak > state.stats.longestStreak) {
            state.stats.longestStreak = state.stats.currentStreak;
        }
        await (0, shared_1.writeState)(app, state);
        logger_1.logger.info('Contribution completed', shared_1.LOG_CONTEXT, {
            contributionId,
            prUrl: completed.prUrl,
        });
        (0, shared_1.broadcastSymphonyUpdate)(safeSend);
        return {
            prUrl: completed.prUrl,
            prNumber: completed.prNumber,
        };
    }));
    /**
     * Cancel an active contribution.
     */
    electron_1.ipcMain.handle('symphony:cancel', (0, ipcHandler_1.createIpcHandler)((0, shared_1.handlerOpts)('cancel'), async (contributionId, cleanup) => {
        const state = await (0, shared_1.readState)(app);
        const index = state.active.findIndex((c) => c.id === contributionId);
        if (index === -1) {
            return { cancelled: false };
        }
        const contribution = state.active[index];
        // Optionally cleanup local files. localPath is renderer-supplied and a
        // user may legitimately choose any working directory, so confirm the
        // directory is this contribution's clone before removing it
        // recursively rather than trusting the stored path.
        if (cleanup && contribution.localPath) {
            if (await (0, shared_1.isContributionClone)(contribution.localPath, contribution.repoSlug)) {
                try {
                    await promises_1.default.rm(contribution.localPath, { recursive: true, force: true });
                }
                catch (e) {
                    void (0, sentry_1.captureException)(e);
                    logger_1.logger.warn('Failed to cleanup contribution directory', shared_1.LOG_CONTEXT, { error: e });
                }
            }
            else {
                logger_1.logger.warn("Skipping cleanup, path is not this contribution's clone", shared_1.LOG_CONTEXT, {
                    contributionId,
                    localPath: contribution.localPath,
                });
            }
        }
        // Remove from active
        state.active.splice(index, 1);
        await (0, shared_1.writeState)(app, state);
        logger_1.logger.info('Contribution cancelled', shared_1.LOG_CONTEXT, { contributionId });
        (0, shared_1.broadcastSymphonyUpdate)(safeSend);
        return { cancelled: true };
    }));
}
