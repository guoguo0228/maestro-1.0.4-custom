"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAgentRunHandlers = registerAgentRunHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const agent_run_store_1 = require("../../../cli/services/agent-run-store");
const lifecycle_1 = require("../../../shared/agent-run/lifecycle");
const broadcast_1 = require("../../agent-run/broadcast");
const uuid_1 = require("../../../shared/uuid");
const LOG_CONTEXT = '[IPC:AgentRun]';
function toErrorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
/**
 * True only when the destructive-action gate is open. Destructive control
 * actions (cancel/retry/merge) sit behind `encoreFeatures.pianola` per D1/D2,
 * the same gate class as the other autonomous features on this branch. Read on
 * every call so a toggle takes effect without an app restart.
 */
function isDestructiveGateEnabled(settingsStore) {
    const ef = (settingsStore.get('encoreFeatures') ?? {});
    return ef.pianola === true;
}
function registerAgentRunHandlers(deps) {
    const { getProcessManager, settingsStore } = deps;
    electron_1.ipcMain.handle('agentRun:list', async (_event, options) => {
        try {
            const { campaign, ...storeOptions } = options ?? {};
            return {
                success: true,
                runs: (0, agent_run_store_1.listAgentRuns)({ ...storeOptions, ...(campaign ? { campaignId: campaign } : {}) }),
            };
        }
        catch (error) {
            logger_1.logger.error(`Failed to list agent runs: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('agentRun:record', async (_event, run) => {
        try {
            const saved = (0, agent_run_store_1.upsertAgentRun)(run);
            (0, broadcast_1.broadcastRunUpdated)(saved);
            return { success: true, run: saved };
        }
        catch (error) {
            logger_1.logger.error(`Failed to record agent run: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('agentRun:show', async (_event, runId) => {
        try {
            const run = (0, agent_run_store_1.getAgentRun)(runId);
            return run ? { success: true, run } : { success: false, error: `Run not found: ${runId}` };
        }
        catch (error) {
            logger_1.logger.error(`Failed to show agent run ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('agentRun:events', async (_event, runId) => {
        try {
            return { success: true, events: (0, agent_run_store_1.readAgentRunEvents)(runId) };
        }
        catch (error) {
            logger_1.logger.error(`Failed to read agent run events ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('agentRun:event', async (_event, event) => {
        try {
            const saved = (0, agent_run_store_1.appendAgentRunEvent)(event);
            (0, broadcast_1.broadcastEventAppended)(saved);
            const run = (0, agent_run_store_1.getAgentRun)(saved.runId);
            if (run)
                (0, broadcast_1.broadcastRunUpdated)(run);
            return { success: true, event: saved };
        }
        catch (error) {
            logger_1.logger.error(`Failed to append agent run event: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('campaign:list', async (_event, options) => {
        try {
            return { success: true, campaigns: (0, agent_run_store_1.listCampaigns)(options ?? {}) };
        }
        catch (error) {
            logger_1.logger.error(`Failed to list campaigns: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('campaign:record', async (_event, campaign) => {
        try {
            return { success: true, campaign: (0, agent_run_store_1.upsertCampaign)(campaign) };
        }
        catch (error) {
            logger_1.logger.error(`Failed to record campaign: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    electron_1.ipcMain.handle('campaign:show', async (_event, campaignId) => {
        try {
            const campaign = (0, agent_run_store_1.getCampaign)(campaignId);
            return campaign
                ? { success: true, campaign }
                : { success: false, error: `Campaign not found: ${campaignId}` };
        }
        catch (error) {
            logger_1.logger.error(`Failed to show campaign ${campaignId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    // ISC-4.1 / ISC-4.10: cancel a run. Gated (D2). A running desktop run has its
    // tracked ProcessManager process killed; a CLI/SSH run with no tracked process
    // records a cancel-requested metadata flag instead of silently no-opping.
    electron_1.ipcMain.handle('agentRun:cancel', async (_event, runId) => {
        try {
            if (!isDestructiveGateEnabled(settingsStore)) {
                return { success: false, error: 'gated' };
            }
            const run = (0, agent_run_store_1.getAgentRun)(runId);
            if (!run)
                return { success: false, error: `Run not found: ${runId}` };
            if (run.status !== 'running') {
                return { success: false, error: `Cannot cancel a run in status ${run.status}` };
            }
            const nextStatus = (0, lifecycle_1.assertTransition)(run.status, 'cancelled', { audited: true });
            const processManager = getProcessManager();
            const killed = run.sessionId ? (processManager?.kill(run.sessionId) ?? false) : false;
            const now = Date.now();
            const updated = {
                ...run,
                status: nextStatus,
                updatedAt: now,
                // When no live desktop process was terminated (CLI/SSH or already
                // gone), leave a clear cancel-requested marker so a CLI-side reader
                // can honor the request rather than assume a silent no-op (ISC-4.10).
                metadata: {
                    ...(run.metadata ?? {}),
                    cancelRequestedAt: now,
                    cancelKilledProcess: killed,
                },
            };
            const saved = (0, agent_run_store_1.upsertAgentRun)(updated);
            (0, broadcast_1.broadcastRunUpdated)(saved);
            return { success: true, run: saved };
        }
        catch (error) {
            logger_1.logger.error(`Failed to cancel agent run ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    // ISC-4.2: retry a failed run. Gated (D2). Creates a NEW queued run linked to
    // the original via metadata.retryOf; if the original belongs to a native
    // campaign, the new run id is appended to that campaign's runIds.
    electron_1.ipcMain.handle('agentRun:retry', async (_event, runId) => {
        try {
            if (!isDestructiveGateEnabled(settingsStore)) {
                return { success: false, error: 'gated' };
            }
            const run = (0, agent_run_store_1.getAgentRun)(runId);
            if (!run)
                return { success: false, error: `Run not found: ${runId}` };
            if (run.status !== 'failed') {
                return { success: false, error: `Cannot retry a run in status ${run.status}` };
            }
            const now = Date.now();
            const retry = {
                ...run,
                id: (0, uuid_1.generateUUID)(),
                status: 'queued',
                createdAt: now,
                updatedAt: now,
                artifacts: [],
                touchedFiles: [],
                checks: [],
                reviews: [],
                pullRequest: undefined,
                merge: undefined,
                usage: undefined,
                nextAction: undefined,
                metadata: { ...(run.metadata ?? {}), retryOf: run.id },
            };
            const savedRetry = (0, agent_run_store_1.upsertAgentRun)(retry);
            (0, broadcast_1.broadcastRunUpdated)(savedRetry);
            // Link the retry to the owning campaign when the original belonged to one
            // (source or metadata.campaignId). Pianola adapter campaigns are
            // read-only, so getCampaign returns undefined / upsert would reject them.
            const campaignId = typeof run.metadata?.campaignId === 'string' ? run.metadata.campaignId : run.source;
            if (campaignId && !campaignId.startsWith('pianola:')) {
                const campaign = (0, agent_run_store_1.getCampaign)(campaignId);
                if (campaign && !campaign.runIds.includes(savedRetry.id)) {
                    (0, agent_run_store_1.upsertCampaign)({
                        ...campaign,
                        runIds: [...campaign.runIds, savedRetry.id],
                        updatedAt: now,
                    });
                }
            }
            return { success: true, run: savedRetry };
        }
        catch (error) {
            logger_1.logger.error(`Failed to retry agent run ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    // ISC-4.3 / ISC-4.4: mark a review finding fixed or dismissed. Not gated
    // (D2: resolving a finding is a passive annotation, not a side effect).
    electron_1.ipcMain.handle('agentRun:resolveFinding', async (_event, runId, findingIndex, status) => {
        try {
            if (status !== 'fixed' && status !== 'dismissed') {
                return { success: false, error: `Invalid finding status: ${status}` };
            }
            const run = (0, agent_run_store_1.getAgentRun)(runId);
            if (!run)
                return { success: false, error: `Run not found: ${runId}` };
            if (findingIndex < 0 || findingIndex >= run.reviews.length) {
                return { success: false, error: `Finding index out of range: ${findingIndex}` };
            }
            const reviews = run.reviews.map((finding, index) => index === findingIndex ? { ...finding, status } : finding);
            const saved = (0, agent_run_store_1.upsertAgentRun)({ ...run, reviews, updatedAt: Date.now() });
            (0, broadcast_1.broadcastRunUpdated)(saved);
            return { success: true, run: saved };
        }
        catch (error) {
            logger_1.logger.error(`Failed to resolve finding on agent run ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    // ISC-4.5: trigger a merge. Gated (D2). No git-merge IPC path is reachable
    // from the control plane (git.ts exposes status/diff/commit/createPR but no
    // branch merge), so this records an AgentRunMergeOutcome with status 'skipped'
    // and a reason rather than fabricating a merge.
    electron_1.ipcMain.handle('agentRun:merge', async (_event, runId) => {
        try {
            if (!isDestructiveGateEnabled(settingsStore)) {
                return { success: false, error: 'gated' };
            }
            const run = (0, agent_run_store_1.getAgentRun)(runId);
            if (!run)
                return { success: false, error: `Run not found: ${runId}` };
            if (run.status !== 'completed' && run.status !== 'needs_review') {
                return { success: false, error: `Cannot merge a run in status ${run.status}` };
            }
            const now = Date.now();
            const merge = {
                status: 'skipped',
                error: 'No git-merge path reachable from the AgentRun control plane; merge not attempted.',
                metadata: { requestedAt: now },
            };
            const saved = (0, agent_run_store_1.upsertAgentRun)({ ...run, merge, updatedAt: now });
            (0, broadcast_1.broadcastRunUpdated)(saved);
            return { success: true, run: saved };
        }
        catch (error) {
            logger_1.logger.error(`Failed to merge agent run ${runId}: ${toErrorMessage(error)}`, LOG_CONTEXT);
            return { success: false, error: toErrorMessage(error) };
        }
    });
    logger_1.logger.info('AgentRun IPC handlers registered', LOG_CONTEXT);
}
