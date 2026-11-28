"use strict";
/**
 * Main process constants
 *
 * Centralized constants used across the main process for Claude session parsing,
 * API pricing, demo mode detection, and pre-compiled regex patterns.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CLAUDE_PRICING = exports.CLAUDE_SESSION_PARSE_LIMITS = exports.TOKENS_PER_MILLION = exports.DEMO_DATA_PATH = exports.DEMO_MODE = exports.MAX_GROUP_CHAT_BUFFER_SIZE = exports.REGEX_SYNOPSIS_SESSION = exports.REGEX_BATCH_SESSION = exports.REGEX_AI_TAB_ID = exports.REGEX_AI_SUFFIX = exports.REGEX_PARTICIPANT_FALLBACK = exports.REGEX_PARTICIPANT_TIMESTAMP = exports.REGEX_PARTICIPANT_UUID = exports.REGEX_MODERATOR_SESSION_TIMESTAMP = exports.REGEX_MODERATOR_SESSION = void 0;
exports.debugLog = debugLog;
exports.resolveSharedDataPath = resolveSharedDataPath;
const path_1 = __importDefault(require("path"));
const os = __importStar(require("node:os"));
const modelPricing_1 = require("../shared/modelPricing");
// ============================================================================
// Pre-compiled Regex Patterns (Performance Optimization)
// ============================================================================
// These patterns are used in hot paths (process data handlers) that fire hundreds
// of times per second. Pre-compiling them avoids repeated regex compilation overhead.
// Group chat session ID patterns
//
// groupChatId is ALWAYS a uuidv4() (see group-chat-storage.ts:createGroupChat()),
// so we anchor the group-chat-id capture on the UUID format instead of a greedy
// (.+). This matters because participant display names are user-supplied and may
// contain literal "-participant-" substrings; the old greedy capture would
// backtrack to the LAST occurrence and parse to the wrong (groupChatId,
// participantName) pair, which could cause output chunks buffered in
// group-chat/output-buffer.ts to be flushed against the wrong owner - the
// suspected root cause for group-chat content leaking into Cue pipeline output.
const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
exports.REGEX_MODERATOR_SESSION = new RegExp(`^group-chat-(${UUID_PATTERN})-moderator-`, 'i');
exports.REGEX_MODERATOR_SESSION_TIMESTAMP = new RegExp(`^group-chat-(${UUID_PATTERN})-moderator-\\d+$`, 'i');
// Participant name capture is lazy ((.+?)) so the UUID/timestamp tail anchor
// determines the split rather than greedy backtracking.
exports.REGEX_PARTICIPANT_UUID = new RegExp(`^group-chat-(${UUID_PATTERN})-participant-(.+?)-(${UUID_PATTERN})$`, 'i');
exports.REGEX_PARTICIPANT_TIMESTAMP = new RegExp(`^group-chat-(${UUID_PATTERN})-participant-(.+?)-(\\d{13,})$`, 'i');
// Fallback only kicks in when neither UUID nor timestamp tail matches. It still
// requires a UUID groupChatId so we never silently parse a non-group-chat
// sessionId as one.
exports.REGEX_PARTICIPANT_FALLBACK = new RegExp(`^group-chat-(${UUID_PATTERN})-participant-([^-]+)-`, 'i');
// Web broadcast session ID patterns
// Tab IDs may contain dashes (e.g., UUIDs), so we match everything after the -ai- delimiter
// The optional -fp-{timestamp} suffix is stripped (forced parallel execution uses unique session IDs)
exports.REGEX_AI_SUFFIX = /-ai-.+$/;
exports.REGEX_AI_TAB_ID = /-ai-(.+?)(?:-fp-\d+)?$/;
// Auto Run session ID patterns (batch and synopsis operations)
// Format: {sessionId}-batch-{timestamp} or {sessionId}-synopsis-{timestamp}
exports.REGEX_BATCH_SESSION = /-batch-\d+$/;
exports.REGEX_SYNOPSIS_SESSION = /-synopsis-\d+$/;
// ============================================================================
// Buffer Size Limits
// ============================================================================
/**
 * Maximum buffer size for group chat output (10MB).
 * Prevents memory exhaustion from extremely large outputs.
 * Larger than process-manager's 100KB because group chat conversations can be lengthy.
 */
exports.MAX_GROUP_CHAT_BUFFER_SIZE = 10 * 1024 * 1024; // 10MB
// ============================================================================
// Debug Logging (Performance Optimization)
// ============================================================================
// Debug logs in hot paths (data handlers) are disabled in production to avoid
// performance overhead from string interpolation and console I/O on every data chunk.
const DEBUG_GROUP_CHAT = process.env.NODE_ENV === 'development' || process.env.DEBUG_GROUP_CHAT === '1';
/** Log debug message only in development mode. Avoids overhead in production. */
function debugLog(prefix, message, ...args) {
    if (DEBUG_GROUP_CHAT) {
        console.log(`[${prefix}] ${message}`, ...args);
    }
}
/**
 * Demo mode flag - enables isolated data directory for fresh demos
 * Activated via --demo CLI flag or MAESTRO_DEMO_DIR environment variable
 */
exports.DEMO_MODE = process.argv.includes('--demo') || !!process.env.MAESTRO_DEMO_DIR;
/**
 * Demo data directory path (only meaningful when DEMO_MODE is true)
 */
exports.DEMO_DATA_PATH = process.env.MAESTRO_DEMO_DIR || path_1.default.join(os.tmpdir(), 'maestro-demo');
/**
 * Directory of the stores every build on this machine shares (provider configs
 * and detected capabilities), so a development build reuses the binary paths
 * and env vars already set up in the installed app.
 *
 * A demo profile is the exception. It is a sealed, throwaway directory, and
 * through the shared path a demo instance both read the user's real provider
 * config and wrote back into it: a custom binary path set while testing in a
 * demo became the binary the installed app spawned.
 */
function resolveSharedDataPath(userDataPath, demo = { enabled: exports.DEMO_MODE, path: exports.DEMO_DATA_PATH }) {
    return demo.enabled ? demo.path : userDataPath;
}
/**
 * Token divisor for converting to millions (used in cost calculations)
 */
exports.TOKENS_PER_MILLION = 1000000;
/**
 * Limits for parsing Claude Code session JSONL files
 * These limits optimize scanning by avoiding full file reads for metadata extraction
 */
exports.CLAUDE_SESSION_PARSE_LIMITS = {
    /** Max lines to scan from start of file to find first user message */
    FIRST_MESSAGE_SCAN_LINES: 20,
    /** Max lines to scan from end of file to find last timestamp */
    LAST_TIMESTAMP_SCAN_LINES: 10,
    /** Max lines to scan for oldest timestamp in stats calculation */
    OLDEST_TIMESTAMP_SCAN_LINES: 5,
    /** Max characters for first message preview */
    FIRST_MESSAGE_PREVIEW_LENGTH: 200,
};
/**
 * Default Claude API pricing (per million tokens), flat Sonnet-tier fallback.
 *
 * @deprecated Per-model pricing now lives in `src/shared/modelPricing.ts`. This
 * re-export is the unknown-model default; prefer `resolveModelPricing(modelId)`
 * or `calculateModelCost(tokens, modelId)` for accurate per-model cost.
 */
exports.CLAUDE_PRICING = modelPricing_1.DEFAULT_MODEL_PRICING;
