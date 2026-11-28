"use strict";
/**
 * Per-model token/cost accumulation for the Cost & Tokens dashboard.
 *
 * Each agent's session storage already iterates its transcript to sum token
 * totals; three of them (claude, opencode, copilot) know the model id behind
 * every usage record and the other two lock a single model per session. This
 * accumulator lets every storage fold that per-model data into a uniform
 * {@link ModelTokenUsage}[] with one small helper, instead of each reinventing
 * the map + cost logic.
 *
 * Cost policy (approach: trust provider numbers, estimate only when forced):
 * - When a provider reports a real cost (opencode's per-message `cost`), pass it
 *   to {@link ModelUsageAccumulator.add} - the bucket is marked `costEstimated:
 *   false`.
 * - When no cost is reported (codex, copilot, factory, and claude which is itself
 *   rate-table priced), omit it - the bucket's cost is computed from
 *   `modelPricing` and marked `costEstimated: true`.
 *
 * No Electron imports, so the CLI can bundle this alongside `modelPricing`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModelUsageAccumulator = void 0;
exports.claudeModelUsage = claudeModelUsage;
const modelPricing_1 = require("./modelPricing");
function emptyBucket() {
    return {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        reportedCostUsd: 0,
        hasReportedCost: false,
    };
}
/**
 * Accumulates token counts (and optional provider-reported cost) per normalized
 * model id, then finalizes to a {@link ModelTokenUsage}[] with cost either
 * summed from the reported figures or estimated from the rate table.
 */
class ModelUsageAccumulator {
    constructor() {
        this.buckets = new Map();
    }
    /**
     * Add one usage record for `rawModel`. Pass `reportedCostUsd` only when the
     * provider emits a real cost for this record; omit it to have the cost
     * estimated from the rate table at finalize time.
     */
    add(rawModel, tokens, reportedCostUsd) {
        const model = (0, modelPricing_1.normalizeModelId)(rawModel ?? '');
        let bucket = this.buckets.get(model);
        if (!bucket) {
            bucket = emptyBucket();
            this.buckets.set(model, bucket);
        }
        bucket.inputTokens += tokens.inputTokens || 0;
        bucket.outputTokens += tokens.outputTokens || 0;
        bucket.cacheReadTokens += tokens.cacheReadTokens ?? 0;
        bucket.cacheCreationTokens += tokens.cacheCreationTokens ?? 0;
        if (typeof reportedCostUsd === 'number' && Number.isFinite(reportedCostUsd)) {
            bucket.reportedCostUsd += reportedCostUsd;
            bucket.hasReportedCost = true;
        }
    }
    /** Whether any usage has been recorded. */
    get isEmpty() {
        return this.buckets.size === 0;
    }
    /** Collapse to the dashboard shape, computing estimated cost where none was reported. */
    finalize() {
        const result = [];
        for (const [model, bucket] of this.buckets) {
            const tokens = {
                inputTokens: bucket.inputTokens,
                outputTokens: bucket.outputTokens,
                cacheReadTokens: bucket.cacheReadTokens,
                cacheCreationTokens: bucket.cacheCreationTokens,
            };
            const costEstimated = !bucket.hasReportedCost;
            result.push({
                model,
                inputTokens: bucket.inputTokens,
                outputTokens: bucket.outputTokens,
                cacheReadTokens: bucket.cacheReadTokens,
                cacheCreationTokens: bucket.cacheCreationTokens,
                costUsd: costEstimated
                    ? (0, modelPricing_1.calculateModelCost)(tokens, model || undefined)
                    : bucket.reportedCostUsd,
                costEstimated,
            });
        }
        return result;
    }
}
exports.ModelUsageAccumulator = ModelUsageAccumulator;
/**
 * Map the rate-table `byModel` split from `computeClaudeUsageCost` straight to
 * {@link ModelTokenUsage}[]. Claude's cost is itself rate-table priced, so every
 * bucket is flagged `costEstimated: true`.
 */
function claudeModelUsage(byModel) {
    return byModel.map((m) => ({
        model: (0, modelPricing_1.normalizeModelId)(m.model),
        inputTokens: m.inputTokens,
        outputTokens: m.outputTokens,
        cacheReadTokens: m.cacheReadTokens,
        cacheCreationTokens: m.cacheCreationTokens,
        costUsd: m.costUsd,
        costEstimated: true,
    }));
}
