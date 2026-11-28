"use strict";
/**
 * Model discovery over the WebSocket bridge: `list_agent_models`.
 *
 * The CLI half of the model pickers' list and their Refresh button
 * (`maestro-cli list models <provider> [--refresh]`). It runs the same
 * `discoverAgentModels()` the `agents:getModels` IPC handler does, so a
 * `--refresh` here also pushes the new list to every picker on screen.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleListAgentModels = handleListAgentModels;
const definitions_1 = require("../../../agents/definitions");
const model_discovery_1 = require("../../../agents/model-discovery");
const getters_1 = require("../../../stores/getters");
async function handleListAgentModels(ctx, client, message) {
    const type = 'list_agent_models_result';
    try {
        const agentId = typeof message.agentId === 'string' ? message.agentId.trim() : '';
        if (!agentId) {
            throw new Error('A provider id is required (for example: opencode, claude-code, codex).');
        }
        if (!definitions_1.AGENT_DEFINITIONS.some((agent) => agent.id === agentId)) {
            throw new Error(`Unknown provider "${agentId}".`);
        }
        const sshRemoteId = typeof message.sshRemoteId === 'string' && message.sshRemoteId.trim()
            ? message.sshRemoteId.trim()
            : undefined;
        const models = await (0, model_discovery_1.discoverAgentModels)({
            getAgentDetector: () => ctx.callbacks.getDebugPackageDeps?.()?.getAgentDetector() ?? null,
            getSshRemote: getters_1.getSshRemoteById,
        }, { agentId, forceRefresh: message.refresh === true, sshRemoteId });
        ctx.send(client, {
            type,
            success: true,
            agentId,
            sshRemoteId: sshRemoteId ?? null,
            models,
            requestId: message.requestId,
        });
    }
    catch (error) {
        ctx.send(client, {
            type,
            success: false,
            error: error instanceof Error ? error.message : String(error),
            requestId: message.requestId,
        });
    }
}
