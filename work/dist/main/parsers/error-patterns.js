"use strict";
/**
 * Agent Error Patterns (main process)
 *
 * The patterns themselves live in `src/shared/agentErrorPatterns.ts` so both
 * processes can share ONE bank - the wizard classifies agent output in the
 * renderer, and a second hand-maintained copy there had already drifted behind
 * this one. This module is the main-process face of it: same API, plus the
 * logger the shared module cannot import.
 *
 * Import this path from main code and `shared/agentErrorPatterns` from renderer
 * code. Both reach the same registry object, so `registerErrorPatterns()` in a
 * test still affects `getErrorPatterns()` here.
 *
 * Usage:
 * ```typescript
 * import { getErrorPatterns, matchErrorPattern } from './error-patterns';
 *
 * const patterns = getErrorPatterns('claude-code');
 * const errorType = matchErrorPattern(patterns, line);
 * if (errorType) {
 *   // Handle error
 * }
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setErrorPatternLogSink = exports.getSshErrorPatterns = exports.matchSshErrorPattern = exports.clearPatternRegistry = exports.registerErrorPatterns = exports.matchErrorPattern = exports.getErrorPatterns = exports.isClaudeLimitNotice = exports.ERROR_PATTERN_DEFAULT_MIN_CHUNK_LENGTH = exports.SSH_ERROR_PATTERNS = void 0;
const agentErrorPatterns_1 = require("../../shared/agentErrorPatterns");
const logger_1 = require("../utils/logger");
// Installed on import, before any consumer can call into the bank: main keeps
// the diagnostics it has always emitted, and the renderer (which never imports
// this file) leaves the sink unset and gets silence.
(0, agentErrorPatterns_1.setErrorPatternLogSink)((level, message, data) => {
    switch (level) {
        case 'warn':
            logger_1.logger.warn(message);
            break;
        case 'debug':
            logger_1.logger.debug(message);
            break;
        default:
            logger_1.logger.info(message, 'error-patterns', data);
    }
});
var agentErrorPatterns_2 = require("../../shared/agentErrorPatterns");
Object.defineProperty(exports, "SSH_ERROR_PATTERNS", { enumerable: true, get: function () { return agentErrorPatterns_2.SSH_ERROR_PATTERNS; } });
Object.defineProperty(exports, "ERROR_PATTERN_DEFAULT_MIN_CHUNK_LENGTH", { enumerable: true, get: function () { return agentErrorPatterns_2.ERROR_PATTERN_DEFAULT_MIN_CHUNK_LENGTH; } });
Object.defineProperty(exports, "isClaudeLimitNotice", { enumerable: true, get: function () { return agentErrorPatterns_2.isClaudeLimitNotice; } });
Object.defineProperty(exports, "getErrorPatterns", { enumerable: true, get: function () { return agentErrorPatterns_2.getErrorPatterns; } });
Object.defineProperty(exports, "matchErrorPattern", { enumerable: true, get: function () { return agentErrorPatterns_2.matchErrorPattern; } });
Object.defineProperty(exports, "registerErrorPatterns", { enumerable: true, get: function () { return agentErrorPatterns_2.registerErrorPatterns; } });
Object.defineProperty(exports, "clearPatternRegistry", { enumerable: true, get: function () { return agentErrorPatterns_2.clearPatternRegistry; } });
Object.defineProperty(exports, "matchSshErrorPattern", { enumerable: true, get: function () { return agentErrorPatterns_2.matchSshErrorPattern; } });
Object.defineProperty(exports, "getSshErrorPatterns", { enumerable: true, get: function () { return agentErrorPatterns_2.getSshErrorPatterns; } });
Object.defineProperty(exports, "setErrorPatternLogSink", { enumerable: true, get: function () { return agentErrorPatterns_2.setErrorPatternLogSink; } });
