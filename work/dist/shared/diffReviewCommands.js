"use strict";
/**
 * Wire shape for the `diff_review_command` message - the CLI half of the Git
 * Diff viewer's review comments (`maestro-cli diff-review`).
 *
 * In the viewer a user pins comments to diff lines, lists them in the Review
 * tray, edits or removes one, discards them all, and sends them (or puts them
 * in the composer). This module makes the same six reachable from the CLI. It lives
 * in `shared/` because all three processes need it: the CLI builds the request,
 * the main process validates it on the way through, and the renderer - which
 * holds the pending comments - answers it.
 *
 * One message with an `action`, for the reason `snoozeCommands.ts` gives.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DIFF_REVIEW_COMMAND_ACTIONS = void 0;
exports.parseLineSpan = parseLineSpan;
exports.parseDiffReviewCommandRequest = parseDiffReviewCommandRequest;
exports.normalizeDiffReviewCommandResult = normalizeDiffReviewCommandResult;
/** The verbs a diff review command can carry. */
exports.DIFF_REVIEW_COMMAND_ACTIONS = [
    'list',
    'add',
    'edit',
    'remove',
    'clear',
    'send',
];
function isAction(value) {
    return (typeof value === 'string' &&
        exports.DIFF_REVIEW_COMMAND_ACTIONS.includes(value));
}
function positiveInt(value) {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}
/**
 * Parse a `--lines` value: `12` or `12-14`.
 *
 * @returns The span, or null when it is not one or two positive integers.
 */
function parseLineSpan(text) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(text);
    if (!match)
        return null;
    const startLine = Number(match[1]);
    const endLine = match[2] ? Number(match[2]) : startLine;
    if (startLine < 1 || endLine < 1)
        return null;
    return { startLine: Math.min(startLine, endLine), endLine: Math.max(startLine, endLine) };
}
/**
 * Validate a raw `diff_review_command` message.
 *
 * Runs in the main process, between a CLI that can be any version and a
 * renderer that must never be handed a half-formed request.
 */
function parseDiffReviewCommandRequest(message) {
    const action = message.action;
    if (!isAction(action)) {
        return {
            ok: false,
            error: `Invalid or missing diff review action. Must be one of: ${exports.DIFF_REVIEW_COMMAND_ACTIONS.join(', ')}`,
        };
    }
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId.trim() : '';
    if (!sessionId)
        return { ok: false, error: `diff-review ${action} requires an agent` };
    if (action === 'add') {
        const path = typeof message.path === 'string' ? message.path.trim() : '';
        if (!path)
            return { ok: false, error: 'diff-review add requires a file path' };
        const startLine = positiveInt(message.startLine);
        if (!startLine)
            return { ok: false, error: 'diff-review add requires a line number' };
        const endLine = message.endLine === undefined ? startLine : positiveInt(message.endLine);
        if (!endLine)
            return { ok: false, error: 'diff-review add: invalid end line' };
        const side = message.side === undefined ? 'new' : message.side;
        if (side !== 'old' && side !== 'new') {
            return { ok: false, error: 'diff-review add: side must be old or new' };
        }
        const body = typeof message.body === 'string' ? message.body.trim() : '';
        if (!body)
            return { ok: false, error: 'A review comment needs some text' };
        return {
            ok: true,
            request: {
                action,
                sessionId,
                path,
                startLine: Math.min(startLine, endLine),
                endLine: Math.max(startLine, endLine),
                side,
                body,
            },
        };
    }
    if (action === 'remove' || action === 'edit') {
        const commentId = typeof message.commentId === 'string' ? message.commentId.trim() : '';
        if (!commentId)
            return { ok: false, error: `diff-review ${action} requires a comment id` };
        if (action === 'remove')
            return { ok: true, request: { action, sessionId, commentId } };
        const body = typeof message.body === 'string' ? message.body.trim() : '';
        if (!body)
            return { ok: false, error: 'A review comment needs some text' };
        return { ok: true, request: { action, sessionId, commentId, body } };
    }
    if (action === 'send') {
        return {
            ok: true,
            request: {
                action,
                sessionId,
                ...(message.compose === true ? { compose: true } : {}),
                // Opt-in only: a literal `true`. See `readBackgroundField`.
                ...(message.background === true ? { background: true } : {}),
            },
        };
    }
    return { ok: true, request: { action, sessionId } };
}
/**
 * Narrow whatever the renderer sent back to a result, so a malformed answer
 * becomes a failed command rather than a `success: undefined` the CLI reports
 * as done.
 */
function normalizeDiffReviewCommandResult(raw) {
    if (!raw || typeof raw !== 'object') {
        return { success: false, error: 'Invalid diff review response' };
    }
    const candidate = raw;
    if (candidate.success !== true) {
        return {
            success: false,
            error: typeof candidate.error === 'string' ? candidate.error : 'Diff review command failed',
            ...(Array.isArray(candidate.outdated) ? { outdated: candidate.outdated } : {}),
        };
    }
    return {
        success: true,
        ...(typeof candidate.cwd === 'string' ? { cwd: candidate.cwd } : {}),
        ...(Array.isArray(candidate.comments) ? { comments: candidate.comments } : {}),
        ...(candidate.comment ? { comment: candidate.comment } : {}),
        ...(typeof candidate.cleared === 'number' ? { cleared: candidate.cleared } : {}),
        ...(Array.isArray(candidate.delivered) ? { delivered: candidate.delivered } : {}),
        ...(Array.isArray(candidate.outdated) ? { outdated: candidate.outdated } : {}),
        ...(typeof candidate.prompt === 'string' ? { prompt: candidate.prompt } : {}),
    };
}
