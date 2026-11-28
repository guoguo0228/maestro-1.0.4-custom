"use strict";
/**
 * Git Diff review WebSocket message handler.
 *
 * Handles `diff_review_command` - the CLI half of the Git Diff viewer's review
 * comments (`maestro-cli diff-review`). Nothing is decided here: the pending
 * comments live in the renderer's `diffReviewStore`, so this validates the
 * request and forwards it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleDiffReviewCommand = handleDiffReviewCommand;
const logger_1 = require("../../../utils/logger");
const diffReviewCommands_1 = require("../../../../shared/diffReviewCommands");
const shared_1 = require("./shared");
function handleDiffReviewCommand(ctx, client, message) {
    const sendResult = (payload) => {
        ctx.send(client, {
            type: 'diff_review_command_result',
            ...payload,
            requestId: message.requestId,
        });
    };
    const parsed = (0, diffReviewCommands_1.parseDiffReviewCommandRequest)(message);
    if (!parsed.ok) {
        sendResult({ success: false, error: parsed.error });
        return;
    }
    const request = parsed.request;
    logger_1.logger.info(`[Web] Received diff_review_command: action=${request.action}, session=${request.sessionId}`, shared_1.LOG_CONTEXT);
    if (!ctx.callbacks.getSessionDetail?.(request.sessionId)) {
        sendResult({ success: false, error: `Session not found: ${request.sessionId}` });
        return;
    }
    if (!ctx.callbacks.diffReviewCommand) {
        sendResult({ success: false, error: 'Diff review is not configured' });
        return;
    }
    ctx.callbacks
        .diffReviewCommand(request)
        .then((result) => sendResult({ ...result }))
        .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error);
        sendResult({ success: false, error: `Diff review ${request.action} failed: ${detail}` });
    });
}
