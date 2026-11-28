"use strict";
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
exports.sanitizeClaudeTranscriptBeforeApiResume = sanitizeClaudeTranscriptBeforeApiResume;
const path = __importStar(require("path"));
const claude_transcript_sanitizer_1 = require("../../../agents/claude-transcript-sanitizer");
const pathUtils_1 = require("../../../../shared/pathUtils");
const logger_1 = require("../../../utils/logger");
const LOG_CONTEXT = '[ProcessManager]';
/**
 * Strip subscription-account thinking blocks from a Claude Code transcript before
 * an API-mode `--resume` re-sends them.
 *
 * Interactive (maestro-p) turns persist thinking as signature-only shells bound
 * to the Max-plan subscription account. Resuming them under the API token source
 * trips Anthropic's "thinking blocks cannot be modified" 400 and poisons the
 * conversation for every later `--resume`. Stripping is benign (thinking is
 * ephemeral reasoning) and the only thing that resumes cleanly across the mode
 * switch. Best-effort: a failure here just means the resume might still hit the
 * 400, so it must never abort the spawn.
 */
function sanitizeClaudeTranscriptBeforeApiResume(args) {
    const { configDirKey, cwd, agentSessionId, sessionId } = args;
    try {
        const transcriptPath = path.join(configDirKey, 'projects', (0, pathUtils_1.encodeClaudeProjectPath)(cwd), `${agentSessionId}.jsonl`);
        const result = (0, claude_transcript_sanitizer_1.stripThinkingFromTranscript)(transcriptPath);
        if (result.sanitized) {
            logger_1.logger.info('Sanitized transcript thinking blocks before API resume', LOG_CONTEXT, {
                sessionId,
                droppedRows: result.droppedRows,
                strippedBlocks: result.strippedBlocks,
            });
        }
    }
    catch (err) {
        logger_1.logger.warn('Failed to sanitize transcript before API resume; continuing', LOG_CONTEXT, {
            sessionId,
            error: err.message,
        });
    }
}
