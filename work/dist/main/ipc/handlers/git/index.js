"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerGitHandlers = registerGitHandlers;
const logger_1 = require("../../../utils/logger");
const read_1 = require("./read");
const branch_1 = require("./branch");
const streaming_1 = require("./streaming");
const worktree_1 = require("./worktree");
const worktreeWatch_1 = require("./worktreeWatch");
const github_1 = require("./github");
const shared_1 = require("./shared");
/**
 * Register all Git-related IPC handlers.
 *
 * These handlers provide Git operations used across the application, split by
 * domain across this directory:
 * - read.ts: status, diff, log, graph, show, showFile, commitCount, getRepoRoot, etc.
 * - branch.ts: branch/tag listing, switch, checkout, init, commitAll, getDefaultBranch
 * - streaming.ts: runCommand/cancelCommand (push/pull/fetch with live progress)
 * - worktree.ts: worktree create/checkout/list/remove
 * - worktreeWatch.ts: worktree directory filesystem watching
 * - github.ts: gh CLI integration (createPR, checkGhCli, createGist)
 *
 * @param deps Dependencies including settingsStore for SSH remote configuration lookup
 */
function registerGitHandlers(deps) {
    (0, read_1.registerReadHandlers)();
    (0, branch_1.registerBranchHandlers)(deps);
    (0, streaming_1.registerStreamingHandlers)();
    (0, worktree_1.registerWorktreeHandlers)(deps);
    (0, worktreeWatch_1.registerWorktreeWatchHandlers)(deps);
    (0, github_1.registerGithubHandlers)();
    logger_1.logger.debug(`${shared_1.LOG_CONTEXT} Git IPC handlers registered`);
}
