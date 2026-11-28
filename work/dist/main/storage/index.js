"use strict";
/**
 * Agent Session Storage Module
 *
 * Exports all session storage implementations and provides
 * initialization for the storage registry.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GrokSessionStorage = exports.OmpSessionStorage = exports.CopilotSessionStorage = exports.FactoryDroidSessionStorage = exports.CodexSessionStorage = exports.OpenCodeSessionStorage = exports.ClaudeSessionStorage = void 0;
exports.initializeSessionStorages = initializeSessionStorages;
var claude_session_storage_1 = require("./claude-session-storage");
Object.defineProperty(exports, "ClaudeSessionStorage", { enumerable: true, get: function () { return claude_session_storage_1.ClaudeSessionStorage; } });
var opencode_session_storage_1 = require("./opencode-session-storage");
Object.defineProperty(exports, "OpenCodeSessionStorage", { enumerable: true, get: function () { return opencode_session_storage_1.OpenCodeSessionStorage; } });
var codex_session_storage_1 = require("./codex-session-storage");
Object.defineProperty(exports, "CodexSessionStorage", { enumerable: true, get: function () { return codex_session_storage_1.CodexSessionStorage; } });
var factory_droid_session_storage_1 = require("./factory-droid-session-storage");
Object.defineProperty(exports, "FactoryDroidSessionStorage", { enumerable: true, get: function () { return factory_droid_session_storage_1.FactoryDroidSessionStorage; } });
var copilot_session_storage_1 = require("./copilot-session-storage");
Object.defineProperty(exports, "CopilotSessionStorage", { enumerable: true, get: function () { return copilot_session_storage_1.CopilotSessionStorage; } });
var omp_session_storage_1 = require("./omp-session-storage");
Object.defineProperty(exports, "OmpSessionStorage", { enumerable: true, get: function () { return omp_session_storage_1.OmpSessionStorage; } });
var grok_session_storage_1 = require("./grok-session-storage");
Object.defineProperty(exports, "GrokSessionStorage", { enumerable: true, get: function () { return grok_session_storage_1.GrokSessionStorage; } });
const agents_1 = require("../agents");
const claude_session_storage_2 = require("./claude-session-storage");
const opencode_session_storage_2 = require("./opencode-session-storage");
const codex_session_storage_2 = require("./codex-session-storage");
const factory_droid_session_storage_2 = require("./factory-droid-session-storage");
const copilot_session_storage_2 = require("./copilot-session-storage");
const omp_session_storage_2 = require("./omp-session-storage");
const grok_session_storage_2 = require("./grok-session-storage");
/**
 * Initialize all session storage implementations.
 * Call this during application startup to register all storage providers.
 *
 * @param options - Optional configuration including shared stores
 */
function initializeSessionStorages(options) {
    (0, agents_1.registerSessionStorage)(new claude_session_storage_2.ClaudeSessionStorage(options?.claudeSessionOriginsStore));
    (0, agents_1.registerSessionStorage)(new opencode_session_storage_2.OpenCodeSessionStorage());
    (0, agents_1.registerSessionStorage)(new codex_session_storage_2.CodexSessionStorage());
    (0, agents_1.registerSessionStorage)(new factory_droid_session_storage_2.FactoryDroidSessionStorage());
    (0, agents_1.registerSessionStorage)(new copilot_session_storage_2.CopilotSessionStorage());
    (0, agents_1.registerSessionStorage)(new omp_session_storage_2.OmpSessionStorage());
    (0, agents_1.registerSessionStorage)(new grok_session_storage_2.GrokSessionStorage());
}
