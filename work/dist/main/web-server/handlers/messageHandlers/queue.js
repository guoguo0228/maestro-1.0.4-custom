"use strict";
/**
 * Queue domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: enqueue_command,
 * list_queue, remove_queue_item.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleEnqueueCommand = handleEnqueueCommand;
exports.handleListQueue = handleListQueue;
exports.handleRemoveQueueItem = handleRemoveQueueItem;
const logger_1 = require("../../../utils/logger");
const sentry_1 = require("../../../utils/sentry");
const dispatch_callbacks_1 = require("../../../dispatch-callbacks");
const dispatchCallbacks_1 = require("./dispatchCallbacks");
const agentDelegation_1 = require("./agentDelegation");
const shared_1 = require("./shared");
/**
 * Handle enqueue_command message - hand a CLI prompt to the renderer's
 * authoritative execution queue. When the target session is busy the prompt
 * is appended to `session.executionQueue` (FIFO); when idle it is dispatched
 * immediately through the same path as a plain send. Used by
 * `maestro-cli dispatch --queue`. Unlike `send_command`, this never rejects a
 * busy target: waiting in line is the whole point of the mode.
 */
function handleEnqueueCommand(ctx, client, message) {
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId : '';
    const command = typeof message.command === 'string' ? message.command : '';
    const clientInputMode = message.inputMode;
    const requestedTabId = typeof message.tabId === 'string' ? message.tabId : undefined;
    const background = message.background === true;
    const images = Array.isArray(message.images)
        ? message.images.filter((v) => typeof v === 'string')
        : undefined;
    logger_1.logger.info(`[Web] Received enqueue_command: session=${sessionId}, tab=${requestedTabId ?? 'active'}, commandLen=${command.length}, images=${images?.length ?? 0}`, shared_1.LOG_CONTEXT);
    const sendErrorResult = (error) => {
        ctx.send(client, {
            type: 'enqueue_command_result',
            success: false,
            error,
            sessionId,
            requestId: message.requestId,
        });
    };
    const hasImages = !!images && images.length > 0;
    if (!sessionId || (!command && !hasImages)) {
        sendErrorResult('Missing sessionId or command');
        return;
    }
    if (!ctx.callbacks.getSessionDetail?.(sessionId)) {
        sendErrorResult('Session not found');
        return;
    }
    if (!ctx.callbacks.enqueueCommand) {
        sendErrorResult('Enqueue not configured');
        return;
    }
    // Same pre-arm rationale as send_command. A queued prompt can sit behind a
    // predecessor turn for minutes; the entry stays `pending` until OUR
    // process spawns, so the predecessor's exit cannot fire it.
    let enqueueCallbackId;
    if (typeof message.notifyOnComplete === 'string' && message.notifyOnComplete) {
        if (!requestedTabId) {
            sendErrorResult('--notify-on-complete requires an explicit target tab');
            return;
        }
        const armed = (0, dispatchCallbacks_1.armDispatchCallback)(ctx, message, {
            agentId: sessionId,
            tabId: requestedTabId,
            prompt: command ?? '',
            isNewTab: false,
        });
        if (armed.error) {
            sendErrorResult(armed.error);
            return;
        }
        enqueueCallbackId = armed.callbackId;
    }
    const cancelArmedCallback = () => {
        if (enqueueCallbackId)
            (0, dispatch_callbacks_1.getDispatchCallbackRegistry)()?.cancel(enqueueCallbackId);
    };
    ctx.callbacks
        .enqueueCommand(sessionId, command ?? '', clientInputMode, requestedTabId, images, background)
        .then((result) => {
        if (!result.success)
            cancelArmedCallback();
        ctx.send(client, {
            type: 'enqueue_command_result',
            success: result.success,
            sessionId,
            ...(result.success && enqueueCallbackId ? { callbackId: enqueueCallbackId } : {}),
            ...(result.tabId ? { tabId: result.tabId } : {}),
            ...(result.queued !== undefined ? { queued: result.queued } : {}),
            ...(result.queuePosition !== undefined ? { queuePosition: result.queuePosition } : {}),
            ...(result.queueLength !== undefined ? { queueLength: result.queueLength } : {}),
            ...(result.itemId ? { itemId: result.itemId } : {}),
            ...(result.error ? { error: result.error } : {}),
            requestId: message.requestId,
        });
        if (result.success && clientInputMode !== 'terminal') {
            (0, agentDelegation_1.noteDispatchDelegation)(ctx, message, {
                targetSessionId: sessionId,
                targetTabId: result.tabId ?? requestedTabId,
                prompt: command ?? '',
                queued: result.queued === true,
            });
        }
    })
        .catch((error) => {
        cancelArmedCallback();
        (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
            extra: { area: 'web-server', handler: 'enqueue_command', sessionId },
        });
        sendErrorResult(`Failed to enqueue command: ${error.message}`);
    });
}
/**
 * Handle list_queue message - return a snapshot of the renderer's execution
 * queue(s). Used by `maestro-cli queue list`. When sessionId is omitted, every
 * session with queued items is returned.
 */
function handleListQueue(ctx, client, message) {
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId : undefined;
    if (!ctx.callbacks.listQueue) {
        ctx.send(client, {
            type: 'list_queue_result',
            success: false,
            queues: [],
            error: 'List queue not configured',
            requestId: message.requestId,
        });
        return;
    }
    ctx.callbacks
        .listQueue(sessionId)
        .then((result) => {
        ctx.send(client, {
            type: 'list_queue_result',
            success: result.success,
            queues: result.queues,
            ...(result.error ? { error: result.error } : {}),
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
            extra: { area: 'web-server', handler: 'list_queue', sessionId },
        });
        ctx.send(client, {
            type: 'list_queue_result',
            success: false,
            queues: [],
            error: `Failed to list queue: ${error.message}`,
            requestId: message.requestId,
        });
    });
}
/**
 * Handle remove_queue_item message - drop a queued item by id from the
 * renderer's execution queue. Used by `maestro-cli queue remove`.
 */
function handleRemoveQueueItem(ctx, client, message) {
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId : '';
    const itemId = typeof message.itemId === 'string' ? message.itemId : '';
    if (!sessionId || !itemId) {
        ctx.send(client, {
            type: 'remove_queue_item_result',
            success: false,
            removed: false,
            error: 'Missing sessionId or itemId',
            requestId: message.requestId,
        });
        return;
    }
    if (!ctx.callbacks.removeQueueItem) {
        ctx.send(client, {
            type: 'remove_queue_item_result',
            success: false,
            removed: false,
            error: 'Remove queue item not configured',
            requestId: message.requestId,
        });
        return;
    }
    ctx.callbacks
        .removeQueueItem(sessionId, itemId)
        .then((result) => {
        ctx.send(client, {
            type: 'remove_queue_item_result',
            success: result.success,
            removed: result.removed,
            ...(result.error ? { error: result.error } : {}),
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
            extra: { area: 'web-server', handler: 'remove_queue_item', sessionId, itemId },
        });
        ctx.send(client, {
            type: 'remove_queue_item_result',
            success: false,
            removed: false,
            error: `Failed to remove queue item: ${error.message}`,
            requestId: message.requestId,
        });
    });
}
