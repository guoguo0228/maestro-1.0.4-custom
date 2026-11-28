"use strict";
/**
 * Git domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: get_git_status, get_git_diff,
 * get_git_branches, list_worktrees.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleGetGitStatus = handleGetGitStatus;
exports.handleGetGitDiff = handleGetGitDiff;
exports.handleGetGitBranches = handleGetGitBranches;
exports.handleListWorktrees = handleListWorktrees;
/**
 * Handle get_git_status message - fetch git status for a session
 */
function handleGetGitStatus(ctx, client, message) {
    const sessionId = message.sessionId;
    if (!sessionId) {
        ctx.sendError(client, 'Missing sessionId');
        return;
    }
    if (!ctx.callbacks.getGitStatus) {
        ctx.sendError(client, 'Git status not configured');
        return;
    }
    ctx.callbacks
        .getGitStatus(sessionId)
        .then((status) => {
        ctx.send(client, {
            type: 'git_status',
            sessionId,
            status,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get git status: ${error.message}`);
    });
}
/**
 * Handle get_git_diff message - fetch git diff for a session
 */
function handleGetGitDiff(ctx, client, message) {
    const sessionId = message.sessionId;
    const filePath = message.filePath;
    if (!sessionId) {
        ctx.sendError(client, 'Missing sessionId');
        return;
    }
    if (!ctx.callbacks.getGitDiff) {
        ctx.sendError(client, 'Git diff not configured');
        return;
    }
    ctx.callbacks
        .getGitDiff(sessionId, filePath)
        .then((diff) => {
        ctx.send(client, {
            type: 'git_diff',
            sessionId,
            diff,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get git diff: ${error.message}`);
    });
}
/**
 * Handle get_git_branches message - list local + remote branches for a session's
 * cwd, used by the mobile Run-in-Worktree base-branch picker.
 */
function handleGetGitBranches(ctx, client, message) {
    const sessionId = message.sessionId;
    if (!sessionId) {
        ctx.sendError(client, 'Missing sessionId');
        return;
    }
    if (!ctx.callbacks.getGitBranchesForSession) {
        ctx.sendError(client, 'Git branches not configured');
        return;
    }
    ctx.callbacks
        .getGitBranchesForSession(sessionId)
        .then((result) => {
        ctx.send(client, {
            type: 'git_branches',
            sessionId,
            branches: result.branches,
            currentBranch: result.currentBranch,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.reportHandlerError(client, error, 'get_git_branches', { sessionId, requestId: message.requestId }, 'Failed to get git branches');
    });
}
/**
 * Handle list_worktrees message - list existing worktrees for a session's cwd,
 * used by mobile Run-in-Worktree to offer "use existing" alongside "create new".
 */
function handleListWorktrees(ctx, client, message) {
    const sessionId = message.sessionId;
    if (!sessionId) {
        ctx.sendError(client, 'Missing sessionId');
        return;
    }
    if (!ctx.callbacks.listWorktreesForSession) {
        ctx.sendError(client, 'List worktrees not configured');
        return;
    }
    ctx.callbacks
        .listWorktreesForSession(sessionId)
        .then((result) => {
        ctx.send(client, {
            type: 'worktrees_list',
            sessionId,
            worktrees: result.worktrees,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.reportHandlerError(client, error, 'list_worktrees', { sessionId, requestId: message.requestId }, 'Failed to list worktrees');
    });
}
