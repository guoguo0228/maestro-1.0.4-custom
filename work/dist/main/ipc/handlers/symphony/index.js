"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSymphonyHandlers = registerSymphonyHandlers;
const discovery_1 = require("./discovery");
const dashboard_1 = require("./dashboard");
const lifecycle_1 = require("./lifecycle");
const contributionStart_1 = require("./contributionStart");
const contributionFinish_1 = require("./contributionFinish");
const sync_1 = require("./sync");
const shared_1 = require("./shared");
/**
 * Register all Symphony IPC handlers.
 *
 * Handlers for fetching Symphony registry, GitHub issues with runmaestro.ai
 * label, managing contributions, and coordinating contribution runs, split
 * by domain across this directory:
 * - discovery.ts: getRegistry, getIssues, getIssueCounts (registry/issue browsing)
 * - dashboard.ts: getState, getActive, getCompleted, getStats
 * - lifecycle.ts: registerActive, updateStatus, complete, cancel (state transitions
 *   for an already-started contribution)
 * - contributionStart.ts: start, cloneRepo, startContribution (kick off a contribution)
 * - contributionFinish.ts: createDraftPR, fetchDocumentContent, manualCredit
 *   (wrap up or credit a contribution)
 * - sync.ts: checkPRStatuses, syncContribution, clearCache
 *
 * Cache Strategy:
 * - Registry cached with 2-hour TTL
 * - Issues cached with 5-minute TTL (change frequently)
 * - Force refresh bypasses cache
 */
function registerSymphonyHandlers(deps) {
    (0, discovery_1.registerDiscoveryHandlers)(deps);
    (0, dashboard_1.registerDashboardHandlers)(deps);
    (0, lifecycle_1.registerLifecycleHandlers)(deps);
    (0, contributionStart_1.registerContributionStartHandlers)(deps);
    (0, contributionFinish_1.registerContributionFinishHandlers)(deps);
    (0, sync_1.registerSyncHandlers)(deps);
    (0, shared_1.logHandlersRegistered)();
}
