"use strict";
/**
 * Tests for the main-process Context Timeline capture log (finding S1).
 *
 * Covers the append/get round trip, seq monotonicity, the per-session cap with
 * its `trimmed` flag, base-session grouping across parallel AI tabs, and removal.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const context_timeline_log_1 = require("../context-timeline-log");
const usage = (overrides = {}) => ({
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadInputTokens: 200,
    cacheCreationInputTokens: 100,
    totalCostUsd: 0.05,
    contextWindow: 200000,
    ...overrides,
});
(0, vitest_1.describe)('context-timeline-log', () => {
    (0, vitest_1.beforeEach)(() => {
        (0, context_timeline_log_1.__resetUsageCaptureLogForTests)();
    });
    (0, vitest_1.it)('round trips appended captures for the base session', () => {
        (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage({ inputTokens: 1 }));
        (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage({ inputTokens: 2 }));
        const { captures, trimmed } = (0, context_timeline_log_1.getUsageCaptures)('agent-1');
        (0, vitest_1.expect)(trimmed).toBe(false);
        (0, vitest_1.expect)(captures).toHaveLength(2);
        (0, vitest_1.expect)(captures.map((c) => c.usageStats.inputTokens)).toEqual([1, 2]);
        (0, vitest_1.expect)(captures[0].sessionId).toBe('agent-1');
        (0, vitest_1.expect)(captures[0].timestamp).toBeGreaterThan(0);
    });
    (0, vitest_1.it)('assigns strictly increasing seq numbers across sessions', () => {
        const a = (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage());
        const b = (0, context_timeline_log_1.appendUsageCapture)('agent-2', usage());
        const c = (0, context_timeline_log_1.appendUsageCapture)('agent-1-ai-tab1', usage());
        (0, vitest_1.expect)(b).toBeGreaterThan(a);
        (0, vitest_1.expect)(c).toBeGreaterThan(b);
    });
    (0, vitest_1.it)('merges parallel AI tabs into one seq-ordered stream for the agent', () => {
        (0, context_timeline_log_1.appendUsageCapture)('agent-1-ai-tab1', usage({ inputTokens: 1 }));
        (0, context_timeline_log_1.appendUsageCapture)('agent-1-ai-tab2', usage({ inputTokens: 2 }));
        (0, context_timeline_log_1.appendUsageCapture)('agent-1-ai-tab1', usage({ inputTokens: 3 }));
        // A different agent whose id merely shares a prefix must NOT leak in as
        // the same session, but the prefix superset does return it - the renderer
        // filters on the exact parsed base id.
        (0, context_timeline_log_1.appendUsageCapture)('agent-2', usage({ inputTokens: 99 }));
        const { captures } = (0, context_timeline_log_1.getUsageCaptures)('agent-1');
        (0, vitest_1.expect)(captures.map((c) => c.usageStats.inputTokens)).toEqual([1, 2, 3]);
        (0, vitest_1.expect)(captures.map((c) => c.seq)).toEqual([...captures.map((c) => c.seq)].sort((x, y) => x - y));
    });
    (0, vitest_1.it)('does not return captures from an unrelated session', () => {
        (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage());
        (0, vitest_1.expect)((0, context_timeline_log_1.getUsageCaptures)('agent-2').captures).toHaveLength(0);
    });
    (0, vitest_1.it)('caps the per-session log and flags it as trimmed', () => {
        for (let i = 0; i < context_timeline_log_1.MAX_CAPTURES_PER_SESSION + 5; i++) {
            (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage({ inputTokens: i }));
        }
        const { captures, trimmed } = (0, context_timeline_log_1.getUsageCaptures)('agent-1');
        (0, vitest_1.expect)(trimmed).toBe(true);
        (0, vitest_1.expect)(captures).toHaveLength(context_timeline_log_1.MAX_CAPTURES_PER_SESSION);
        // Oldest dropped, newest kept.
        (0, vitest_1.expect)(captures[0].usageStats.inputTokens).toBe(5);
        (0, vitest_1.expect)(captures[captures.length - 1].usageStats.inputTokens).toBe(context_timeline_log_1.MAX_CAPTURES_PER_SESSION + 4);
    });
    (0, vitest_1.it)('removes every capture belonging to a deleted agent', () => {
        (0, context_timeline_log_1.appendUsageCapture)('agent-1', usage());
        (0, context_timeline_log_1.appendUsageCapture)('agent-1-ai-tab1', usage());
        (0, context_timeline_log_1.appendUsageCapture)('agent-9', usage());
        (0, context_timeline_log_1.removeSessionCaptures)('agent-1');
        (0, vitest_1.expect)((0, context_timeline_log_1.getUsageCaptures)('agent-1').captures).toHaveLength(0);
        (0, vitest_1.expect)((0, context_timeline_log_1.getUsageCaptures)('agent-9').captures).toHaveLength(1);
    });
    (0, vitest_1.it)('ignores an empty session id on append and query', () => {
        (0, vitest_1.expect)(() => (0, context_timeline_log_1.appendUsageCapture)('', usage())).not.toThrow();
        (0, vitest_1.expect)((0, context_timeline_log_1.getUsageCaptures)('').captures).toHaveLength(0);
    });
});
