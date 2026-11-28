"use strict";
/**
 * Agents Collector
 *
 * Collects agent configurations and availability.
 * - No binary paths or installation locations are included
 * - Custom paths/args/env vars show only whether they're set, not values
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectAgents = collectAgents;
/**
 * Collect agent information with sensitive data stripped.
 * No binary paths, installation directories, or custom path values are included.
 */
async function collectAgents(agentDetector) {
    const result = {
        detectedAgents: [],
        customArgsSet: [],
        customEnvVarsSet: [],
    };
    if (!agentDetector) {
        return result;
    }
    // Get all detected agents
    const agents = await agentDetector.detectAgents();
    for (const agent of agents) {
        const agentInfo = {
            id: agent.id,
            name: agent.name,
            available: agent.available,
            customPath: agent.customPath ? '[SET]' : '[NOT SET]',
            customArgs: '[NOT SET]',
            hasCustomEnvVars: false,
            customEnvVarCount: 0,
            capabilities: agent.capabilities || {},
            hidden: agent.hidden,
        };
        // Check for config options (model, contextWindow, etc.)
        if (agent.configOptions) {
            agentInfo.configOptionsState = {};
            for (const option of agent.configOptions) {
                agentInfo.configOptionsState[option.key] = `[${option.type.toUpperCase()}]`;
            }
        }
        result.detectedAgents.push(agentInfo);
    }
    return result;
}
