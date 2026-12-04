"use strict";
/**
 * Helpers for the per-agent {@link UsageStats} that accumulates live during a
 * run and persists to `maestro-sessions.json`. This is the in-hand, per-Maestro-
 * agent token/cost number the dashboard surfaces (agent cards, agent detail)
 * read - distinct from the transcript-derived Cost & Tokens accessor, which is
 * the full-history, per-account/model ground truth.
 *
 * Centralized so every surface sums the same four token buckets and resolves
 * cost the same way (provider-reported `totalCostUsd` when present, rate-table
 * estimate otherwise). No Electron imports.
 *
 * {@link aggregateRangeUsage} at the bottom answers the same question over a
 * TIME RANGE instead, off the stats DB's per-session totals. A lifetime counter
 * cannot move when a range selector does, so a surface under one must use it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sumUsageTokens = sumUsageTokens;
exports.hasUsage = hasUsage;
exports.resolveUsageCost = resolveUsageCost;
exports.aggregateUsage = aggregateUsage;
exports.aggregateRangeUsage = aggregateRangeUsage;
const modelPricing_1 = require("./modelPricing");
/** Sum of the four token buckets (input + output + cache read + cache creation). */
function sumUsageTokens(usage) {
    if (!usage)
        return 0;
    return ((usage.inputTokens || 0) +
        (usage.outputTokens || 0) +
        (usage.cacheReadInputTokens || 0) +
        (usage.cacheCreationInputTokens || 0));
}
/** True when a usage record carries any tokens at all. */
function hasUsage(usage) {
    return sumUsageTokens(usage) > 0;
}
/**
 * Resolve a usage record's cost: the provider-reported `totalCostUsd` when it's
 * present and non-zero, otherwise a rate-table estimate for `model`. Returns
 * `{ costUsd, estimated }` so callers can flag estimates in the UI.
 */
function resolveUsageCost(usage, model) {
    if (!usage)
        return { costUsd: 0, estimated: false };
    if (typeof usage.totalCostUsd === 'number' && usage.totalCostUsd > 0) {
        return { costUsd: usage.totalCostUsd, estimated: false };
    }
    const costUsd = (0, modelPricing_1.calculateModelCost)({
        inputTokens: usage.inputTokens || 0,
        outputTokens: usage.outputTokens || 0,
        cacheReadTokens: usage.cacheReadInputTokens || 0,
        cacheCreationTokens: usage.cacheCreationInputTokens || 0,
    }, model);
    return { costUsd, estimated: costUsd > 0 };
}
function emptyAggregate() {
    return {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        costEstimated: false,
        count: 0,
    };
}
/**
 * Sum usage across a set of `{ usageStats, model }` records (e.g. the loaded
 * sessions). Records without usage are skipped; cost is resolved per record so a
 * mix of reported and estimated costs is handled correctly.
 */
function aggregateUsage(records) {
    const agg = emptyAggregate();
    for (const { usageStats, model } of records) {
        if (!hasUsage(usageStats))
            continue;
        const u = usageStats;
        const cacheInside = u.cacheReadIsSubsetOfInput === true || /codex/i.test(model || '');
        agg.inputTokens += cacheInside
            ? Math.max(0, (u.inputTokens || 0) - (u.cacheReadInputTokens || 0))
            : (u.inputTokens || 0);
        agg.outputTokens += u.outputTokens || 0;
        agg.cacheReadInputTokens += u.cacheReadInputTokens || 0;
        agg.cacheCreationInputTokens += u.cacheCreationInputTokens || 0;
        const { costUsd, estimated } = resolveUsageCost(u, model);
        agg.costUsd += costUsd;
        if (estimated && costUsd > 0)
            agg.costEstimated = true;
        agg.count++;
    }
    agg.totalTokens =
        agg.inputTokens + agg.outputTokens + agg.cacheReadInputTokens + agg.cacheCreationInputTokens;
    return agg;
}
/**
 * Sum `StatsAggregation.bySessionTokens` into one total.
 *
 * This is the RANGE-scoped answer to "how many tokens did I burn", and it is a
 * different question from {@link aggregateUsage}: that one sums each agent's
 * persisted lifetime counter, which by construction cannot move when the
 * dashboard's range selector changes. Any surface that sits under a range
 * selector must read this instead.
 *
 * `modelForSession` is optional and only affects COST. The stats DB stores the
 * provider-REPORTED cost per turn and nothing else, so a provider that prices
 * nothing itself leaves the column at zero; pass a model resolver and those
 * sessions fall back to the same rate-table estimate `resolveUsageCost` applies
 * to a live agent, with `costEstimated` set so the UI can mark it `~`. Omit it
 * and the total is reported cost only.
 */
function aggregateRangeUsage(bySessionTokens, modelForSession) {
    const agg = { ...emptyAggregate(), pricedQueries: 0 };
    for (const [sessionId, totals] of Object.entries(bySessionTokens ?? {})) {
        // Codex/Antigravity store cacheRead INSIDE input; DSH/Claude keep it
        // separate. Normalize before summing so the range total counts each
        // token once.
        const cacheInside = totals.agentType === 'codex' || totals.agentType === 'antigravity';
        agg.inputTokens += cacheInside
            ? Math.max(0, totals.inputTokens - totals.cacheReadTokens)
            : totals.inputTokens;
        agg.outputTokens += totals.outputTokens;
        agg.cacheReadInputTokens += totals.cacheReadTokens;
        agg.cacheCreationInputTokens += totals.cacheCreationTokens;
        agg.pricedQueries += totals.pricedQueries;
        agg.count++;
        if (totals.costUsd > 0) {
            agg.costUsd += totals.costUsd;
            continue;
        }
        if (!modelForSession)
            continue;
        const model = modelForSession(sessionId) || (totals.agentType === 'codex' ? 'gpt-5-codex' : undefined);
        const estimated = (0, modelPricing_1.calculateModelCost)({
            inputTokens: totals.inputTokens,
            outputTokens: totals.outputTokens,
            cacheReadTokens: totals.cacheReadTokens,
            cacheCreationTokens: totals.cacheCreationTokens,
        }, model);
        agg.costUsd += estimated;
        if (estimated > 0)
            agg.costEstimated = true;
    }
    agg.totalTokens =
        agg.inputTokens + agg.outputTokens + agg.cacheReadInputTokens + agg.cacheCreationInputTokens;
    return agg;
}
