"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeepSeekHarnessOutputParser = void 0;
const toolOutput_1 = require("../../shared/toolOutput");
const error_patterns_1 = require("./error-patterns");
function record(value) {
    return value !== null && typeof value === 'object' ? value : {};
}
function text(value) {
    return typeof value === 'string' ? value : undefined;
}
function count(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function failure(event) {
    if (event.type === 'error')
        return text(event.message) || 'DeepSeek Harness 运行失败。';
    if (event.type !== 'final')
        return undefined;
    const reason = record(event.reason);
    if (reason.kind === 'completed')
        return undefined;
    if (!reason.kind)
        return 'DeepSeek Harness 未收到本轮结束确认，已将本轮标记为未完成。';
    if (reason.kind === 'aborted') {
        const detail = text(record(reason.reason).kind) || text(reason.reason);
        return detail ? 'DeepSeek Harness 本轮已中止（' + detail + '）。' : 'DeepSeek Harness 本轮已中止。';
    }
    return (text(record(reason.error).message) ||
        'DeepSeek Harness 未完成本轮任务（' + (text(reason.kind) || '原因未知') + '）。');
}
/** Read the JSONL protocol emitted by the official dsh headless profile. */
class DeepSeekHarnessOutputParser {
    constructor() {
        this.agentId = 'deepseek-harness';
        this.toolNames = new Map();
    }
    parseJsonLine(line) {
        try {
            return this.parseJsonObject(JSON.parse(line));
        }
        catch {
            return null;
        }
    }
    parseJsonObject(raw) {
        const event = record(raw);
        const sessionId = text(event.sessionId);
        const error = failure(event);
        if (error)
            return { type: 'error', sessionId, text: error };
        switch (event.type) {
            case 'session':
                return { type: 'init', sessionId };
            case 'text':
            case 'thinking':
                return {
                    type: 'text',
                    text: text(event.text),
                    isPartial: true,
                    isReasoning: event.type === 'thinking',
                };
            case 'final':
                return { type: 'result', sessionId, text: text(event.text) };
            case 'tool_call': {
                const id = text(event.callId), name = text(event.tool);
                if (!id || !name)
                    return null;
                this.toolNames.set(id, name);
                return {
                    type: 'tool_use',
                    toolCallId: id,
                    toolName: name,
                    toolState: { status: 'running', input: event.input },
                };
            }
            case 'tool_result': {
                const id = text(event.callId);
                if (!id)
                    return null;
                const name = this.toolNames.get(id) || 'tool';
                this.toolNames.delete(id);
                const output = text(event.result) || text(record(event.error).message) || '';
                return {
                    type: 'tool_use',
                    toolCallId: id,
                    toolName: name,
                    toolState: {
                        status: event.status === 'error' ? 'failed' : 'completed',
                        output: (0, toolOutput_1.compactToolOutput)(output).output,
                    },
                };
            }
            case 'status': {
                const usage = record(event.usage);
                const inputTokens = count(usage.inputTokens), outputTokens = count(usage.outputTokens);
                if (event.phase !== 'step_end' || inputTokens === undefined || outputTokens === undefined)
                    return null;
                return {
                    type: 'usage',
                    usage: {
                        inputTokens,
                        outputTokens,
                        cacheReadTokens: count(usage.cacheReadTokens),
                        cacheCreationTokens: count(usage.cacheWriteTokens),
                        reasoningTokens: count(usage.reasoningTokens),
                    },
                };
            }
            default:
                return null;
        }
    }
    isResultMessage(event) {
        return event.type === 'result';
    }
    extractSessionId(event) {
        return event.sessionId ?? null;
    }
    extractUsage(event) {
        return event.usage ?? null;
    }
    extractSlashCommands() {
        return null;
    }
    classify(message, sessionId) {
        const policyRefusal = /this content was flagged for possible cybersecurity risk/i.test(message);
        const match = (0, error_patterns_1.matchErrorPattern)((0, error_patterns_1.getErrorPatterns)(this.agentId), message);
        return {
            type: policyRefusal ? 'unknown' : (match?.type ?? 'unknown'),
            message: policyRefusal
                ? '模型服务因网络安全策略拒绝了本轮请求。原始提示：' + message
                : (match?.message ?? message),
            recoverable: !policyRefusal,
            agentId: this.agentId,
            sessionId,
            timestamp: Date.now(),
        };
    }
    detectErrorFromParsed(raw) {
        const event = record(raw), error = failure(event);
        return error ? this.classify(error, text(event.sessionId)) : null;
    }
    detectErrorFromLine(line) {
        try {
            return this.detectErrorFromParsed(JSON.parse(line));
        }
        catch {
            return null;
        }
    }
    detectErrorFromExit(exitCode, stderr, stdout) {
        if (exitCode === 0)
            return null;
        for (const line of stdout.trim().split('\n').reverse()) {
            const error = this.detectErrorFromLine(line);
            if (error)
                return error;
        }
        const diagnostic = stderr.split(/\r?\n/).find((line) => line.startsWith('dsh: '));
        return this.classify(diagnostic?.slice(5, 500) || 'DeepSeek Harness 已退出，退出码为 ' + exitCode + '。');
    }
}
exports.DeepSeekHarnessOutputParser = DeepSeekHarnessOutputParser;
