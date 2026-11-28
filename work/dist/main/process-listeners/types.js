"use strict";
/**
 * Type definitions for process event listeners.
 * Re-exports existing types and defines the dependency interface.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GROUP_CHAT_PREFIX = void 0;
// ==========================================================================
// Constants
// ==========================================================================
/**
 * Prefix for group chat session IDs.
 * Used for fast string check before expensive regex matching.
 * Session IDs starting with this prefix belong to group chat sessions.
 */
exports.GROUP_CHAT_PREFIX = 'group-chat-';
