"use strict";
/**
 * Agent ID Constants - Single Source of Truth
 *
 * This module defines the canonical list of all agent IDs in Maestro.
 * The ToolType union is derived from this array, ensuring type safety
 * and eliminating duplicate definitions.
 *
 * When adding a new agent, add its ID here. TypeScript will then
 * enforce updates in all dependent code (capabilities, parsers, storage, etc.).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_IDS = void 0;
exports.isValidAgentId = isValidAgentId;
/**
 * All known agent IDs in Maestro.
 * This is the single source of truth - ToolType is derived from this array.
 */
exports.AGENT_IDS = [
    'terminal',
    'claude-code',
    'codex',
    'gemini-cli',
    'antigravity',
    'deepseek-harness',
    'qwen3-coder',
    'opencode',
    'factory-droid',
    'hermes',
    'pi',
    'copilot-cli',
    'omp',
    'grok',
];
/**
 * Type guard to check if a string is a valid agent ID.
 * @param id - The string to check
 * @returns True if the string is a valid AgentId
 */
function isValidAgentId(id) {
    return exports.AGENT_IDS.includes(id);
}
