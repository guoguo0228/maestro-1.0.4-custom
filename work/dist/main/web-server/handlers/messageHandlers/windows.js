"use strict";
/**
 * Windows domain WebSocket message handler.
 *
 * Handles `window_command` - the CLI half of the multi-window UI (`maestro-cli
 * window`): list the open windows, or move an agent or a whole group between
 * them. Nothing is decided here: window ownership moves are orchestrated by the
 * primary window's WindowContext, so this validates the request and forwards it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleWindowCommand = handleWindowCommand;
const logger_1 = require("../../../utils/logger");
const windowCommands_1 = require("../../../../shared/windowCommands");
const shared_1 = require("./shared");
function handleWindowCommand(ctx, client, message) {
    const sendResult = (payload) => {
        ctx.send(client, { type: 'window_command_result', ...payload, requestId: message.requestId });
    };
    const parsed = (0, windowCommands_1.parseWindowCommandRequest)(message);
    if (!parsed.ok) {
        sendResult({ success: false, error: parsed.error });
        return;
    }
    const request = parsed.request;
    logger_1.logger.info(`[Web] Received window_command: action=${request.action}, target=${request.targetId ?? '-'}, to=${request.to ?? '-'}`, shared_1.LOG_CONTEXT);
    if (!ctx.callbacks.windowCommand) {
        sendResult({ success: false, error: 'Window commands are not configured' });
        return;
    }
    ctx.callbacks
        .windowCommand(request)
        .then((result) => sendResult({ ...result }))
        .catch((error) => {
        const detail = error instanceof Error ? error.message : String(error);
        sendResult({ success: false, error: `Window ${request.action} failed: ${detail}` });
    });
}
