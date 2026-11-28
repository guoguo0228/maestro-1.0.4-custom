"use strict";
/**
 * Agent Output Parser Interface
 *
 * This module defines the abstract interface for parsing AI agent output.
 * Different agents (Claude Code, OpenCode, etc.) have different JSON schemas
 * and output formats. This interface provides a common abstraction layer.
 *
 * Usage:
 * ```typescript
 * const parser = getOutputParser('claude-code');
 * for (const line of jsonLines) {
 *   const event = parser.parseJsonLine(line);
 *   if (event) {
 *     // Handle normalized event
 *   }
 * }
 * ```
 *
 * Error Detection:
 * ```typescript
 * const parser = getOutputParser('claude-code');
 * const error = parser.detectError(line);
 * if (error) {
 *   // Handle agent error (auth, rate limit, etc.)
 * }
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerOutputParser = registerOutputParser;
exports.getOutputParser = getOutputParser;
exports.hasOutputParser = hasOutputParser;
exports.getAllOutputParsers = getAllOutputParsers;
exports.clearParserRegistry = clearParserRegistry;
const agentIds_1 = require("../../shared/agentIds");
/**
 * Type guard to validate if a string is a valid ToolType.
 * Delegates to the single source of truth in shared/agentIds.ts.
 * @param id - The string to check
 * @returns True if the string is a valid ToolType
 */
function isValidToolType(id) {
    return (0, agentIds_1.isValidAgentId)(id);
}
/**
 * Registry of output parser implementations
 * Maps agent IDs to their parser implementations
 */
const parserRegistry = new Map();
/**
 * Register an output parser implementation
 * @param parser - The parser implementation to register
 */
function registerOutputParser(parser) {
    parserRegistry.set(parser.agentId, parser);
}
/**
 * Get the output parser implementation for an agent
 * @param agentId - The agent ID (must be a valid ToolType)
 * @returns The parser implementation or null if not available or invalid agent ID
 */
function getOutputParser(agentId) {
    if (!isValidToolType(agentId)) {
        return null;
    }
    return parserRegistry.get(agentId) || null;
}
/**
 * Check if an agent has output parser support
 * @internal Primarily used for testing - consider using getOutputParser() !== null instead
 * @param agentId - The agent ID (must be a valid ToolType)
 * @returns True if the agent has a registered parser, false for invalid agent IDs
 */
function hasOutputParser(agentId) {
    if (!isValidToolType(agentId)) {
        return false;
    }
    return parserRegistry.has(agentId);
}
/**
 * Get all registered parser implementations
 * @internal Primarily used for logging and testing - not intended for production use
 * @returns Array of all registered parser implementations
 */
function getAllOutputParsers() {
    return Array.from(parserRegistry.values());
}
/**
 * Clear the parser registry
 * @internal Exposed for testing only - do not use in production code
 */
function clearParserRegistry() {
    parserRegistry.clear();
}
