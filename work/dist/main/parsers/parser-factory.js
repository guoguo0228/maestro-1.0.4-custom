"use strict";
/**
 * Output Parser Factory
 *
 * Creates fresh parser instances per-process to avoid shared mutable state.
 * Parsers like CopilotOutputParser and CodexOutputParser track tool names
 * on the instance; sharing a singleton across concurrent sessions causes
 * cross-session state leakage.
 *
 * Use createOutputParser() when assigning a parser to a ManagedProcess.
 * Use getOutputParser() only for capability checks or read-only queries.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createOutputParser = createOutputParser;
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
const PARSER_CONSTRUCTORS = {
    'claude-code': () => new claude_output_parser_1.ClaudeOutputParser(),
    opencode: () => new opencode_output_parser_1.OpenCodeOutputParser(),
    codex: () => new codex_output_parser_1.CodexOutputParser(),
    'factory-droid': () => new factory_droid_output_parser_1.FactoryDroidOutputParser(),
    'copilot-cli': () => new copilot_output_parser_1.CopilotOutputParser(),
    pi: () => new pi_output_parser_1.PiOutputParser(),
    'qwen3-coder': () => new qwen_output_parser_1.QwenOutputParser(),
    omp: () => new omp_output_parser_1.OmpOutputParser(),
    grok: () => new grok_output_parser_1.GrokOutputParser(),
    'deepseek-harness': () => new deepseek_harness_output_parser_1.DeepSeekHarnessOutputParser(),
    antigravity: () => new antigravity_output_parser_1.AntigravityOutputParser(),
};
/**
 * Create a fresh output parser instance for a given agent type.
 * Each call returns a new instance so per-process mutable state
 * (e.g., tool name tracking) is session-isolated.
 */
function createOutputParser(agentId) {
    const factory = PARSER_CONSTRUCTORS[agentId];
    return factory ? factory() : null;
}
