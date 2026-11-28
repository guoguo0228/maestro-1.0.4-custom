"use strict";
/**
 * Cue domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: get_cue_subscriptions,
 * toggle_cue_subscription, get_cue_activity, trigger_cue_subscription,
 * cue_pipeline_list, cue_pipeline_get, cue_pipeline_set, cue_pipeline_remove.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleGetCueSubscriptions = handleGetCueSubscriptions;
exports.handleToggleCueSubscription = handleToggleCueSubscription;
exports.handleGetCueActivity = handleGetCueActivity;
exports.handleTriggerCueSubscription = handleTriggerCueSubscription;
exports.handleCuePipelineList = handleCuePipelineList;
exports.handleCuePipelineGet = handleCuePipelineGet;
exports.handleCuePipelineSet = handleCuePipelineSet;
exports.handleCuePipelineRemove = handleCuePipelineRemove;
const logger_1 = require("../../../utils/logger");
/**
 * Handle get_cue_subscriptions message - fetch Cue subscriptions
 */
function handleGetCueSubscriptions(ctx, client, message) {
    const sessionId = message.sessionId;
    if (!ctx.callbacks.getCueSubscriptions) {
        ctx.sendError(client, 'Cue subscriptions not available');
        return;
    }
    ctx.callbacks
        .getCueSubscriptions(sessionId)
        .then((subscriptions) => {
        ctx.send(client, {
            type: 'cue_subscriptions',
            subscriptions,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get Cue subscriptions: ${error.message}`);
    });
}
/**
 * Handle toggle_cue_subscription message - enable/disable a subscription
 */
function handleToggleCueSubscription(ctx, client, message) {
    const subscriptionId = message.subscriptionId;
    const enabled = message.enabled;
    if (!subscriptionId) {
        ctx.sendError(client, 'Missing subscriptionId', { requestId: message.requestId });
        return;
    }
    if (typeof enabled !== 'boolean') {
        ctx.sendError(client, 'Missing or invalid enabled flag', { requestId: message.requestId });
        return;
    }
    if (!ctx.callbacks.toggleCueSubscription) {
        ctx.sendError(client, 'Cue toggle not available', { requestId: message.requestId });
        return;
    }
    ctx.callbacks
        .toggleCueSubscription(subscriptionId, enabled)
        .then((success) => {
        ctx.send(client, {
            type: 'toggle_cue_subscription_result',
            success,
            subscriptionId,
            enabled,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to toggle Cue subscription: ${error.message}`, {
            requestId: message.requestId,
        });
    });
}
/**
 * Handle get_cue_activity message - fetch Cue activity log
 */
function handleGetCueActivity(ctx, client, message) {
    const sessionId = message.sessionId;
    const limit = message.limit ?? 50;
    if (!ctx.callbacks.getCueActivity) {
        ctx.sendError(client, 'Cue activity not available', { requestId: message.requestId });
        return;
    }
    ctx.callbacks
        .getCueActivity(sessionId, limit)
        .then((entries) => {
        ctx.send(client, {
            type: 'cue_activity',
            entries,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to get Cue activity: ${error.message}`, {
            requestId: message.requestId,
        });
    });
}
/**
 * Handle trigger_cue_subscription message - manually trigger a Cue subscription
 */
function handleTriggerCueSubscription(ctx, client, message) {
    const subscriptionName = message.subscriptionName;
    const prompt = message.prompt;
    if (typeof subscriptionName !== 'string' || subscriptionName.trim() === '') {
        ctx.sendError(client, 'Missing subscriptionName');
        return;
    }
    if (prompt !== undefined && typeof prompt !== 'string') {
        ctx.sendError(client, 'Invalid prompt: must be a string when provided');
        return;
    }
    if (!ctx.callbacks.triggerCueSubscription) {
        ctx.sendError(client, 'Cue trigger not available');
        return;
    }
    const rawSourceAgentId = message.sourceAgentId;
    if (rawSourceAgentId !== undefined && typeof rawSourceAgentId !== 'string') {
        ctx.sendError(client, 'Invalid sourceAgentId: must be a string when provided');
        return;
    }
    const sourceAgentId = rawSourceAgentId;
    ctx.callbacks
        .triggerCueSubscription(subscriptionName, prompt, sourceAgentId)
        .then((success) => {
        ctx.send(client, {
            type: 'trigger_cue_subscription_result',
            success,
            subscriptionName,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        logger_1.logger.error(`Failed to trigger Cue subscription: ${err.message}`, 'WebSocket');
        ctx.sendError(client, `Failed to trigger Cue subscription: ${err.message}`);
    });
}
/**
 * Handle cue_pipeline_list - return all named pipeline entries from
 * the on-disk cue-pipeline-layout.json. Pipelines are returned as
 * opaque JSON objects so the CLI doesn't need to share the editor's
 * full type tree to round-trip them.
 */
function handleCuePipelineList(ctx, client, message) {
    if (!ctx.callbacks.listCuePipelines) {
        ctx.sendError(client, 'Cue pipeline list not available');
        return;
    }
    ctx.callbacks
        .listCuePipelines()
        .then(({ pipelines }) => {
        ctx.send(client, {
            type: 'cue_pipeline_list_result',
            pipelines,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        logger_1.logger.error(`Failed to list Cue pipelines: ${err.message}`, 'WebSocket');
        ctx.sendError(client, `Failed to list Cue pipelines: ${err.message}`);
    });
}
/**
 * Handle cue_pipeline_get - fetch a single pipeline entry by name or
 * id. Missing entries respond with `pipeline: null` rather than an
 * error so scripts can treat "not found" as a normal value.
 */
function handleCuePipelineGet(ctx, client, message) {
    const identifier = message.identifier;
    if (typeof identifier !== 'string' || identifier.length === 0) {
        ctx.sendError(client, 'Missing identifier (pipeline name or id)');
        return;
    }
    if (!ctx.callbacks.getCuePipeline) {
        ctx.sendError(client, 'Cue pipeline get not available');
        return;
    }
    ctx.callbacks
        .getCuePipeline(identifier)
        .then((pipeline) => {
        ctx.send(client, {
            type: 'cue_pipeline_get_result',
            pipeline,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        logger_1.logger.error(`Failed to get Cue pipeline: ${err.message}`, 'WebSocket');
        ctx.sendError(client, `Failed to get Cue pipeline: ${err.message}`);
    });
}
/**
 * Handle cue_pipeline_set - add or replace a pipeline entry. The
 * callback returns a structured result so the CLI can map error codes
 * (already_exists / not_found / invalid_input / …) to non-zero exit
 * codes without parsing free-form messages.
 */
function handleCuePipelineSet(ctx, client, message) {
    const identifier = message.identifier;
    const pipeline = message.pipeline;
    const policyRaw = message.policy;
    if (typeof identifier !== 'string' || identifier.length === 0) {
        ctx.sendError(client, 'Missing identifier (pipeline name or id)');
        return;
    }
    if (policyRaw !== 'add' && policyRaw !== 'replace') {
        ctx.sendError(client, 'Invalid policy: must be "add" or "replace"');
        return;
    }
    if (pipeline === undefined || pipeline === null) {
        ctx.sendError(client, 'Missing pipeline payload');
        return;
    }
    if (!ctx.callbacks.setCuePipeline) {
        ctx.sendError(client, 'Cue pipeline set not available');
        return;
    }
    ctx.callbacks
        .setCuePipeline(identifier, pipeline, policyRaw)
        .then((result) => {
        ctx.send(client, {
            type: 'cue_pipeline_set_result',
            result,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        logger_1.logger.error(`Failed to set Cue pipeline: ${err.message}`, 'WebSocket');
        ctx.sendError(client, `Failed to set Cue pipeline: ${err.message}`);
    });
}
/**
 * Handle cue_pipeline_remove - delete a pipeline entry by name or id.
 */
function handleCuePipelineRemove(ctx, client, message) {
    const identifier = message.identifier;
    if (typeof identifier !== 'string' || identifier.length === 0) {
        ctx.sendError(client, 'Missing identifier (pipeline name or id)');
        return;
    }
    if (!ctx.callbacks.removeCuePipeline) {
        ctx.sendError(client, 'Cue pipeline remove not available');
        return;
    }
    ctx.callbacks
        .removeCuePipeline(identifier)
        .then((result) => {
        ctx.send(client, {
            type: 'cue_pipeline_remove_result',
            result,
            requestId: message.requestId,
            timestamp: Date.now(),
        });
    })
        .catch((error) => {
        const err = error instanceof Error ? error : new Error(String(error));
        logger_1.logger.error(`Failed to remove Cue pipeline: ${err.message}`, 'WebSocket');
        ctx.sendError(client, `Failed to remove Cue pipeline: ${err.message}`);
    });
}
