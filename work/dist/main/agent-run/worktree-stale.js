"use strict";
/**
 * AgentRun worktree-stale marker (F6, ISC-6.7 / D12).
 *
 * When a run's worktree is deleted - either through the git handler
 * (`git:removeWorktree`) or a watched filesystem deletion event
 * (`unlinkDir`) - the run is no longer a valid jump/diff target. Rather than
 * let the dashboard present a broken worktree, we mark every non-terminal run
 * bound to that path with a `metadata.stale = true` flag. We deliberately do
 * NOT invent a 'stale' status: the AgentRunStatus set is fixed and terminal
 * transitions are audited, so a metadata flag is the correct, additive signal.
 *
 * The core `markStaleForDeletedWorktree` is pure over injected store deps so it
 * is unit-testable without fs/electron. `markStaleForDeletedWorktreeUsingStore`
 * wires the real store + broadcast for the main process and never throws (a
 * marking failure must not break worktree removal or the fs watcher).
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.markStaleForDeletedWorktree = markStaleForDeletedWorktree;
exports.markStaleForDeletedWorktreeUsingStore = markStaleForDeletedWorktreeUsingStore;
const path = __importStar(require("path"));
const agent_run_1 = require("../../shared/agent-run");
const agent_run_store_1 = require("../../cli/services/agent-run-store");
const broadcast_1 = require("./broadcast");
const logger_1 = require("../utils/logger");
const LOG_CONTEXT = '[AgentRun:WorktreeStale]';
// Filesystem paths from chokidar vs. the stored worktreePath can differ in
// separators and (on Windows) case, so compare on a resolved, case-folded form.
function normalizeWorktreePath(value) {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}
/**
 * Flag every non-terminal run bound to `worktreePath` as stale. Idempotent: a
 * run already flagged stale is skipped. Returns the runs that were updated.
 */
function markStaleForDeletedWorktree(worktreePath, deps) {
    const normalizedTarget = normalizeWorktreePath(worktreePath);
    const timestamp = deps.now ? deps.now() : Date.now();
    const affected = deps
        .listRuns()
        .filter((run) => run.worktreePath !== undefined &&
        normalizeWorktreePath(run.worktreePath) === normalizedTarget &&
        !(0, agent_run_1.isTerminalAgentRunStatus)(run.status) &&
        run.metadata?.stale !== true);
    return affected.map((run) => {
        const updated = {
            ...run,
            updatedAt: timestamp,
            metadata: {
                ...(run.metadata ?? {}),
                stale: true,
                staleReason: 'worktree-deleted',
                staleWorktreePath: worktreePath,
                staleAt: timestamp,
            },
        };
        const saved = deps.upsertRun(updated);
        deps.onRunUpdated?.(saved);
        return saved;
    });
}
/**
 * Store-wired convenience for the main process. Never throws: a marking failure
 * is logged and swallowed so worktree removal / the fs watcher stay unaffected.
 */
function markStaleForDeletedWorktreeUsingStore(worktreePath) {
    try {
        const updated = markStaleForDeletedWorktree(worktreePath, {
            listRuns: agent_run_store_1.readAgentRuns,
            upsertRun: agent_run_store_1.upsertAgentRun,
            onRunUpdated: broadcast_1.broadcastRunUpdated,
        });
        if (updated.length > 0) {
            logger_1.logger.info(`${LOG_CONTEXT} Marked ${updated.length} run(s) stale for deleted worktree: ${worktreePath}`);
        }
        return updated;
    }
    catch (error) {
        logger_1.logger.warn(`${LOG_CONTEXT} Failed to mark runs stale for ${worktreePath}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
    }
}
