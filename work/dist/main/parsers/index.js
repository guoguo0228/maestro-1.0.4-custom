"use strict";
/**
 * Agent Output Parsers
 *
 * This module initializes and exports all output parser implementations.
 * Call initializeOutputParsers() at application startup to register
 * all available parsers.
 *
 * Usage:
 * ```typescript
 * import { initializeOutputParsers, getOutputParser } from './parsers';
 *
 * // At app startup
 * initializeOutputParsers();
 *
 * // Later, when processing agent output
 * const parser = getOutputParser('claude-code');
 * if (parser) {
 *   const event = parser.parseJsonLine(line);
 * }
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AntigravityOutputParser = exports.GrokOutputParser = exports.OmpOutputParser = exports.QwenOutputParser = exports.PiOutputParser = exports.CopilotOutputParser = exports.FactoryDroidOutputParser = exports.CodexOutputParser = exports.OpenCodeOutputParser = exports.ClaudeOutputParser = exports.SSH_ERROR_PATTERNS = exports.matchSshErrorPattern = exports.getSshErrorPatterns = exports.clearPatternRegistry = exports.registerErrorPatterns = exports.matchErrorPattern = exports.getErrorPatterns = exports.createOutputParser = exports.clearParserRegistry = exports.getAllOutputParsers = exports.hasOutputParser = exports.getOutputParser = exports.registerOutputParser = void 0;
exports.initializeOutputParsers = initializeOutputParsers;
// Re-export registry functions
var agent_output_parser_1 = require("./agent-output-parser");
Object.defineProperty(exports, "registerOutputParser", { enumerable: true, get: function () { return agent_output_parser_1.registerOutputParser; } });
Object.defineProperty(exports, "getOutputParser", { enumerable: true, get: function () { return agent_output_parser_1.getOutputParser; } });
Object.defineProperty(exports, "hasOutputParser", { enumerable: true, get: function () { return agent_output_parser_1.hasOutputParser; } });
Object.defineProperty(exports, "getAllOutputParsers", { enumerable: true, get: function () { return agent_output_parser_1.getAllOutputParsers; } });
Object.defineProperty(exports, "clearParserRegistry", { enumerable: true, get: function () { return agent_output_parser_1.clearParserRegistry; } });
// Re-export factory function
var parser_factory_1 = require("./parser-factory");
Object.defineProperty(exports, "createOutputParser", { enumerable: true, get: function () { return parser_factory_1.createOutputParser; } });
var error_patterns_1 = require("./error-patterns");
Object.defineProperty(exports, "getErrorPatterns", { enumerable: true, get: function () { return error_patterns_1.getErrorPatterns; } });
Object.defineProperty(exports, "matchErrorPattern", { enumerable: true, get: function () { return error_patterns_1.matchErrorPattern; } });
Object.defineProperty(exports, "registerErrorPatterns", { enumerable: true, get: function () { return error_patterns_1.registerErrorPatterns; } });
Object.defineProperty(exports, "clearPatternRegistry", { enumerable: true, get: function () { return error_patterns_1.clearPatternRegistry; } });
Object.defineProperty(exports, "getSshErrorPatterns", { enumerable: true, get: function () { return error_patterns_1.getSshErrorPatterns; } });
Object.defineProperty(exports, "matchSshErrorPattern", { enumerable: true, get: function () { return error_patterns_1.matchSshErrorPattern; } });
Object.defineProperty(exports, "SSH_ERROR_PATTERNS", { enumerable: true, get: function () { return error_patterns_1.SSH_ERROR_PATTERNS; } });
// Import parser implementations
const claude_output_parser_1 = require("./claude-output-parser");
const opencode_output_parser_1 = require("./opencode-output-parser");
const codex_output_parser_1 = require("./codex-output-parser");
const factory_droid_output_parser_1 = require("./factory-droid-output-parser");
const copilot_output_parser_1 = require("./copilot-output-parser");
const pi_output_parser_1 = require("./pi-output-parser");
const qwen_output_parser_1 = require("./qwen-output-parser");
const omp_output_parser_1 = require("./omp-output-parser");
const grok_output_parser_1 = require("./grok-output-parser");
const deepseek_harness_output_parser_1 = require("./deepseek-harness-output-parser");
const antigravity_output_parser_1 = require("./antigravity-output-parser");
const agent_output_parser_2 = require("./agent-output-parser");
const logger_1 = require("../utils/logger");
// Export parser classes for direct use if needed
var claude_output_parser_2 = require("./claude-output-parser");
Object.defineProperty(exports, "ClaudeOutputParser", { enumerable: true, get: function () { return claude_output_parser_2.ClaudeOutputParser; } });
var opencode_output_parser_2 = require("./opencode-output-parser");
Object.defineProperty(exports, "OpenCodeOutputParser", { enumerable: true, get: function () { return opencode_output_parser_2.OpenCodeOutputParser; } });
var codex_output_parser_2 = require("./codex-output-parser");
Object.defineProperty(exports, "CodexOutputParser", { enumerable: true, get: function () { return codex_output_parser_2.CodexOutputParser; } });
var factory_droid_output_parser_2 = require("./factory-droid-output-parser");
Object.defineProperty(exports, "FactoryDroidOutputParser", { enumerable: true, get: function () { return factory_droid_output_parser_2.FactoryDroidOutputParser; } });
var copilot_output_parser_2 = require("./copilot-output-parser");
Object.defineProperty(exports, "CopilotOutputParser", { enumerable: true, get: function () { return copilot_output_parser_2.CopilotOutputParser; } });
var pi_output_parser_2 = require("./pi-output-parser");
Object.defineProperty(exports, "PiOutputParser", { enumerable: true, get: function () { return pi_output_parser_2.PiOutputParser; } });
var qwen_output_parser_2 = require("./qwen-output-parser");
Object.defineProperty(exports, "QwenOutputParser", { enumerable: true, get: function () { return qwen_output_parser_2.QwenOutputParser; } });
var omp_output_parser_2 = require("./omp-output-parser");
Object.defineProperty(exports, "OmpOutputParser", { enumerable: true, get: function () { return omp_output_parser_2.OmpOutputParser; } });
var grok_output_parser_2 = require("./grok-output-parser");
Object.defineProperty(exports, "GrokOutputParser", { enumerable: true, get: function () { return grok_output_parser_2.GrokOutputParser; } });
var antigravity_output_parser_2 = require("./antigravity-output-parser");
Object.defineProperty(exports, "AntigravityOutputParser", { enumerable: true, get: function () { return antigravity_output_parser_2.AntigravityOutputParser; } });
const LOG_CONTEXT = '[OutputParsers]';
/**
 * Initialize all output parser implementations.
 * Call this at application startup to register all available parsers.
 */
function initializeOutputParsers() {
    // Clear any existing registrations (for testing/reloading)
    (0, agent_output_parser_2.clearParserRegistry)();
    // Register all parser implementations
    (0, agent_output_parser_2.registerOutputParser)(new claude_output_parser_1.ClaudeOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new opencode_output_parser_1.OpenCodeOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new codex_output_parser_1.CodexOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new factory_droid_output_parser_1.FactoryDroidOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new copilot_output_parser_1.CopilotOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new pi_output_parser_1.PiOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new qwen_output_parser_1.QwenOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new omp_output_parser_1.OmpOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new grok_output_parser_1.GrokOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new antigravity_output_parser_1.AntigravityOutputParser());
    (0, agent_output_parser_2.registerOutputParser)(new deepseek_harness_output_parser_1.DeepSeekHarnessOutputParser());
    // Log registered parsers for debugging
    const registeredParsers = (0, agent_output_parser_2.getAllOutputParsers)().map((p) => p.agentId);
    logger_1.logger.info(`Initialized output parsers: ${registeredParsers.join(', ')}`, LOG_CONTEXT);
}
