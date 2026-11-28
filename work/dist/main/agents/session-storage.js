"use strict";
/**
 * Agent Session Storage Interface
 *
 * This module defines the abstract interface for agent session storage.
 * Different AI agents (Claude Code, OpenCode, etc.) store their sessions
 * differently. This interface provides a common abstraction layer.
 *
 * Usage:
 * ```typescript
 * const storage = getSessionStorage('claude-code');
 * if (storage) {
 *   const sessions = await storage.listSessions('/path/to/project');
 * }
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSessionStorage = registerSessionStorage;
exports.getSessionStorage = getSessionStorage;
exports.hasSessionStorage = hasSessionStorage;
exports.getAllSessionStorages = getAllSessionStorages;
exports.clearStorageRegistry = clearStorageRegistry;
const agentIds_1 = require("../../shared/agentIds");
const logger_1 = require("../utils/logger");
const LOG_CONTEXT = '[AgentSessionStorage]';
/**
 * Registry of session storage implementations
 * Maps agent IDs to their storage implementations
 */
const storageRegistry = new Map();
/**
 * Register a session storage implementation
 * @param storage - The storage implementation to register
 */
function registerSessionStorage(storage) {
    storageRegistry.set(storage.agentId, storage);
}
/**
 * Get the session storage implementation for an agent
 * @param agentId - The agent ID
 * @returns The storage implementation or null if not available
 */
function getSessionStorage(agentId) {
    const storage = storageRegistry.get(agentId);
    if (!storage) {
        // Warn if this is an unrecognized agent ID (not one of our known agents)
        if (!(0, agentIds_1.isValidAgentId)(agentId)) {
            logger_1.logger.warn(`Unrecognized agent ID requested for session storage: "${agentId}"`, LOG_CONTEXT);
        }
    }
    return storage || null;
}
/**
 * Check if an agent has session storage support
 * @param agentId - The agent ID
 * @returns True if the agent supports session storage
 */
function hasSessionStorage(agentId) {
    return storageRegistry.has(agentId);
}
/**
 * Get all registered storage implementations
 * @returns Array of all registered storage implementations
 */
function getAllSessionStorages() {
    return Array.from(storageRegistry.values());
}
/**
 * Clear the storage registry (primarily for testing)
 */
function clearStorageRegistry() {
    storageRegistry.clear();
}
