"use strict";
/**
 * Token accounting for Codex CLI rollout transcripts.
 *
 * Codex reports usage in two shapes and only one of them is incremental:
 *
 * - `turn.completed` carries `usage` for THAT turn (legacy / app-server format).
 * - `event_msg` + `payload.type === 'token_count'` carries
 *   `info.last_token_usage` for that turn AND `info.total_token_usage`, which is
 *   the running SESSION TOTAL.
 *
 * Summing `total_token_usage` across events is the trap: a session with N turns
 * then reports 1+2+...+N times its real tokens, so cost grows with the SQUARE of
 * the conversation length. On a real corpus that inflated 1.3B input tokens into
 * 75B and turned a ~$350 estimate into ~$250,000, which is why Codex could
 * outrank Claude on a dashboard driven almost entirely by Claude agents.
 *
 * Every Codex transcript scan goes through this accumulator so the three call
 * sites that used to hand-roll the sum cannot disagree again. No Electron
 * imports, so the CLI can bundle it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CodexTokenCounts = void 0;
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
/**
 * Accumulates a Codex session's real token totals from its rollout events.
 *
 * Reasoning output is folded into `outputTokens` (it is billed as output), and
 * `cachedTokens` stays a SUBSET of `inputTokens`, matching how Codex reports it.
 * Pricing accounts for that via `CACHE_READ_SUBSET_OF_INPUT` in `modelPricing`.
 */
class CodexTokenCounts {
    constructor() {
        this.input = 0;
        this.output = 0;
        this.cached = 0;
        this.sawAny = false;
        /** Last `total_token_usage` seen, for the delta fallback below. */
        this.previousTotal = null;
    }
    /** Add a per-turn usage record (`turn.completed.usage`). */
    addTurn(usage) {
        if (!usage)
            return;
        this.input += num(usage.input_tokens);
        this.output += num(usage.output_tokens) + num(usage.reasoning_output_tokens);
        this.cached += num(usage.cached_input_tokens);
        this.sawAny = true;
    }
    /**
     * Add a `token_count` event. Prefers `last_token_usage` (the turn's own
     * numbers). When only the cumulative `total_token_usage` is present, adds the
     * delta since the previous event instead of the whole running total; a total
     * that moves BACKWARDS means the session restarted its counter (a resume or a
     * fork), so the new value is taken whole rather than clamped to zero.
     */
    addTokenCountEvent(info) {
        if (!info)
            return;
        if (info.last_token_usage) {
            this.addTurn(info.last_token_usage);
            // Keep the baseline current so a later event that drops
            // `last_token_usage` still produces a correct delta.
            if (info.total_token_usage)
                this.previousTotal = info.total_token_usage;
            return;
        }
        const total = info.total_token_usage;
        if (!total)
            return;
        const previous = this.previousTotal;
        const restarted = previous !== null && num(total.input_tokens) < num(previous.input_tokens);
        const base = restarted ? null : previous;
        this.input += num(total.input_tokens) - num(base?.input_tokens);
        this.output +=
            num(total.output_tokens) -
                num(base?.output_tokens) +
                (num(total.reasoning_output_tokens) - num(base?.reasoning_output_tokens));
        this.cached += num(total.cached_input_tokens) - num(base?.cached_input_tokens);
        this.sawAny = true;
        this.previousTotal = total;
    }
    /** Total input tokens, cached ones included (Codex counts them inside input). */
    get inputTokens() {
        return this.input;
    }
    /** Total output tokens, reasoning tokens included. */
    get outputTokens() {
        return this.output;
    }
    /** Cached input tokens - a SUBSET of {@link inputTokens}, not an addition. */
    get cachedTokens() {
        return this.cached;
    }
    /** True when no usage event contributed anything. */
    get isEmpty() {
        return !this.sawAny || (this.input === 0 && this.output === 0 && this.cached === 0);
    }
}
exports.CodexTokenCounts = CodexTokenCounts;
