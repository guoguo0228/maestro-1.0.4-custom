"use strict";
/**
 * Centralized Store Management
 *
 * This module provides the public API for all store operations:
 * - Type definitions (from ./types)
 * - Store initialization (from ./instances)
 * - Store getters (from ./getters)
 * - Utility functions (from ./utils)
 * - Default values (from ./defaults)
 *
 * IMPORTANT: initializeStores() MUST be called before accessing any store.
 * The app.setPath('userData', ...) calls MUST happen before initialization.
 *
 * Directory structure:
 * ├── index.ts      - Public API (this file)
 * ├── types.ts      - Type definitions for all stores
 * ├── defaults.ts   - Default values for all stores
 * ├── instances.ts  - Store instance management and initialization
 * ├── getters.ts    - Public getter functions
 * └── utils.ts      - Utility functions
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_SESSION_ORIGINS_DEFAULTS = exports.CLAUDE_SESSION_ORIGINS_DEFAULTS = exports.WINDOW_STATE_DEFAULTS = exports.AGENT_CAPABILITIES_DEFAULTS = exports.AGENT_CONFIGS_DEFAULTS = exports.GROUPS_DEFAULTS = exports.SESSIONS_DEFAULTS = exports.SETTINGS_DEFAULTS = exports.getEarlySettings = exports.getCustomSyncPath = exports.getDefaultShell = exports.getSshRemoteById = exports.getProductionDataPath = exports.getSyncPath = exports.getAgentSessionOriginsStore = exports.getClaudeSessionOriginsStore = exports.getWindowStateStore = exports.getAgentCapabilitiesStore = exports.getAgentConfigsStore = exports.getGroupsStore = exports.getSessionsStore = exports.getSettingsStore = exports.getBootstrapStore = exports.flushPendingSessionWritesSync = exports.flushPendingSessionWrites = exports.initializeStores = void 0;
// ============================================================================
// Type Definitions
// ============================================================================
__exportStar(require("./types"), exports);
// ============================================================================
// Store Initialization
// ============================================================================
var instances_1 = require("./instances");
Object.defineProperty(exports, "initializeStores", { enumerable: true, get: function () { return instances_1.initializeStores; } });
Object.defineProperty(exports, "flushPendingSessionWrites", { enumerable: true, get: function () { return instances_1.flushPendingSessionWrites; } });
Object.defineProperty(exports, "flushPendingSessionWritesSync", { enumerable: true, get: function () { return instances_1.flushPendingSessionWritesSync; } });
// ============================================================================
// Store Getters
// ============================================================================
var getters_1 = require("./getters");
Object.defineProperty(exports, "getBootstrapStore", { enumerable: true, get: function () { return getters_1.getBootstrapStore; } });
Object.defineProperty(exports, "getSettingsStore", { enumerable: true, get: function () { return getters_1.getSettingsStore; } });
Object.defineProperty(exports, "getSessionsStore", { enumerable: true, get: function () { return getters_1.getSessionsStore; } });
Object.defineProperty(exports, "getGroupsStore", { enumerable: true, get: function () { return getters_1.getGroupsStore; } });
Object.defineProperty(exports, "getAgentConfigsStore", { enumerable: true, get: function () { return getters_1.getAgentConfigsStore; } });
Object.defineProperty(exports, "getAgentCapabilitiesStore", { enumerable: true, get: function () { return getters_1.getAgentCapabilitiesStore; } });
Object.defineProperty(exports, "getWindowStateStore", { enumerable: true, get: function () { return getters_1.getWindowStateStore; } });
Object.defineProperty(exports, "getClaudeSessionOriginsStore", { enumerable: true, get: function () { return getters_1.getClaudeSessionOriginsStore; } });
Object.defineProperty(exports, "getAgentSessionOriginsStore", { enumerable: true, get: function () { return getters_1.getAgentSessionOriginsStore; } });
Object.defineProperty(exports, "getSyncPath", { enumerable: true, get: function () { return getters_1.getSyncPath; } });
Object.defineProperty(exports, "getProductionDataPath", { enumerable: true, get: function () { return getters_1.getProductionDataPath; } });
Object.defineProperty(exports, "getSshRemoteById", { enumerable: true, get: function () { return getters_1.getSshRemoteById; } });
// ============================================================================
// Utility Functions
// ============================================================================
var utils_1 = require("./utils");
Object.defineProperty(exports, "getDefaultShell", { enumerable: true, get: function () { return utils_1.getDefaultShell; } });
Object.defineProperty(exports, "getCustomSyncPath", { enumerable: true, get: function () { return utils_1.getCustomSyncPath; } });
Object.defineProperty(exports, "getEarlySettings", { enumerable: true, get: function () { return utils_1.getEarlySettings; } });
// ============================================================================
// Default Values (for testing or external use)
// ============================================================================
var defaults_1 = require("./defaults");
Object.defineProperty(exports, "SETTINGS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.SETTINGS_DEFAULTS; } });
Object.defineProperty(exports, "SESSIONS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.SESSIONS_DEFAULTS; } });
Object.defineProperty(exports, "GROUPS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.GROUPS_DEFAULTS; } });
Object.defineProperty(exports, "AGENT_CONFIGS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.AGENT_CONFIGS_DEFAULTS; } });
Object.defineProperty(exports, "AGENT_CAPABILITIES_DEFAULTS", { enumerable: true, get: function () { return defaults_1.AGENT_CAPABILITIES_DEFAULTS; } });
Object.defineProperty(exports, "WINDOW_STATE_DEFAULTS", { enumerable: true, get: function () { return defaults_1.WINDOW_STATE_DEFAULTS; } });
Object.defineProperty(exports, "CLAUDE_SESSION_ORIGINS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.CLAUDE_SESSION_ORIGINS_DEFAULTS; } });
Object.defineProperty(exports, "AGENT_SESSION_ORIGINS_DEFAULTS", { enumerable: true, get: function () { return defaults_1.AGENT_SESSION_ORIGINS_DEFAULTS; } });
