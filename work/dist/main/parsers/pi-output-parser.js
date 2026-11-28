"use strict";
/**
 * Parser for Pi's documented JSONL protocol (`pi --mode json -p ...`).
 *
 * @see https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/json.md
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PiOutputParser = void 0;
exports.piFamilyCallTiming = piFamilyCallTiming;
const error_patterns_1 = require("./error-patterns");
const terminalFilter_1 = require("../utils/terminalFilter");
/**
 * Per-call timing for token speed, shared by Pi and Oh My Pi (same JSON event
 * protocol). A call starts when a turn starts or a tool result is handed back
 * (`turn_start`, `tool_execution_end`, a user `message_end`) and ends at the
 * assistant `message_end`, whose `usage` is that one call's. Tools run AFTER
 * the assistant message ends, so tool time never lands inside a call window.
 */
function piFamilyCallTiming(raw) {
    if (!raw || typeof raw !== 'object')
        return null;
    const event = raw;
    switch (event.type) {
        case 'agent_start':
        case 'turn_start':
        case 'tool_execution_end':
            return { kind: 'start' };
        case 'message_end': {
            const message = event.message;
            if (message?.role === 'user')
                return { kind: 'start' };
            if (message?.role !== 'assistant' || !message.usage)
                return null;
            const usage = message.usage;
            return {
                kind: 'end',
                model: typeof message.model === 'string' ? message.model : undefined,
                inputTokens: (usage.input || 0) + (usage.cacheRead || 0) + (usage.cacheWrite || 0),
                outputTokens: usage.output || 0,
            };
        }
        default:
            return null;
    }
}
class PiOutputParser {
    constructor() {
        this.agentId = 'pi';
    }
    parseJsonLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            return this.parseJsonObject(JSON.parse(line));
        }
        catch {
            return {
                type: 'text',
                text: line,
                raw: line,
            };
        }
    }
    parseJsonObject(parsed) {
        if (!parsed || typeof parsed !== 'object') {
            return null;
        }
        const event = parsed;
        const sessionId = event.sessionId || event.session_id || (event.type === 'session' ? event.id : undefined);
        if (event.error || event.message?.errorMessage) {
            return {
                type: 'error',
                text: this.extractErrorText(event),
                sessionId,
                raw: event,
            };
        }
        switch (event.type) {
            case 'session':
                return { type: 'init', sessionId, raw: event };
            case 'message_update': {
                const update = event.assistantMessageEvent;
                if (update?.type === 'text_delta') {
                    return {
                        type: 'text',
                        text: update.delta || '',
                        sessionId,
                        isPartial: true,
                        raw: event,
                    };
                }
                if (update?.type === 'thinking_delta') {
                    return {
                        type: 'text',
                        text: update.delta || '',
                        sessionId,
                        isPartial: true,
                        isReasoning: true,
                        raw: event,
                    };
                }
                return { type: 'system', sessionId, raw: event };
            }
            case 'message_end':
                if (event.message?.role === 'assistant') {
                    return {
                        type: 'usage',
                        sessionId,
                        usage: this.extractUsageFromMessage(event.message),
                        raw: event,
                    };
                }
                return { type: 'system', sessionId, raw: event };
            case 'agent_end': {
                if (event.willRetry) {
                    return { type: 'system', sessionId, raw: event };
                }
                const finalMessage = this.findFinalAssistantMessage(event.messages);
                if (finalMessage?.errorMessage) {
                    return {
                        type: 'error',
                        text: finalMessage.errorMessage,
                        sessionId,
                        raw: event,
                    };
                }
                return {
                    type: 'result',
                    text: finalMessage ? this.extractMessageText(finalMessage) : '',
                    sessionId,
                    raw: event,
                };
            }
            case 'tool_execution_start':
                return {
                    type: 'tool_use',
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    toolState: { status: 'running', input: event.args },
                    sessionId,
                    raw: event,
                };
            case 'tool_execution_update':
                return {
                    type: 'tool_use',
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    toolState: { status: 'running', output: event.partialResult },
                    sessionId,
                    raw: event,
                };
            case 'tool_execution_end':
                return {
                    type: 'tool_use',
                    toolCallId: event.toolCallId,
                    toolName: event.toolName,
                    toolState: {
                        status: event.isError ? 'failed' : 'completed',
                        output: event.result,
                    },
                    sessionId,
                    raw: event,
                };
            default:
                return { type: 'system', sessionId, raw: event };
        }
    }
    isResultMessage(event) {
        return event.type === 'result';
    }
    extractSessionId(event) {
        return event.sessionId || null;
    }
    extractCallTiming(raw) {
        return piFamilyCallTiming(raw);
    }
    extractUsage(event) {
        return event.usage || null;
    }
    extractSlashCommands(event) {
        return event.slashCommands || null;
    }
    detectErrorFromLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            return this.detectErrorFromParsed(JSON.parse(line));
        }
        catch {
            return null;
        }
    }
    detectErrorFromParsed(parsed) {
        if (!parsed || typeof parsed !== 'object') {
            return null;
        }
        const event = parsed;
        const errorText = this.extractErrorText(event);
        if (!errorText) {
            return null;
        }
        const match = (0, error_patterns_1.matchErrorPattern)((0, error_patterns_1.getErrorPatterns)(this.agentId), errorText, { minLength: 0 });
        return {
            type: match?.type || 'unknown',
            message: match?.message || errorText,
            recoverable: match?.recoverable ?? true,
            agentId: this.agentId,
            timestamp: Date.now(),
            parsedJson: parsed,
        };
    }
    detectErrorFromExit(exitCode, stderr, stdout) {
        if (exitCode === 0) {
            return null;
        }
        const cleanedOutput = (0, terminalFilter_1.stripAllAnsiCodes)(`${stderr}\n${stdout}`).trim();
        const match = (0, error_patterns_1.matchErrorPattern)((0, error_patterns_1.getErrorPatterns)(this.agentId), cleanedOutput, {
            minLength: 0,
        });
        return {
            type: match?.type || 'agent_crashed',
            message: match?.message ||
                `Pi exited with code ${exitCode}${cleanedOutput ? `: ${cleanedOutput.split('\n')[0]}` : ''}`,
            recoverable: match?.recoverable ?? true,
            agentId: this.agentId,
            timestamp: Date.now(),
            raw: { exitCode, stderr, stdout },
        };
    }
    extractMessageText(message) {
        if (typeof message.content === 'string') {
            return message.content;
        }
        if (!Array.isArray(message.content)) {
            return '';
        }
        return message.content
            .filter((block) => block.type === 'text')
            .map((block) => block.text || '')
            .join('');
    }
    findFinalAssistantMessage(messages) {
        if (!messages) {
            return undefined;
        }
        for (let index = messages.length - 1; index >= 0; index--) {
            if (messages[index].role === 'assistant') {
                return messages[index];
            }
        }
        return undefined;
    }
    extractUsageFromMessage(message) {
        const usage = message.usage;
        if (!usage) {
            return undefined;
        }
        return {
            inputTokens: usage.input || 0,
            outputTokens: usage.output || 0,
            cacheReadTokens: usage.cacheRead || 0,
            cacheCreationTokens: usage.cacheWrite || 0,
            costUsd: typeof usage.cost === 'number' ? usage.cost : usage.cost?.total || 0,
        };
    }
    extractErrorText(event) {
        if (event.message?.errorMessage) {
            return event.message.errorMessage;
        }
        const finalMessage = this.findFinalAssistantMessage(event.messages);
        if (finalMessage?.errorMessage) {
            return finalMessage.errorMessage;
        }
        if (typeof event.error === 'string') {
            return event.error;
        }
        if (event.error && typeof event.error === 'object') {
            const error = event.error;
            if (typeof error.errorMessage === 'string') {
                return error.errorMessage;
            }
            if (typeof error.message === 'string') {
                return error.message;
            }
        }
        return event.messageText || '';
    }
}
exports.PiOutputParser = PiOutputParser;
