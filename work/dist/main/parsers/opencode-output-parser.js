"use strict";
/**
 * OpenCode Output Parser
 *
 * Parses JSON output from OpenCode CLI (`opencode run --format json`).
 * OpenCode outputs JSONL with the following message types:
 *
 * - step_start: Beginning of an agent step (contains sessionID, part.type="step-start")
 * - reasoning: Model reasoning (contains part.text). Only emitted when `run` is
 *   given `--thinking`; without it OpenCode drops reasoning parts entirely.
 * - text: Text content (contains part.text, streaming response chunks)
 * - tool_use: Tool execution (contains part.tool, part.state with status/input/output)
 * - step_finish: End of step (contains part.reason, part.tokens with usage stats)
 *
 * Key schema details:
 * - Each message has: type, timestamp, sessionID, part
 * - Session IDs use camelCase: sessionID (not snake_case like Claude)
 * - Text is in part.text, not directly on message
 * - Token stats are in part.tokens: { input, output, reasoning, cache: { read, write } }
 * - Tool state has: status, input, output, title, metadata
 * - step_finish reason values: "stop" (complete), "tool-calls" (more work), "error"
 *
 * Verified against OpenCode CLI output (2025-12-16)
 * @see https://github.com/opencode-ai/opencode
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenCodeOutputParser = void 0;
const error_patterns_1 = require("./error-patterns");
const terminalFilter_1 = require("../utils/terminalFilter");
/**
 * OpenCode Output Parser Implementation
 *
 * Transforms OpenCode's JSON format into normalized ParsedEvents.
 * Verified against actual OpenCode CLI output (2025-12-16).
 */
class OpenCodeOutputParser {
    constructor() {
        this.agentId = 'opencode';
    }
    /**
     * Parse a single JSON line from OpenCode output
     *
     * OpenCode message types (verified 2025-12-16):
     * - { type: 'step_start', sessionID, part: { type: 'step-start' } }
     * - { type: 'text', sessionID, part: { text, type: 'text' } }
     * - { type: 'tool_use', sessionID, part: { tool, state: { status, input, output }, type: 'tool' } }
     * - { type: 'step_finish', sessionID, part: { reason, tokens, type: 'step-finish' } }
     */
    /**
     * Parse a single JSON line from OpenCode output.
     * Delegates to parseJsonObject after JSON.parse.
     */
    parseJsonLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            return this.parseJsonObject(JSON.parse(line));
        }
        catch {
            // Not valid JSON - return as raw text event
            return {
                type: 'text',
                text: line,
                raw: line,
            };
        }
    }
    /**
     * Parse a pre-parsed JSON object into a normalized event.
     * Core logic extracted from parseJsonLine to avoid redundant JSON.parse calls.
     */
    parseJsonObject(parsed) {
        if (!parsed || typeof parsed !== 'object') {
            return null;
        }
        return this.transformMessage(parsed);
    }
    /**
     * Transform a parsed OpenCode message into a normalized ParsedEvent
     */
    transformMessage(msg) {
        // Handle step_start messages (session initialization)
        if (msg.type === 'step_start') {
            return {
                type: 'init',
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Handle reasoning messages (model thinking). Forwarded as a partial text
        // event tagged isReasoning, which StdoutHandler routes to the Thinking
        // stream and keeps out of streamedText (the final answer). Like `text`,
        // OpenCode sends each reasoning part as one complete event.
        if (msg.type === 'reasoning') {
            const text = msg.part?.text;
            if (!text) {
                return { type: 'system', sessionId: msg.sessionID, raw: msg };
            }
            return {
                type: 'text',
                text,
                isPartial: true,
                isReasoning: true,
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Handle text messages (final response content)
        // OpenCode sends text as a single complete event (not streamed chunks) -
        // time.start === time.end in practice. Emitting as 'result' ensures it flows
        // through the result path and does NOT appear as thinking-stream content.
        if (msg.type === 'text') {
            return {
                type: 'result',
                text: msg.part?.text || '',
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Handle tool_use messages
        // Tool info is in part.tool (tool name) and part.state (execution state)
        if (msg.type === 'tool_use') {
            return {
                type: 'tool_use',
                toolName: msg.part?.tool,
                toolState: msg.part?.state,
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Handle step_finish messages (step completion with token stats)
        // part.reason indicates: "stop" (final), "tool-calls" (more work), "error"
        // NOTE: The actual response text arrives in a 'text' event (type: 'result') BEFORE
        // step_finish. step_finish is used only for usage stats, not for result emission.
        if (msg.type === 'step_finish') {
            const event = {
                type: 'system',
                sessionId: msg.sessionID,
                raw: msg,
            };
            // Extract usage stats if present
            const usage = this.extractUsageFromRaw(msg);
            if (usage) {
                event.usage = usage;
            }
            return event;
        }
        // Handle error messages (e.g., { type: "error", error: { name: "APIError", data: { message: "..." } } })
        // These should NOT emit text data - they're handled by detectErrorFromLine
        if (msg.type === 'error' || msg.error) {
            // Extract human-readable message for display if available
            let errorMessage = '';
            const errorObj = msg.error;
            if (typeof errorObj === 'string') {
                errorMessage = errorObj;
            }
            else if (errorObj && typeof errorObj === 'object') {
                if (errorObj.data?.message) {
                    errorMessage = errorObj.data.message;
                }
                else if (errorObj.message) {
                    errorMessage = errorObj.message;
                }
            }
            return {
                type: 'error',
                text: errorMessage,
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Handle messages with only session info or other types
        if (msg.sessionID) {
            return {
                type: 'system',
                sessionId: msg.sessionID,
                raw: msg,
            };
        }
        // Default: preserve as system event
        return {
            type: 'system',
            raw: msg,
        };
    }
    /**
     * Extract usage statistics from raw OpenCode message
     * OpenCode tokens structure: { input, output, reasoning, cache: { read, write } }
     */
    extractUsageFromRaw(msg) {
        if (!msg.part?.tokens) {
            return null;
        }
        const tokens = msg.part.tokens;
        return {
            inputTokens: tokens.input || 0,
            outputTokens: tokens.output || 0,
            cacheReadTokens: tokens.cache?.read || 0,
            cacheCreationTokens: tokens.cache?.write || 0,
            // OpenCode provides cost per step in part.cost (in dollars)
            costUsd: msg.part.cost || 0,
        };
    }
    /**
     * Per-call timing for token speed. One OpenCode step is one model call:
     * `step_start` opens it and `step_finish` carries its tokens. A step that
     * ran a tool reports its tokens only after the tool finished, so its window
     * includes tool time; such a step is discarded rather than reported slow.
     */
    extractCallTiming(raw) {
        if (!raw || typeof raw !== 'object')
            return null;
        const msg = raw;
        if (msg.type === 'step_start')
            return { kind: 'start' };
        if (msg.type === 'tool_use')
            return { kind: 'discard' };
        if (msg.type !== 'step_finish' || msg.part?.reason === 'error')
            return null;
        const tokens = msg.part?.tokens;
        if (!tokens)
            return null;
        return {
            kind: 'end',
            inputTokens: (tokens.input || 0) + (tokens.cache?.read || 0) + (tokens.cache?.write || 0),
            outputTokens: (tokens.output || 0) + (tokens.reasoning || 0),
        };
    }
    /**
     * Check if an event is a final result message
     */
    isResultMessage(event) {
        return event.type === 'result';
    }
    /**
     * Extract session ID from an event
     */
    extractSessionId(event) {
        return event.sessionId || null;
    }
    /**
     * Extract usage statistics from an event
     */
    extractUsage(event) {
        return event.usage || null;
    }
    /**
     * Extract slash commands from an event
     * NOTE: OpenCode slash command support is unverified
     */
    extractSlashCommands(event) {
        return event.slashCommands || null;
    }
    /**
     * Detect an error from a line of agent output.
     * Delegates to detectErrorFromParsed after JSON.parse.
     */
    detectErrorFromLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            const error = this.detectErrorFromParsed(JSON.parse(line));
            if (error) {
                error.raw = { ...error.raw, errorLine: line };
            }
            return error;
        }
        catch {
            // Not JSON - skip pattern matching entirely
            return null;
        }
    }
    /**
     * Detect an error from a pre-parsed JSON object.
     * Core logic extracted from detectErrorFromLine to avoid redundant JSON.parse calls.
     */
    detectErrorFromParsed(parsed) {
        if (!parsed || typeof parsed !== 'object') {
            return null;
        }
        const obj = parsed;
        let errorText = null;
        let parsedJson = null;
        // OpenCode error format: { type: "error", error: { name: "APIError", data: { message: "..." }, ... } }
        if (obj.type === 'error' && obj.error) {
            parsedJson = parsed;
            const errorObj = obj.error;
            if (errorObj.data?.message) {
                errorText = errorObj.data.message;
            }
            else if (errorObj.message) {
                errorText = errorObj.message;
            }
            else if (errorObj.responseBody?.error
                ?.message) {
                errorText = errorObj.responseBody.error.message;
            }
            else if (typeof obj.error === 'string') {
                errorText = obj.error;
            }
        }
        // Simple error format: { error: "message" }
        else if (typeof obj.error === 'string') {
            errorText = obj.error;
            parsedJson = parsed;
        }
        // Alternative format: { type: "error", message: "..." }
        else if (obj.type === 'error' && obj.message) {
            errorText = obj.message;
            parsedJson = parsed;
        }
        if (!errorText) {
            return null;
        }
        const patterns = (0, error_patterns_1.getErrorPatterns)(this.agentId);
        const match = (0, error_patterns_1.matchErrorPattern)(patterns, errorText);
        if (match) {
            return {
                type: match.type,
                message: match.message,
                recoverable: match.recoverable,
                agentId: this.agentId,
                timestamp: Date.now(),
                parsedJson,
            };
        }
        if (parsedJson) {
            return {
                type: 'unknown',
                message: errorText,
                recoverable: true,
                agentId: this.agentId,
                timestamp: Date.now(),
                parsedJson,
            };
        }
        return null;
    }
    /**
     * Detect an error from process exit information
     */
    detectErrorFromExit(exitCode, stderr, stdout) {
        // OpenCode quirk: sometimes exits with code 0 even on errors (e.g., invalid provider)
        // If exit code is 0 but there's stderr content and no stdout, treat as error
        const hasStderr = stderr?.trim().length > 0;
        const hasStdout = stdout?.trim().length > 0;
        if (exitCode === 0 && hasStderr && !hasStdout) {
            // Check stderr for known error patterns (strip ANSI codes first)
            const cleanedStderrForPatterns = (0, terminalFilter_1.stripAllAnsiCodes)(stderr);
            const patterns = (0, error_patterns_1.getErrorPatterns)(this.agentId);
            const match = (0, error_patterns_1.matchErrorPattern)(patterns, cleanedStderrForPatterns);
            if (match) {
                return {
                    type: match.type,
                    message: match.message,
                    recoverable: match.recoverable,
                    agentId: this.agentId,
                    timestamp: Date.now(),
                    raw: {
                        exitCode,
                        stderr,
                        stdout,
                    },
                };
            }
            // No pattern matched but stderr with no stdout is suspicious
            // Strip ANSI codes and extract the actual error message from stderr
            const cleanedStderr = (0, terminalFilter_1.stripAllAnsiCodes)(stderr);
            const stderrLines = cleanedStderr.trim().split('\n');
            // Look for actual error messages, skipping:
            // - Source code lines (e.g., "847 |     const provider = ...")
            // - Empty lines
            // - Lines that are just variable assignments or code
            const meaningfulLine = stderrLines.find((line) => {
                const trimmed = line.trim();
                // Skip empty or very short lines
                if (trimmed.length < 10)
                    return false;
                // Skip source code context lines (numbered lines like "847 |")
                if (trimmed.match(/^\d+\s*\|/))
                    return false;
                // Skip lines that look like code (assignments, function calls without error keywords)
                if (trimmed.match(/^(const|let|var|if|for|while|return|function)\s+/))
                    return false;
                // Skip lines that are just variable references
                if (trimmed.match(/^[a-zA-Z_][a-zA-Z0-9_]*\s*(=|\.)/))
                    return false;
                // Prefer lines with error-like keywords
                if (trimmed.match(/error|fail|invalid|not found|unknown|cannot|unable/i))
                    return true;
                // Accept other non-code looking lines
                return !trimmed.match(/^\s*[{}\[\]();,]\s*$/);
            }) ||
                stderrLines.find((line) => 
                // Fallback: find any line that's not obviously code
                line.trim().length > 10 && !line.match(/^\s*\d+\s*\|/)) ||
                'Unknown error (check stderr)';
            return {
                type: 'agent_crashed',
                message: `OpenCode failed: ${meaningfulLine.trim().substring(0, 200)}`,
                recoverable: true,
                agentId: this.agentId,
                timestamp: Date.now(),
                raw: {
                    exitCode,
                    stderr,
                    stdout,
                },
            };
        }
        // Exit code 0 with stdout is success
        if (exitCode === 0) {
            return null;
        }
        // Check stderr and stdout for error patterns
        const combined = `${stderr}\n${stdout}`;
        const patterns = (0, error_patterns_1.getErrorPatterns)(this.agentId);
        const match = (0, error_patterns_1.matchErrorPattern)(patterns, combined);
        if (match) {
            return {
                type: match.type,
                message: match.message,
                recoverable: match.recoverable,
                agentId: this.agentId,
                timestamp: Date.now(),
                raw: {
                    exitCode,
                    stderr,
                    stdout,
                },
            };
        }
        // Non-zero exit with no recognized pattern - treat as crash
        // Include stderr in the message if available for better debugging
        const stderrPreview = stderr?.trim()
            ? `: ${stderr.trim().split('\n')[0].substring(0, 200)}`
            : '';
        return {
            type: 'agent_crashed',
            message: `Agent exited with code ${exitCode}${stderrPreview}`,
            recoverable: true,
            agentId: this.agentId,
            timestamp: Date.now(),
            raw: {
                exitCode,
                stderr,
                stdout,
            },
        };
    }
}
exports.OpenCodeOutputParser = OpenCodeOutputParser;
