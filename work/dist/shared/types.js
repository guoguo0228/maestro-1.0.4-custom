"use strict";
// Shared type definitions for Maestro CLI and Electron app
// These types are used by both the CLI tool and the renderer process
Object.defineProperty(exports, "__esModule", { value: true });
exports.MarketplaceImportError = exports.MarketplaceCacheError = exports.MarketplaceFetchError = exports.DEFAULT_CAPABILITIES = exports.THINKING_MODES = exports.isValidAgentId = exports.AGENT_IDS = void 0;
exports.nextThinkingMode = nextThinkingMode;
exports.asThinkingMode = asThinkingMode;
exports.isWorktreeGroup = isWorktreeGroup;
exports.isLimitError = isLimitError;
// Re-export agent ID constants and types from the single source of truth
var agentIds_1 = require("./agentIds");
Object.defineProperty(exports, "AGENT_IDS", { enumerable: true, get: function () { return agentIds_1.AGENT_IDS; } });
Object.defineProperty(exports, "isValidAgentId", { enumerable: true, get: function () { return agentIds_1.isValidAgentId; } });
/**
 * Cycle order for the thinking chip, shared by the composer's toggle and
 * `maestro-cli tab thinking <tab-id> cycle`. One list so a click and a CLI
 * cycle can never disagree about what comes next.
 */
exports.THINKING_MODES = ['off', 'on', 'sticky'];
/** The mode one step along {@link THINKING_MODES}; treats `undefined` as `'off'`. */
function nextThinkingMode(mode) {
    const index = exports.THINKING_MODES.indexOf(mode ?? 'off');
    return exports.THINKING_MODES[(index + 1) % exports.THINKING_MODES.length];
}
/** Narrow an unknown value to a {@link ThinkingMode}, or `undefined` if it isn't one. */
function asThinkingMode(value) {
    return exports.THINKING_MODES.includes(value) ? value : undefined;
}
/**
 * Default capabilities - safe defaults for unknown agents.
 * All capabilities disabled by default (conservative approach).
 */
exports.DEFAULT_CAPABILITIES = {
    supportsResume: false,
    supportsReadOnlyMode: false,
    supportsJsonOutput: false,
    supportsSessionId: false,
    supportsImageInput: false,
    supportsImageInputOnResume: false,
    supportsSlashCommands: false,
    supportsSessionStorage: false,
    supportsCostTracking: false,
    supportsUsageStats: false,
    supportsBatchMode: false,
    requiresPromptToStart: false,
    supportsStreaming: false,
    supportsResultMessages: false,
    supportsModelSelection: false,
    supportsStreamJsonInput: false,
    supportsPromptViaStdin: false,
    supportsThinkingDisplay: false,
    supportsContextMerge: false,
    supportsContextExport: false,
    supportsWizard: false,
    supportsGroupChatModeration: false,
    usesJsonLineOutput: false,
    usesCombinedContextWindow: false,
    supportsAppendSystemPrompt: false,
    supportsProjectMemory: false,
    supportsAdditionalDirectories: false,
    tokenSpeedMeasurement: 'none',
};
function isWorktreeGroup(group) {
    return group.kind === 'worktree' || group.emoji === '🌳';
}
/**
 * True when an agent error is a provider "limit pause" - a token/API/credit or
 * rate limit the agent can resume from once the window reopens. Both
 * `rate_limited` and `token_exhaustion` count (some providers surface credit
 * exhaustion as the latter). Single source of truth so every call site (error
 * listener, goal runner, auto-resume coordinator) agrees on what to pause on.
 */
function isLimitError(err) {
    return err.type === 'rate_limited' || err.type === 'token_exhaustion';
}
var marketplace_types_1 = require("./marketplace-types");
Object.defineProperty(exports, "MarketplaceFetchError", { enumerable: true, get: function () { return marketplace_types_1.MarketplaceFetchError; } });
Object.defineProperty(exports, "MarketplaceCacheError", { enumerable: true, get: function () { return marketplace_types_1.MarketplaceCacheError; } });
Object.defineProperty(exports, "MarketplaceImportError", { enumerable: true, get: function () { return marketplace_types_1.MarketplaceImportError; } });
