"use strict";
/**
 * Pricing utilities for AI agent cost calculations.
 *
 * Thin main-process re-export of the shared, model-aware pricing in
 * `src/shared/modelPricing.ts`. Kept as a stable import surface for existing
 * call sites; new code should prefer `calculateModelCost` / `computeClaudeUsageCost`
 * so cost reflects the model that was actually used.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MODEL_PRICING = exports.MODEL_PRICING = exports.resolveModelPricing = exports.computeClaudeUsageCost = exports.calculateModelCost = void 0;
exports.calculateCost = calculateCost;
exports.calculateClaudeCost = calculateClaudeCost;
const modelPricing_1 = require("../../shared/modelPricing");
var modelPricing_2 = require("../../shared/modelPricing");
Object.defineProperty(exports, "calculateModelCost", { enumerable: true, get: function () { return modelPricing_2.calculateModelCost; } });
Object.defineProperty(exports, "computeClaudeUsageCost", { enumerable: true, get: function () { return modelPricing_2.computeClaudeUsageCost; } });
Object.defineProperty(exports, "resolveModelPricing", { enumerable: true, get: function () { return modelPricing_2.resolveModelPricing; } });
Object.defineProperty(exports, "MODEL_PRICING", { enumerable: true, get: function () { return modelPricing_2.MODEL_PRICING; } });
Object.defineProperty(exports, "DEFAULT_MODEL_PRICING", { enumerable: true, get: function () { return modelPricing_2.DEFAULT_MODEL_PRICING; } });
/**
 * Calculate cost for an AI session based on token counts and pricing config.
 *
 * Defaults to the flat Sonnet-tier pricing. When the model is known, prefer
 * `calculateModelCost(tokens, modelId)` for per-model accuracy.
 *
 * @example
 * ```typescript
 * const cost = calculateCost({
 *   inputTokens: 1000,
 *   outputTokens: 500,
 *   cacheReadTokens: 200,
 *   cacheCreationTokens: 100
 * });
 * ```
 */
function calculateCost(tokens, pricing = modelPricing_1.DEFAULT_MODEL_PRICING) {
    return (0, modelPricing_1.calculateWithPricing)(tokens, pricing);
}
/**
 * Calculate cost using individual token parameters (legacy interface).
 *
 * @deprecated Use calculateModelCost() with a model ID, or calculateCost() with a
 * TokenCounts object.
 */
function calculateClaudeCost(inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens) {
    return (0, modelPricing_1.calculateWithPricing)({
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
    });
}
