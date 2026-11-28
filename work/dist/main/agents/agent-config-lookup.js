"use strict";
/**
 * Per-agent config/env-var lookup, read from the agent configs store.
 *
 * Extracted out of main/index.ts (Phase 5 refactoring) rather than into the
 * IPC bootstrap module specifically, because it's read from both
 * setupIpcHandlers() AND unscoped Cue-construction code inside
 * app.whenReady() - it isn't exclusively an IPC-bootstrap concern.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAgentConfigLookup = createAgentConfigLookup;
function createAgentConfigLookup(agentConfigsStore) {
    const getAgentConfigForAgent = (agentId) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        return allConfigs[agentId] || {};
    };
    const getCustomEnvVarsForAgent = (agentId) => getAgentConfigForAgent(agentId).customEnvVars;
    return { getAgentConfigForAgent, getCustomEnvVarsForAgent };
}
