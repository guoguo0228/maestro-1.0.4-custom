"use strict";
/**
 * Agents Module
 *
 * This module consolidates all agent-related functionality:
 * - Agent detection and configuration
 * - Agent definitions and types
 * - Agent capabilities
 * - Session storage interface
 * - Binary path probing
 *
 * Usage:
 * ```typescript
 * import { AgentDetector, AGENT_DEFINITIONS, getAgentCapabilities } from './agents';
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearStorageRegistry = exports.getAllSessionStorages = exports.hasSessionStorage = exports.getSessionStorage = exports.registerSessionStorage = exports.parseCodexMarkdownDoc = exports.getCodexPromptDirs = exports.getCodexSkillDirs = exports.getCodexHome = exports.discoverModelsFromLocalConfigs = exports.extractModelsFromConfig = exports.parseOpenCodeConfig = exports.getOpenCodeCommandDirs = exports.getOpenCodeConfigPaths = exports.findAllBinaryPaths = exports.checkBinaryExists = exports.probeUnixPathsAll = exports.probeUnixPaths = exports.probeWindowsPathsAll = exports.probeWindowsPaths = exports.checkCustomPath = exports.getExpandedEnv = exports.AgentDetector = exports.getVisibleAgentDefinitions = exports.getAgentIds = exports.getAgentDefinition = exports.AGENT_DEFINITIONS = exports.hasCapability = exports.getAgentCapabilities = exports.AGENT_CAPABILITIES = exports.DEFAULT_CAPABILITIES = void 0;
// ============ Capabilities ============
var capabilities_1 = require("./capabilities");
Object.defineProperty(exports, "DEFAULT_CAPABILITIES", { enumerable: true, get: function () { return capabilities_1.DEFAULT_CAPABILITIES; } });
Object.defineProperty(exports, "AGENT_CAPABILITIES", { enumerable: true, get: function () { return capabilities_1.AGENT_CAPABILITIES; } });
Object.defineProperty(exports, "getAgentCapabilities", { enumerable: true, get: function () { return capabilities_1.getAgentCapabilities; } });
Object.defineProperty(exports, "hasCapability", { enumerable: true, get: function () { return capabilities_1.hasCapability; } });
// ============ Definitions ============
var definitions_1 = require("./definitions");
Object.defineProperty(exports, "AGENT_DEFINITIONS", { enumerable: true, get: function () { return definitions_1.AGENT_DEFINITIONS; } });
Object.defineProperty(exports, "getAgentDefinition", { enumerable: true, get: function () { return definitions_1.getAgentDefinition; } });
Object.defineProperty(exports, "getAgentIds", { enumerable: true, get: function () { return definitions_1.getAgentIds; } });
Object.defineProperty(exports, "getVisibleAgentDefinitions", { enumerable: true, get: function () { return definitions_1.getVisibleAgentDefinitions; } });
// ============ Detector ============
var detector_1 = require("./detector");
Object.defineProperty(exports, "AgentDetector", { enumerable: true, get: function () { return detector_1.AgentDetector; } });
// ============ Path Prober ============
var path_prober_1 = require("./path-prober");
Object.defineProperty(exports, "getExpandedEnv", { enumerable: true, get: function () { return path_prober_1.getExpandedEnv; } });
Object.defineProperty(exports, "checkCustomPath", { enumerable: true, get: function () { return path_prober_1.checkCustomPath; } });
Object.defineProperty(exports, "probeWindowsPaths", { enumerable: true, get: function () { return path_prober_1.probeWindowsPaths; } });
Object.defineProperty(exports, "probeWindowsPathsAll", { enumerable: true, get: function () { return path_prober_1.probeWindowsPathsAll; } });
Object.defineProperty(exports, "probeUnixPaths", { enumerable: true, get: function () { return path_prober_1.probeUnixPaths; } });
Object.defineProperty(exports, "probeUnixPathsAll", { enumerable: true, get: function () { return path_prober_1.probeUnixPathsAll; } });
Object.defineProperty(exports, "checkBinaryExists", { enumerable: true, get: function () { return path_prober_1.checkBinaryExists; } });
Object.defineProperty(exports, "findAllBinaryPaths", { enumerable: true, get: function () { return path_prober_1.findAllBinaryPaths; } });
// ============ OpenCode Config ============
var opencode_config_1 = require("./opencode-config");
Object.defineProperty(exports, "getOpenCodeConfigPaths", { enumerable: true, get: function () { return opencode_config_1.getOpenCodeConfigPaths; } });
Object.defineProperty(exports, "getOpenCodeCommandDirs", { enumerable: true, get: function () { return opencode_config_1.getOpenCodeCommandDirs; } });
Object.defineProperty(exports, "parseOpenCodeConfig", { enumerable: true, get: function () { return opencode_config_1.parseOpenCodeConfig; } });
Object.defineProperty(exports, "extractModelsFromConfig", { enumerable: true, get: function () { return opencode_config_1.extractModelsFromConfig; } });
Object.defineProperty(exports, "discoverModelsFromLocalConfigs", { enumerable: true, get: function () { return opencode_config_1.discoverModelsFromLocalConfigs; } });
// ============ Codex Config ============
var codex_config_1 = require("./codex-config");
Object.defineProperty(exports, "getCodexHome", { enumerable: true, get: function () { return codex_config_1.getCodexHome; } });
Object.defineProperty(exports, "getCodexSkillDirs", { enumerable: true, get: function () { return codex_config_1.getCodexSkillDirs; } });
Object.defineProperty(exports, "getCodexPromptDirs", { enumerable: true, get: function () { return codex_config_1.getCodexPromptDirs; } });
Object.defineProperty(exports, "parseCodexMarkdownDoc", { enumerable: true, get: function () { return codex_config_1.parseCodexMarkdownDoc; } });
// ============ Session Storage ============
var session_storage_1 = require("./session-storage");
Object.defineProperty(exports, "registerSessionStorage", { enumerable: true, get: function () { return session_storage_1.registerSessionStorage; } });
Object.defineProperty(exports, "getSessionStorage", { enumerable: true, get: function () { return session_storage_1.getSessionStorage; } });
Object.defineProperty(exports, "hasSessionStorage", { enumerable: true, get: function () { return session_storage_1.hasSessionStorage; } });
Object.defineProperty(exports, "getAllSessionStorages", { enumerable: true, get: function () { return session_storage_1.getAllSessionStorages; } });
Object.defineProperty(exports, "clearStorageRegistry", { enumerable: true, get: function () { return session_storage_1.clearStorageRegistry; } });
