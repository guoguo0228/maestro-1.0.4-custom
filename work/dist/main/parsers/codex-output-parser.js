"use strict";
/**
 * Codex CLI Output Parser
 *
 * Parses JSON output from OpenAI Codex CLI (`codex exec --json`).
 *
 * Codex v0.111.0+ uses two JSONL formats:
 *
 * 1. Stdout `--json` output (current format):
 *    - session_meta: Session initialization (contains payload.id for resume)
 *    - event_msg: Events (agent_message commentary, task_started, token_count, user_message)
 *    - response_item: Structured items (message, function_call, function_call_output, reasoning, custom_tool_call)
 *    - turn_context: Turn metadata (model, context window, etc.)
 *
 * 2. Legacy stdout format (older Codex versions):
 *    - thread.started, turn.started, item.started, item.completed, turn.completed
 *
 * Key schema details:
 * - Session IDs are in session_meta payload.id (current) or thread_id (legacy)
 * - Text content is in response_item payload.content (current) or item.text (legacy)
 * - Token stats are in event_msg payload.info.last_token_usage (per turn) or
 *   total_token_usage (session cumulative, baseline-only); legacy uses usage
 * - Tool use is response_item payload.type "function_call"/"custom_tool_call" (current) or item.type "command_execution" (legacy)
 *
 * @see https://github.com/openai/codex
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
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.CodexOutputParser = void 0;
const sentry_1 = require("../utils/sentry");
const error_patterns_1 = require("./error-patterns");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
/**
 * Known OpenAI model context window sizes (in tokens)
 * Source: https://platform.openai.com/docs/models
 */
/**
 * HTTP statuses from Codex that no repetition can fix: the request itself is
 * wrong, or the caller needs new credentials or a newer binary. 408 and 429 are
 * deliberately absent - a timeout and a throttle are the two 4xx that do clear
 * on their own, and a 429 has to stay retryable so a real quota outage still
 * reaches the token-exhaustion strategy.
 */
const HARD_CLIENT_ERROR_STATUSES = new Set([
    400, 401, 403, 404, 405, 409, 413, 422,
]);
const MODEL_CONTEXT_WINDOWS = {
    // GPT-4o family
    'gpt-4o': 128000,
    'gpt-4o-mini': 128000,
    'gpt-4o-2024-05-13': 128000,
    'gpt-4o-2024-08-06': 128000,
    'gpt-4o-2024-11-20': 128000,
    // o1/o3/o4 reasoning models
    o1: 200000,
    'o1-mini': 128000,
    'o1-preview': 128000,
    o3: 200000,
    'o3-mini': 200000,
    'o4-mini': 200000,
    // GPT-4 Turbo
    'gpt-4-turbo': 128000,
    'gpt-4-turbo-preview': 128000,
    'gpt-4-1106-preview': 128000,
    // GPT-4 (original)
    'gpt-4': 8192,
    'gpt-4-32k': 32768,
    // GPT-5 family (Codex default)
    'gpt-5': 200000,
    'gpt-5.1': 200000,
    'gpt-5.1-codex': 200000,
    'gpt-5.1-codex-max': 200000,
    'gpt-5.2': 400000,
    'gpt-5.2-codex': 400000,
    'gpt-5.2-codex-max': 400000,
    'gpt-5.3': 400000,
    'gpt-5.3-codex': 400000,
    'gpt-5.3-codex-max': 400000,
    // Default fallback (Codex defaults to GPT-5.2)
    default: 400000,
};
/**
 * Get the context window size for a given model.
 * Checks ~/.codex/models_cache.json first (dynamic), falls back to hardcoded table.
 */
function getModelContextWindow(model) {
    // Try dynamic lookup from Codex CLI's models cache
    try {
        const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
        const cachePath = path.join(codexHome, 'models_cache.json');
        const cacheContent = fs.readFileSync(cachePath, 'utf8');
        const cache = JSON.parse(cacheContent);
        if (Array.isArray(cache.models)) {
            const found = cache.models.find((m) => m.slug === model);
            if (found?.context_window && typeof found.context_window === 'number') {
                return found.context_window;
            }
        }
    }
    catch {
        // Fall through to hardcoded table
    }
    // Try exact match from hardcoded table
    if (MODEL_CONTEXT_WINDOWS[model]) {
        return MODEL_CONTEXT_WINDOWS[model];
    }
    // Try prefix match (e.g., "gpt-4o-2024-11-20" matches "gpt-4o")
    for (const [prefix, size] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
        if (model.startsWith(prefix)) {
            return size;
        }
    }
    return MODEL_CONTEXT_WINDOWS['default'];
}
/**
 * Read Codex configuration from ~/.codex/config.toml
 * Returns the model name and context window override if set
 */
function readCodexConfig() {
    try {
        const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
        const configPath = path.join(codexHome, 'config.toml');
        if (!fs.existsSync(configPath)) {
            return {};
        }
        const content = fs.readFileSync(configPath, 'utf8');
        const result = {};
        // Simple TOML parsing for the fields we care about
        // model = "gpt-5.1"
        const modelMatch = content.match(/^\s*model\s*=\s*"([^"]+)"/m);
        if (modelMatch) {
            result.model = modelMatch[1];
        }
        // model_context_window = 128000
        const windowMatch = content.match(/^\s*model_context_window\s*=\s*(\d+)/m);
        if (windowMatch) {
            result.contextWindow = parseInt(windowMatch[1], 10);
        }
        return result;
    }
    catch {
        // Config file doesn't exist or can't be read - use defaults
        return {};
    }
}
/**
 * Extract a human-readable error message from Codex's polymorphic error field.
 * Codex sends errors as either a plain string or { message?, type? } object.
 */
function extractErrorText(error, fallback = 'Unknown error') {
    if (typeof error === 'object' && error?.message)
        return error.message;
    if (typeof error === 'string')
        return error;
    return fallback;
}
/**
 * Whether a raw line is Codex announcing a retry it is about to make, rather
 * than a failure of the turn.
 *
 * `codex exec --json` forwards every transient stream failure as a bare
 * `{"type":"error","message":"Reconnecting... 2/5 (stream disconnected before
 * completion: ...)"}`. Upstream, that notification carries `will_retry: true`,
 * but the exec JSONL writer drops the flag, so the text is the only signal left.
 * Codex core formats every retry notice as `Reconnecting... N/M` or
 * `Reconnecting... waiting for network`, which is what this keys on.
 *
 * Treated like `stream_error` (see transformEventMsg): progress, never an error.
 * Raising it put a turn Codex was still retrying into the blocking error state,
 * and StdoutHandler's once-only `errorEmitted` latch then swallowed the real
 * terminal error if the retries ran out (#1694).
 */
function isCodexRetryNotice(obj) {
    return (obj.type === 'error' &&
        typeof obj.message === 'string' &&
        /^Reconnecting\.\.\./.test(obj.message));
}
/**
 * Extract the human-readable reasoning text from a `response_item` reasoning payload.
 *
 * Codex emits `summary` in two shapes depending on the CLI version:
 *  - string[]                                                       (older app-server)
 *  - Array<{ type: 'summary_text'; text: string }>                  (newer Responses API)
 *
 * If `summary` is absent, empty, or only contains blank strings, returns '' so the
 * caller can fall back to a non-displayable `system` event (encrypted_content only).
 */
function extractReasoningSummaryText(summary) {
    if (!Array.isArray(summary) || summary.length === 0) {
        return '';
    }
    const parts = [];
    for (const entry of summary) {
        if (typeof entry === 'string') {
            if (entry.trim())
                parts.push(entry);
        }
        else if (entry && typeof entry === 'object') {
            const obj = entry;
            if (obj.type === 'summary_text' && typeof obj.text === 'string' && obj.text.trim()) {
                parts.push(obj.text);
            }
        }
    }
    return parts.join('\n').trim();
}
/**
 * Codex CLI Output Parser Implementation
 *
 * Transforms Codex's JSON format into normalized ParsedEvents.
 * Verified against Codex CLI v0.111.0 output schema.
 */
class CodexOutputParser {
    constructor() {
        this.agentId = 'codex';
        /**
         * Provenance of `contextWindow`: true only once Codex itself reported a
         * `model_context_window` (turn_context or token_count). The constructor seed
         * below is a config value or a static-table lookup, never provider truth, so
         * it deliberately leaves this false. Emitted as `usage.contextWindowReported`
         * so `StdoutHandler.buildUsageStats` can mark the window authoritative
         * (finding P1) without guessing from the number alone.
         */
        this.contextWindowReported = false;
        // Track tool name from tool_call to carry over to tool_result
        // (Codex emits tool_call and tool_result as separate item.completed events,
        // but tool_result doesn't include the tool name)
        this.lastToolName = null;
        /**
         * Tool name per open `call_id`.
         *
         * `function_call_output` carries the `call_id` but not the tool name, so the
         * name has to be carried forward from the matching `function_call`. The
         * single `lastToolName` slot below used to do that job for every call at
         * once, which is why two tools running in parallel mis-attributed their
         * completion: the second `function_call` overwrote the slot, so the first
         * output to arrive was labeled with the second tool's name and merged onto
         * its badge (issue #1485).
         *
         * `lastToolName` is kept as the fallback for legacy `tool_call`/`tool_result`
         * items, which carry no id at all and therefore cannot be correlated any
         * better than "the most recent one".
         */
        this.toolNamesByCallId = new Map();
        // Read config once at initialization
        const config = readCodexConfig();
        this.model = config.model || 'gpt-5.2-codex-max';
        // Priority: 1) explicit model_context_window in config, 2) lookup by model name
        this.contextWindow = config.contextWindow || getModelContextWindow(this.model);
        /**
         * Codex's `token_count` carries both a per-call `last_token_usage` and a
         * running-session `total_token_usage`. The parser used to read only the
         * total; every `codex exec resume` is a fresh process, so the first event
         * of each group-chat turn re-counted the whole session and produced an
         * O(N^2) total. Remember the last total and its fingerprint here so the
         * parser can use `last_token_usage`, suppress duplicate re-pushes, and
         * only take a total delta when `last_token_usage` is absent.
         */
        this.previousTotalTokenUsage = null;
        this.lastTotalTokenUsageFingerprint = null;
    }
    /**
     * Parse a single JSON line from Codex output.
     * Delegates to parseJsonObject after JSON.parse.
     *
     * Current format (v0.111.0+):
     * - { type: 'session_meta', payload: { id, cwd, cli_version } }
     * - { type: 'event_msg', payload: { type: 'agent_message', message, phase } }
     * - { type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage, total_token_usage } } }
     * - { type: 'response_item', payload: { type: 'message', role, content } }
     * - { type: 'response_item', payload: { type: 'function_call', name, arguments, call_id } }
     * - { type: 'response_item', payload: { type: 'function_call_output', call_id, output } }
     * - { type: 'turn_context', payload: { model, model_context_window } }
     *
     * Legacy format (older versions):
     * - { type: 'thread.started', thread_id }
     * - { type: 'item.completed', item: { type, ... } }
     * - { type: 'turn.completed', usage: { ... } }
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
     * Transform a parsed Codex message into a normalized ParsedEvent
     */
    transformMessage(msg) {
        // ================================================================
        // Current format (Codex v0.111.0+ with --json)
        // ================================================================
        // Handle session_meta (session initialization with payload.id)
        if (msg.type === 'session_meta' && msg.payload) {
            return {
                type: 'init',
                sessionId: msg.payload.id,
                raw: msg,
            };
        }
        // Handle turn_context (contains model and context window info)
        if (msg.type === 'turn_context' && msg.payload) {
            if (msg.payload.model_context_window) {
                this.contextWindow = msg.payload.model_context_window;
                this.contextWindowReported = true;
            }
            if (msg.payload.model) {
                this.model = msg.payload.model;
            }
            return {
                type: 'system',
                raw: msg,
            };
        }
        // Handle event_msg (agent_message commentary, token_count, task_started, user_message)
        if (msg.type === 'event_msg' && msg.payload) {
            return this.transformEventMsg(msg.payload, msg);
        }
        // Handle response_item (message, function_call, function_call_output, reasoning, custom_tool_call)
        if (msg.type === 'response_item' && msg.payload) {
            return this.transformResponseItem(msg.payload, msg);
        }
        // ================================================================
        // Legacy format (older Codex versions)
        // ================================================================
        // Handle thread.started (session initialization with thread_id)
        if (msg.type === 'thread.started') {
            return {
                type: 'init',
                sessionId: msg.thread_id,
                raw: msg,
            };
        }
        // Handle turn.started (agent is processing)
        if (msg.type === 'turn.started') {
            return {
                type: 'system',
                raw: msg,
            };
        }
        // Handle item.started events (command_execution in progress)
        if (msg.type === 'item.started' && msg.item) {
            return this.transformItemStarted(msg.item, msg);
        }
        // Handle item.completed events (reasoning, agent_message, tool_call, tool_result, command_execution)
        if (msg.type === 'item.completed' && msg.item) {
            return this.transformItemCompleted(msg.item, msg);
        }
        // Handle turn.completed (end of turn with usage stats)
        if (msg.type === 'turn.completed') {
            const event = {
                type: 'usage',
                raw: msg,
            };
            const usage = this.extractUsageFromRaw(msg);
            if (usage) {
                event.usage = {
                    ...usage,
                    cacheReadIsSubsetOfInput: true,
                    statsEligible: true,
                    statsMode: 'turn',
                };
            }
            return event;
        }
        // Handle turn.failed (API errors, model not found, stream disconnections)
        if (msg.type === 'turn.failed') {
            return {
                type: 'error',
                text: extractErrorText(msg.error, 'Turn failed'),
                raw: msg,
            };
        }
        // A retry Codex is about to make. Progress, not an error, and kept out of
        // `streamedText` for the same reason as `stream_error` below.
        if (isCodexRetryNotice(msg)) {
            return {
                type: 'text',
                text: String(msg.message),
                isPartial: true,
                isReasoning: true,
                raw: msg,
            };
        }
        // Handle error messages. Legacy shapes carry the text in `error`; the
        // bare exec-JSON `error` event carries it in `message` (the same fallback
        // detectErrorFromParsed makes). Without it the event read "Unknown error",
        // and the CLI, which keeps the FIRST error text of a turn, reported that
        // instead of the API's own message on the `turn.failed` line after it.
        if (msg.type === 'error' || msg.error) {
            return {
                type: 'error',
                text: extractErrorText(msg.error ?? msg.message),
                raw: msg,
            };
        }
        // Default: preserve as system event
        return {
            type: 'system',
            raw: msg,
        };
    }
    /** Stable identity for one codex usage sample. */
    tokenUsageFingerprint(usage) {
        return [
            usage.input_tokens || 0,
            usage.output_tokens || 0,
            usage.cached_input_tokens || 0,
            usage.reasoning_output_tokens || 0,
        ].join(':');
    }
    /**
     * Map a codex token sample onto the common usage shape.
     *
     * `cached_input_tokens` is a SUBSET of `input_tokens` for Codex; the flag is
     * carried so aggregate/ledger code never adds it a second time.
     */
    codexUsageFields(usage, options = {}) {
        const inputTokens = usage.input_tokens || 0;
        const outputTokens = usage.output_tokens || 0;
        const cachedInputTokens = usage.cached_input_tokens || 0;
        const reasoningOutputTokens = usage.reasoning_output_tokens || 0;
        return {
            inputTokens,
            outputTokens: outputTokens + reasoningOutputTokens,
            cacheReadTokens: cachedInputTokens,
            cacheCreationTokens: 0,
            contextWindow: this.contextWindow,
            contextWindowReported: this.contextWindowReported,
            reasoningTokens: reasoningOutputTokens,
            cacheReadIsSubsetOfInput: true,
            statsEligible: options.statsEligible !== false,
            statsMode: options.statsMode,
        };
    }
    /**
     * Transform an event_msg payload (current format)
     * Types: agent_message, task_started, token_count, user_message
     */
    transformEventMsg(payload, msg) {
        // agent_message: commentary or final response text shown to user
        if (payload.type === 'agent_message' && payload.message) {
            const isCommentary = payload.phase === 'commentary';
            if (isCommentary) {
                // Commentary is intermediate progress text - emit as partial text
                return {
                    type: 'text',
                    text: payload.message,
                    isPartial: true,
                    raw: msg,
                };
            }
            // Final response
            return {
                type: 'result',
                text: payload.message,
                isPartial: false,
                raw: msg,
            };
        }
        // token_count: usage statistics
        if (payload.type === 'token_count' &&
            (payload.info?.total_token_usage || payload.info?.last_token_usage)) {
            const info = payload.info;
            const total = info.total_token_usage;
            const last = info.last_token_usage;
            // Cache the window the same way `turn_context` does. Without this the
            // denominator flaps inside a single turn whenever Codex carries
            // `model_context_window` in `token_count` but not in an earlier
            // `turn_context`: this event reports the real window with the flag set
            // (renderer rank 2), then `turn.completed` falls back through
            // `extractUsageFromRaw` to the constructor's config or lookup-table seed
            // with the flag clear (rank 3, the stored override wins). The value-level
            // flap predates the flag, but the flag makes it cross a precedence tier.
            if (info.model_context_window) {
                this.contextWindow = info.model_context_window;
                this.contextWindowReported = true;
            }
            let duplicate = false;
            if (total) {
                const fingerprint = this.tokenUsageFingerprint(total);
                duplicate = fingerprint === this.lastTotalTokenUsageFingerprint;
                this.lastTotalTokenUsageFingerprint = fingerprint;
            }
            let sample;
            let statsEligible = false;
            let statsMode = 'context';
            if (last) {
                // Per-call/per-step numbers are already incremental. This is the
                // authoritative stats source; do NOT diff them.
                sample = last;
                statsEligible = !duplicate;
                statsMode = 'step';
            }
            else if (total) {
                const previous = this.previousTotalTokenUsage;
                if (previous) {
                    const delta = {
                        input_tokens: (total.input_tokens || 0) - (previous.input_tokens || 0),
                        output_tokens: (total.output_tokens || 0) - (previous.output_tokens || 0),
                        cached_input_tokens: (total.cached_input_tokens || 0) - (previous.cached_input_tokens || 0),
                        reasoning_output_tokens: (total.reasoning_output_tokens || 0) - (previous.reasoning_output_tokens || 0),
                    };
                    if (delta.input_tokens >= 0 &&
                        delta.output_tokens >= 0 &&
                        delta.cached_input_tokens >= 0 &&
                        delta.reasoning_output_tokens >= 0) {
                        sample = delta;
                        statsEligible = !duplicate;
                        statsMode = 'step';
                    }
                    else {
                        // Counter reset/resume: keep the event for context, but never
                        // turn the new cumulative baseline into a "turn" row.
                        sample = total;
                        statsMode = 'context';
                    }
                }
                else {
                    // First total in this process is a baseline: a resumed group-chat
                    // turn starts with the whole prior session's cumulative total.
                    sample = total;
                    statsMode = 'context';
                }
            }
            else {
                return { type: 'system', raw: msg };
            }
            if (total)
                this.previousTotalTokenUsage = total;
            return {
                type: 'usage',
                usage: this.codexUsageFields(sample, { statsEligible, statsMode }),
                raw: msg,
            };
        }
        // error: the turn failed server-side. Codex reports these through
        // EventMsg::Error, which carries its text in `payload.message` rather
        // than the top-level `error` field the legacy shapes use. Without this
        // branch the event fell through to a benign `system` event and the user
        // just watched the agent go quiet with no explanation (see #1378, where
        // remote compaction 404'd mid-conversation).
        if (payload.type === 'error' && payload.message) {
            return {
                type: 'error',
                text: payload.message,
                raw: msg,
            };
        }
        // stream_error: a transient stream failure that Codex retries on its own
        // ("stream error: ...; retrying 1/5"). Surface it as progress text, NOT
        // as an error - flagging it would pause a session that is about to
        // recover on its own, and the once-only `errorEmitted` latch in
        // StdoutHandler would then swallow the real error if the retries do run
        // out.
        //
        // `isReasoning` keeps it OUT of `streamedText`. That buffer is what
        // ExitHandler emits as the final answer when a turn ends without a result
        // message - so on a turn that retries and then dies, the user would have
        // been handed "stream error: ...; retrying 1/5" as the agent's response.
        // Visible as progress, never the answer.
        if (payload.type === 'stream_error' && payload.message) {
            return {
                type: 'text',
                text: payload.message,
                isPartial: true,
                isReasoning: true,
                raw: msg,
            };
        }
        // task_started, user_message, and other event types - system events
        return {
            type: 'system',
            raw: msg,
        };
    }
    /**
     * Transform a response_item payload (current format)
     * Types: message, function_call, function_call_output, reasoning, custom_tool_call, custom_tool_call_output
     */
    transformResponseItem(payload, msg) {
        // message: user or assistant text content
        if (payload.type === 'message') {
            const textContent = this.extractTextFromContent(payload.content);
            if (payload.role === 'assistant') {
                const isCommentary = payload.phase === 'commentary';
                if (isCommentary) {
                    return {
                        type: 'text',
                        text: textContent,
                        isPartial: true,
                        raw: msg,
                    };
                }
                // Final assistant message
                return {
                    type: 'result',
                    text: textContent,
                    isPartial: false,
                    raw: msg,
                };
            }
            // User/developer/system messages - skip (system events)
            return {
                type: 'system',
                raw: msg,
            };
        }
        // reasoning: model's thinking process.
        // Codex emits reasoning in two shapes depending on version:
        //   - summary: string[]                              (older app-server shape)
        //   - summary: Array<{ type: 'summary_text', text }> (newer Responses API shape)
        // If only `encrypted_content` is present (no plain-text summary), there is
        // nothing to show, so fall through to a system event so the line is preserved
        // in the raw buffer for debugging.
        if (payload.type === 'reasoning') {
            const summaryText = extractReasoningSummaryText(payload.summary);
            if (summaryText) {
                return {
                    type: 'text',
                    text: this.formatReasoningText(summaryText),
                    isPartial: true,
                    isReasoning: true,
                    raw: msg,
                };
            }
            return {
                type: 'system',
                raw: msg,
            };
        }
        // function_call: tool invocation starting
        if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
            const toolName = payload.name || 'unknown';
            const callId = payload.call_id;
            if (callId) {
                this.toolNamesByCallId.set(callId, toolName);
            }
            else {
                // `lastToolName` is the fallback for calls that carry NO correlation
                // id, so only an id-less call may write it. Setting it here for every
                // call let an id-correlated one overwrite an id-less call that was
                // still open, and its output then arrived labeled with the other
                // tool's name - the same mis-attribution the id map exists to end.
                this.lastToolName = toolName;
            }
            let parsedArgs;
            try {
                parsedArgs = JSON.parse(payload.arguments || '{}');
            }
            catch {
                parsedArgs = payload.arguments || {};
            }
            return {
                type: 'tool_use',
                toolName,
                // Forwarding call_id is what lets the renderer merge this badge
                // with its own output rather than with whichever same-named badge
                // happens to still be running.
                ...(callId ? { toolCallId: callId } : {}),
                toolState: {
                    status: 'running',
                    input: parsedArgs,
                },
                raw: msg,
            };
        }
        // function_call_output: tool execution completed
        if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
            const callId = payload.call_id;
            // An output that names its call id is answered from the map ALONE. It
            // must not fall back to lastToolName: an id the map does not know is an
            // output with no call to correlate to, and borrowing the most recent
            // name there labels an orphan with an unrelated tool. The fallback is
            // only for a payload that omits call_id entirely, which carries no
            // correlation information at all.
            const toolName = callId ? this.toolNamesByCallId.get(callId) : this.lastToolName || undefined;
            if (callId) {
                this.toolNamesByCallId.delete(callId);
            }
            else {
                // Only an id-less output consumes `lastToolName`. Clearing it on EVERY
                // completion was wrong the moment an id-correlated call finished while
                // an id-less one was still open: the id-correlated branch never reads
                // the slot, so wiping it there strands the still-open legacy call, and
                // its own output arrives with no name at all.
                this.lastToolName = null;
            }
            return {
                type: 'tool_use',
                toolName,
                ...(callId ? { toolCallId: callId } : {}),
                toolState: {
                    status: 'completed',
                    output: this.decodeToolOutput(payload.output),
                },
                raw: msg,
            };
        }
        // Unknown response_item type - system event
        return {
            type: 'system',
            raw: msg,
        };
    }
    /**
     * Extract text from a content array (current format)
     * Content arrays have entries like { type: 'output_text', text: '...' }
     */
    extractTextFromContent(content) {
        if (!content || !Array.isArray(content)) {
            return '';
        }
        return content
            .filter((part) => part.type === 'input_text' || part.type === 'text' || part.type === 'output_text')
            .map((part) => part.text || '')
            .filter((text) => text.trim())
            .join(' ');
    }
    /**
     * Transform an item.started event
     * Codex v0.111.0+ emits item.started for command_execution when a tool begins running
     */
    transformItemStarted(item, msg) {
        if (item.type === 'command_execution') {
            return {
                type: 'tool_use',
                toolName: 'shell',
                // item.started and item.completed describe the SAME item, so its id
                // correlates them. Every command_execution badge is named 'shell',
                // so without an id two parallel commands are indistinguishable to
                // the renderer's name-matching fallback (issue #1485).
                ...(item.id ? { toolCallId: item.id } : {}),
                toolState: {
                    status: 'running',
                    input: { command: item.command },
                },
                raw: msg,
            };
        }
        // Unknown item.started type - preserve as system event
        return {
            type: 'system',
            raw: msg,
        };
    }
    /**
     * Transform an item.completed event based on item type
     */
    transformItemCompleted(item, msg) {
        switch (item.type) {
            case 'error':
                // Exec JSON uses item-level errors for nonfatal notices, including
                // ignored config keys and under-development features. Unlike a
                // top-level error or turn.failed, these do not fail the turn.
                // Keep them visible independently of Thinking and out of the answer.
                return {
                    type: 'warning',
                    text: typeof item.message === 'string' && item.message.trim()
                        ? `Codex warning: ${item.message}`
                        : 'Codex warning',
                    raw: msg,
                };
            case 'reasoning':
                // Reasoning shows model's thinking process.
                // Format reasoning text: add line breaks before ** SECTION ** markers
                // Codex uses this pattern to separate thinking stages.
                //
                // `isReasoning` matters twice, exactly as it does on the
                // `response_item` reasoning path in transformResponseItem():
                //   1. StdoutHandler gates Codex thinking-chunk events on it, so
                //      without the flag this reasoning never reaches the thinking
                //      panel and never becomes a `source: 'thinking'` log entry -
                //      which is what "Context: Copy with Reasoning" keys off.
                //   2. Untagged partial text is appended to `streamedText`, the
                //      buffer ExitHandler emits as the final answer when a turn
                //      ends without a result message. Reasoning must never be
                //      handed to the user as the agent's response.
                return {
                    type: 'text',
                    text: this.formatReasoningText(item.text || ''),
                    isPartial: true,
                    isReasoning: true,
                    raw: msg,
                };
            case 'agent_message':
                // Final text response from agent - mark as 'result' so it gets emitted
                // This is the actual response text (not reasoning or tool output)
                return {
                    type: 'result',
                    text: item.text || '',
                    isPartial: false,
                    raw: msg,
                };
            case 'command_execution':
                // Codex v0.111.0+ unified command execution (replaces tool_call/tool_result)
                // status: "completed" or "failed" means execution finished
                return {
                    type: 'tool_use',
                    toolName: 'shell',
                    // Same id as the item.started above - see transformItemStarted.
                    ...(item.id ? { toolCallId: item.id } : {}),
                    toolState: {
                        status: item.status === 'in_progress' ? 'running' : 'completed',
                        input: { command: item.command },
                        output: this.decodeToolOutput(item.aggregated_output),
                        exitCode: item.exit_code,
                    },
                    raw: msg,
                };
            case 'tool_call':
                // Legacy: Agent is using a tool - store tool name for the subsequent tool_result
                this.lastToolName = item.tool || null;
                return {
                    type: 'tool_use',
                    toolName: item.tool,
                    toolState: {
                        status: 'running',
                        input: item.args,
                    },
                    raw: msg,
                };
            case 'tool_result': {
                // Legacy: Tool execution completed - carry over tool name from preceding tool_call
                const toolName = this.lastToolName || undefined;
                this.lastToolName = null;
                return {
                    type: 'tool_use',
                    toolName,
                    toolState: {
                        status: 'completed',
                        output: this.decodeToolOutput(item.output),
                    },
                    raw: msg,
                };
            }
            default:
                // Unknown item type - preserve as system event
                return {
                    type: 'system',
                    raw: msg,
                };
        }
    }
    /**
     * Format reasoning text by adding line breaks before **section** markers
     * Codex uses patterns like **Thinking**, **Planning**, **Executing** etc.
     * to separate different stages of its thinking process
     */
    formatReasoningText(text) {
        if (!text) {
            return text;
        }
        // Match patterns like **some description** (bold markdown sections)
        // Add a blank line before each section marker for better readability
        return text.replace(/(\*\*[^*]+\*\*)/g, '\n\n$1');
    }
    /**
     * Decode tool output which may be a string or byte array
     * Codex sometimes returns command output as byte arrays
     * Large outputs are truncated to MAX_TOOL_OUTPUT_LENGTH
     */
    decodeToolOutput(output) {
        let decoded;
        if (output === undefined) {
            return '';
        }
        else if (typeof output === 'string') {
            decoded = output;
        }
        else if (Array.isArray(output)) {
            // Byte array - decode to string
            // Note: Using Buffer.from instead of String.fromCharCode(...output) to avoid
            // stack overflow on large arrays (spread operator has argument limit ~10K)
            try {
                decoded = Buffer.from(output).toString('utf-8');
            }
            catch (err) {
                (0, sentry_1.captureException)(err, {
                    operation: 'codexParser:decodeToolOutput',
                    outputType: typeof output,
                    outputLength: output.length,
                });
                decoded = output.toString();
            }
        }
        else {
            decoded = String(output);
        }
        if (decoded.length > CodexOutputParser.MAX_TOOL_OUTPUT_LENGTH) {
            const originalLength = decoded.length;
            decoded =
                decoded.substring(0, CodexOutputParser.MAX_TOOL_OUTPUT_LENGTH) +
                    `\n... [output truncated, ${originalLength} chars total]`;
        }
        return decoded;
    }
    /**
     * Extract usage statistics from raw Codex message
     * Codex usage structure: { input_tokens, output_tokens, cached_input_tokens, reasoning_output_tokens }
     * Note: Cost tracking is not supported - Codex doesn't provide cost and pricing varies by model
     */
    extractUsageFromRaw(msg) {
        if (!msg.usage) {
            return null;
        }
        const usage = msg.usage;
        const inputTokens = usage.input_tokens || 0;
        const outputTokens = usage.output_tokens || 0;
        const cachedInputTokens = usage.cached_input_tokens || 0;
        const reasoningOutputTokens = usage.reasoning_output_tokens || 0;
        // Total output tokens = output_tokens + reasoning_output_tokens
        const totalOutputTokens = outputTokens + reasoningOutputTokens;
        return {
            inputTokens,
            outputTokens: totalOutputTokens,
            // Note: For OpenAI/Codex, cached_input_tokens is a SUBSET of input_tokens (already included)
            // Unlike Claude where cache tokens are separate and need to be added to get total context.
            // We still report cacheReadTokens for display purposes (shows cache efficiency).
            // Context calculations should use inputTokens + outputTokens, not add cache tokens again.
            cacheReadTokens: cachedInputTokens,
            // Note: Codex doesn't report cache creation tokens
            cacheCreationTokens: 0,
            // Note: costUsd omitted - Codex doesn't provide cost and pricing varies by model
            // Context window from Codex config (~/.codex/config.toml) or model lookup
            // table, unless a turn_context or token_count already replaced it with
            // Codex's own value. Both cache it now, so once either has reported a
            // window this reads the real one for the rest of the session instead of
            // dropping back to the seed mid-turn.
            contextWindow: this.contextWindow,
            contextWindowReported: this.contextWindowReported,
            // Store reasoning tokens separately for UI display
            reasoningTokens: reasoningOutputTokens,
        };
    }
    /**
     * Check if an event is a final result message
     * For Codex, agent_message items contain the actual response text
     * We check for 'result' type which agent_message events are now marked as
     */
    isResultMessage(event) {
        return event.type === 'result' && !!event.text;
    }
    /**
     * Extract session ID from an event
     * Codex uses thread_id for session continuity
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
     * NOTE: Codex does not support slash commands
     */
    extractSlashCommands(_event) {
        // Codex doesn't have discoverable slash commands
        return null;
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
        // Current format (v0.111.0+): errors arrive wrapped in an `event_msg`
        // envelope with the text in `payload.message`. `stream_error` is
        // deliberately NOT treated as an error here - Codex retries those
        // itself, and raising one would both pause a recovering session and
        // burn StdoutHandler's once-only `errorEmitted` latch.
        if (obj.type === 'event_msg') {
            const payload = obj.payload;
            if (payload?.type === 'error' && typeof payload.message === 'string' && payload.message) {
                parsedJson = parsed;
                errorText = payload.message;
            }
        }
        else if (isCodexRetryNotice(obj)) {
            // Codex is retrying on its own. If the retries run out, the turn still
            // ends on a terminal `error` / `turn.failed` line, which is caught here.
            return null;
        }
        else if (obj.type === 'error' || obj.type === 'turn.failed' || obj.error) {
            parsedJson = parsed;
            // Legacy shapes carry the text in `error`; the bare exec-JSON `error`
            // event carries it in `message`. Fall back to `message` instead of
            // discarding the event as "Unknown error".
            errorText = extractErrorText(obj.error, '');
            if (!errorText && typeof obj.message === 'string') {
                errorText = obj.message;
            }
            if (!errorText || errorText === 'Unknown error')
                errorText = null;
        }
        if (!errorText) {
            return null;
        }
        // The envelope already answered whether this can be retried, and the prose
        // does not: a hard 400 ("requires a newer version of Codex ... and try
        // again") reads as transient to every text matcher downstream, and was
        // scheduled as an availability outage that probes every 30 minutes with no
        // attempt cap. Read the status here, where the structure still exists.
        const permanentStatus = typeof obj.status === 'number' && HARD_CLIENT_ERROR_STATUSES.has(obj.status);
        const patterns = (0, error_patterns_1.getErrorPatterns)(this.agentId);
        const match = (0, error_patterns_1.matchErrorPattern)(patterns, errorText);
        if (match) {
            return {
                type: match.type,
                message: match.message,
                recoverable: permanentStatus ? false : match.recoverable,
                agentId: this.agentId,
                timestamp: Date.now(),
                parsedJson,
                // `match.message` is the pattern bank's curated wording, which is what
                // the user should read - but it is also all the retry scheduler used to
                // get, and it carries neither the phrasing that tells a plan-quota
                // outage from a throttle nor any "resets in 4h 12m". Codex says both of
                // those in its own text and nowhere else, so keep the line itself here.
                raw: { errorLine: errorText },
            };
        }
        if (parsedJson) {
            return {
                type: 'unknown',
                message: errorText,
                recoverable: !permanentStatus,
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
        // Exit code 0 is success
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
                    // Same reason as the event path above: `message` is the curated bank
                    // wording, so the text that actually names the limit and its reset
                    // has to travel separately or the retry scheduler never sees it.
                    errorLine: combined,
                },
            };
        }
        // Non-zero exit with no recognized pattern - treat as crash
        return {
            type: 'agent_crashed',
            message: `Agent exited with code ${exitCode}`,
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
exports.CodexOutputParser = CodexOutputParser;
// Maximum length for tool output to prevent oversized log entries
CodexOutputParser.MAX_TOOL_OUTPUT_LENGTH = 10000;
