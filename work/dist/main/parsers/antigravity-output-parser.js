"use strict";
/**
 * Antigravity CLI Output Parser
 *
 * Parses the newline-delimited JSON emitted by `agy -p "..." --output-format stream-json`.
 *
 * Unlike the Claude-family agents, Antigravity discriminates on an `event` key and
 * nests the payload under a property of the same name:
 *
 * 1. Init event (once, at start):
 *    {"event":"init","init":{"cwd":"...","tools":[...],"permission_mode":"...","model":"...","agent":"..."}}
 *
 * 2. Step update (many, during execution):
 *    {"event":"step_update","step_update":{"conversation_id":"...","step_index":0,"state":"ACTIVE",
 *      "step_type":"agent_response","text_delta":"...","tool_name":"...","tool_info":{...},"usage":{...}}}
 *
 * 3. Result (once, terminal) - same shape as the `--output-format json` envelope:
 *    {"event":"result","result":{"conversation_id":"...","status":"...","response":"...","error":"...",
 *      "duration_seconds":1.2,"num_turns":1,"usage":{...}}}
 *
 * Derived from the published headless-mode contract, not from a captured live run.
 * @see https://antigravity.google/docs/cli/headless
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AntigravityOutputParser = void 0;
const error_patterns_1 = require("./error-patterns");
const stderrSummary_1 = require("../process-manager/utils/stderrSummary");
const toolOutput_1 = require("../../shared/toolOutput");
const STREAM_EVENTS = ['init', 'step_update', 'result'];
/**
 * Map a step's lifecycle word onto the status vocabulary the tool badge reads.
 *
 * The raw `state` string used to be handed to `toolState` directly, which meant
 * the renderer asked `'DONE'.status` and got undefined: every Antigravity badge
 * rendered with no status, so none of them ever left the running state (issue
 * #1485). `toolState` is an OBJECT with a `status` field - see
 * `getToolStatus()` in StdoutHandler and the merge in
 * useAgentToolExecutionListener.
 *
 * A settled step with an error is `failed`, not `completed`: they are different
 * badges, and reporting a failed tool as completed is how a turn looks like it
 * did work it never did. Anything unrecognized stays `running`, since a badge
 * wrongly settled can never be corrected by a later update.
 */
function toolStatusFromStepState(state, errorMessage) {
    const value = typeof state === 'string' ? state.trim().toUpperCase() : '';
    if (value === 'DONE' || value === 'COMPLETED' || value === 'FINISHED') {
        return errorMessage ? 'failed' : 'completed';
    }
    if (value === 'FAILED' || value === 'ERROR' || value === 'CANCELLED' || value === 'CANCELED') {
        return 'failed';
    }
    return 'running';
}
/** Narrow an unknown payload to an Antigravity stream-json envelope. */
function isAntigravityStreamMessage(data) {
    if (typeof data !== 'object' || data === null) {
        return false;
    }
    const obj = data;
    return typeof obj.event === 'string' && STREAM_EVENTS.includes(obj.event);
}
/**
 * Antigravity CLI Output Parser Implementation
 *
 * Transforms Antigravity's stream-json events into normalized ParsedEvents.
 */
class AntigravityOutputParser {
    constructor() {
        this.agentId = 'antigravity';
    }
    parseJsonLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            const parsed = JSON.parse(line);
            // A JSON line that isn't an Antigravity envelope still carries information
            // worth showing (e.g. a bare progress object), so fall through to raw text.
            return (this.parseJsonObject(parsed) ?? {
                type: 'text',
                text: line,
                isPartial: true,
                raw: parsed,
            });
        }
        catch {
            // Not JSON - surface the raw line so nothing is silently dropped.
            return {
                type: 'text',
                text: line,
                isPartial: true,
                raw: line,
            };
        }
    }
    parseJsonObject(parsed) {
        if (!isAntigravityStreamMessage(parsed)) {
            return null;
        }
        switch (parsed.event) {
            case 'init':
                return this.parseInitEvent(parsed);
            case 'step_update':
                return this.parseStepUpdate(parsed.step_update, parsed);
            case 'result':
                return this.parseResult(parsed.result, parsed);
            default:
                return { type: 'system', raw: parsed };
        }
    }
    /**
     * Init carries the run's configuration (cwd, model, tools, permission mode).
     * The documented payload has no conversation_id - that first appears on
     * step_update - but a top-level one is honored if the CLI provides it, so a run
     * that dies immediately after init still yields a resumable id.
     */
    parseInitEvent(raw) {
        return {
            type: 'init',
            sessionId: raw.conversation_id,
            raw: raw.init ?? {},
        };
    }
    parseStepUpdate(step, raw) {
        if (!step) {
            return null;
        }
        const sessionId = step.conversation_id;
        const usage = this.normalizeUsage(step.usage, { statsEligible: false, statsMode: 'context' });
        // Tool steps: surface the tool name and its lifecycle state so the UI can
        // render an in-progress / settled tool card.
        if (step.step_type === 'tool' || step.tool_name || step.tool_info) {
            const toolInfo = step.tool_info;
            const errorMessage = toolInfo?.error?.message || toolInfo?.error?.type;
            return {
                type: 'tool_use',
                sessionId,
                toolName: toolInfo?.name || step.tool_name || 'tool',
                // `step_index` is stable for the life of a step, but it is scoped to the
                // CONVERSATION and restarts at 0 in the next one. The renderer keys tool
                // entries `tool-${toolCallId}` across the whole tab and sticky tool logs
                // outlive an exit, so a bare index lets a fresh conversation's step 0
                // merge into the previous conversation's step 0 - one badge, two runs.
                // Qualifying with `conversation_id` makes the id unique where it is used.
                toolCallId: typeof step.step_index === 'number'
                    ? sessionId
                        ? `${sessionId}:${step.step_index}`
                        : String(step.step_index)
                    : undefined,
                toolState: {
                    status: toolStatusFromStepState(step.state, errorMessage),
                    // The parameters and output were being dropped on the floor: the
                    // badge is what shows the user WHICH command ran and what it
                    // printed, and a badge with neither is a name and a spinner.
                    ...(toolInfo?.parameters !== undefined ? { input: toolInfo.parameters } : {}),
                    // A failing step's message goes in `output` rather than a field of
                    // its own: `LogEntry.metadata.toolState` is {status,input,output},
                    // so an `error` key would round-trip through the merge and render
                    // nowhere - the badge would say failed and show nothing. A step
                    // that produced real output keeps it.
                    ...(typeof toolInfo?.output === 'string'
                        ? { output: (0, toolOutput_1.compactToolOutput)(toolInfo.output).output }
                        : errorMessage
                            ? { output: errorMessage }
                            : {}),
                },
                usage,
                raw,
            };
        }
        // Assistant prose arrives as deltas; emit each one as partial text so the
        // renderer appends rather than replaces.
        if (step.text_delta) {
            return {
                type: 'text',
                sessionId,
                text: step.text_delta,
                isPartial: true,
                usage,
                raw,
            };
        }
        // Usage-only tick (no text, no tool) - keep the token counts, drop the noise.
        if (usage) {
            return { type: 'usage', sessionId, usage, raw };
        }
        // Bookkeeping steps (user_input echo, checkpoint) are not user-facing content.
        return { type: 'system', sessionId, raw };
    }
    /**
     * The terminal envelope. `error` is documented as present only on failure, so
     * its presence - not the free-form `status` string - is what reclassifies the
     * result as an error event.
     */
    parseResult(result, raw) {
        const errorText = this.extractErrorText(result);
        if (errorText) {
            return {
                type: 'error',
                sessionId: result?.conversation_id,
                text: errorText,
                usage: this.normalizeUsage(result?.usage, { statsEligible: false, statsMode: 'context' }),
                raw,
            };
        }
        return {
            type: 'result',
            sessionId: result?.conversation_id,
            text: result?.response ?? '',
            usage: this.normalizeUsage(result?.usage, { statsEligible: true, statsMode: 'turn' }),
            raw,
        };
    }
    /**
     * Map Antigravity's snake_case token metrics onto Maestro's usage shape.
     *
     * `step_update.usage` is a per-step progress sample and must not enter the
     * turn ledger; only the terminal `result.usage` is the turn total. The two
     * were previously summed together, which is why a multi-tool turn could
     * report roughly twice its real tokens.
     *
     * Gemini's `prompt_token_count` includes cached content in most revisions,
     * but some CLI builds emit fresh input plus a separate cache count. When
     * `total_tokens` is present, use it to choose the representation, then store
     * input as INCLUSIVE of cache so every query_events row has one meaning.
     */
    normalizeUsage(usage, options = {}) {
        if (!usage) {
            return undefined;
        }
        const rawInput = usage.input_tokens || 0;
        const rawOutput = usage.output_tokens || 0;
        const cacheRead = usage.cache_read_tokens || 0;
        const thinking = usage.thinking_tokens || 0;
        const total = typeof usage.total_tokens === 'number' ? usage.total_tokens : undefined;
        // Four possible provider representations:
        //   inputIncludesCache  x  thinkingIncludedInOutput
        // Pick the combination whose reconstructed total is closest to the
        // provider's own total_tokens. Tie order is the Gemini default:
        // input includes cache, thinking is separate from output.
        const combos = [
            { inputIncludesCache: true, thinkingIncludedInOutput: false },
            { inputIncludesCache: true, thinkingIncludedInOutput: true },
            { inputIncludesCache: false, thinkingIncludedInOutput: false },
            { inputIncludesCache: false, thinkingIncludedInOutput: true },
        ];
        let chosen = combos[0];
        let outputTokens = rawOutput + thinking;
        if (total !== undefined && total > 0) {
            let bestError = Infinity;
            for (const combo of combos) {
                const inputContribution = combo.inputIncludesCache ? rawInput : rawInput + cacheRead;
                const outputContribution = combo.thinkingIncludedInOutput ? rawOutput : rawOutput + thinking;
                const error = Math.abs(total - (inputContribution + outputContribution));
                if (error < bestError) {
                    bestError = error;
                    chosen = combo;
                }
            }
            outputTokens = chosen.thinkingIncludedInOutput ? rawOutput : rawOutput + thinking;
        }
        return {
            // Canonical storage: input always includes cache. If the provider sent
            // fresh input, fold the cache back in so consumers only need one rule.
            inputTokens: chosen.inputIncludesCache ? rawInput : rawInput + cacheRead,
            outputTokens,
            cacheReadTokens: cacheRead,
            cacheCreationTokens: 0,
            reasoningTokens: thinking,
            cacheReadIsSubsetOfInput: true,
            statsEligible: options.statsEligible !== false,
            statsMode: options.statsMode,
            // No contextWindow is reported; leaving it unset lets the configured
            // window (agentConstants / configOptions) drive the context meter.
        };
    }
    /** Non-empty failure text from a result envelope, or null when it succeeded. */
    extractErrorText(result) {
        const error = result?.error;
        return typeof error === 'string' && error.trim() ? error : null;
    }
    /**
     * Only a SUCCESSFUL terminal envelope counts as a result message.
     *
     * A failed `result` is reclassified to type 'error' by parseResult, and it must
     * not answer true here even though its raw payload is still `event: 'result'`.
     * StdoutHandler returns early on error events before emitting a result, but
     * ExitHandler's end-of-stream flush (for a last line with no trailing newline)
     * keys off isResultMessage alone - answering true there would emit the failure
     * text to the user as if it were the agent's answer.
     */
    isResultMessage(event) {
        return event.type === 'result';
    }
    extractSessionId(event) {
        if (event.sessionId) {
            return event.sessionId;
        }
        const raw = event.raw;
        return (raw?.conversation_id ||
            raw?.step_update?.conversation_id ||
            raw?.result?.conversation_id ||
            null);
    }
    extractUsage(event) {
        return event.usage || null;
    }
    /** Slash commands are a TUI affordance; headless runs never advertise them. */
    extractSlashCommands(_event) {
        return null;
    }
    detectErrorFromLine(line) {
        if (!line.trim()) {
            return null;
        }
        try {
            const error = this.detectErrorFromParsed(JSON.parse(line));
            if (error) {
                error.raw = { ...error.raw, errorLine: line };
                return (0, stderrSummary_1.sanitizeAgentErrorPayload)(error);
            }
            return error;
        }
        catch {
            // Not JSON - nothing structured to classify.
            return null;
        }
    }
    detectErrorFromParsed(parsed) {
        if (!isAntigravityStreamMessage(parsed) || parsed.event !== 'result') {
            return null;
        }
        const errorText = this.extractErrorText(parsed.result);
        if (!errorText) {
            return null;
        }
        const match = (0, error_patterns_1.matchErrorPattern)((0, error_patterns_1.getErrorPatterns)(this.agentId), errorText);
        const safeMessage = (0, stderrSummary_1.sanitizeDiagnosticText)(match?.message ?? errorText, { neutralizeDirectives: false });
        const safeParsedJson = (0, stderrSummary_1.projectSafeParsedJson)(parsed);
        return (0, stderrSummary_1.sanitizeAgentErrorPayload)({
            type: match?.type ?? 'unknown',
            message: safeMessage,
            recoverable: match?.recoverable ?? true,
            agentId: this.agentId,
            timestamp: Date.now(),
            // Keep the conversation association on the failure. A recoverable error
            // that loses its id cannot be retried with `--conversation`, so the retry
            // would silently start a fresh conversation instead of resuming this one.
            // The ExitHandler flush overwrites this with the Maestro session id, but
            // mid-stream callers see the provider's id.
            sessionId: parsed.result?.conversation_id,
            ...(safeParsedJson ? { parsedJson: safeParsedJson } : {}),
        });
    }
    detectErrorFromExit(exitCode, stderr, stdout, signal) {
        if (exitCode === 0 && !signal) {
            return null;
        }
        const combined = `${stderr}\n${stdout}`;
        const match = (0, error_patterns_1.matchErrorPattern)((0, error_patterns_1.getErrorPatterns)(this.agentId), combined);
        if (match) {
            return (0, stderrSummary_1.sanitizeAgentErrorPayload)({
                type: match.type,
                message: match.message,
                recoverable: match.recoverable,
                agentId: this.agentId,
                signal: signal || null,
                timestamp: Date.now(),
                raw: { exitCode, signal: signal || null, stderr, stdout },
            });
        }
        const safeSummary = (0, stderrSummary_1.buildStderrSummary)(stderr);
        const stderrPreview = safeSummary ? `: ${safeSummary}` : '';
        const statusPhrase = signal
            ? (exitCode !== null && exitCode !== undefined
                ? `exited with code ${exitCode} (signal ${signal})`
                : `terminated by signal ${signal}`)
            : (exitCode === null || exitCode === undefined
                ? 'terminated unexpectedly'
                : `exited with code ${exitCode}`);
        return (0, stderrSummary_1.sanitizeAgentErrorPayload)({
            type: 'agent_crashed',
            message: `Antigravity CLI ${statusPhrase}${stderrPreview}`,
            recoverable: true,
            agentId: this.agentId,
            signal: signal || null,
            timestamp: Date.now(),
            raw: { exitCode, signal: signal || null, stderr, stdout },
        });
    }
}
exports.AntigravityOutputParser = AntigravityOutputParser;
