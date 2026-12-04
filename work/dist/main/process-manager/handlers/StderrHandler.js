"use strict";
// src/main/process-manager/handlers/StderrHandler.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.StderrHandler = void 0;
const terminalFilter_1 = require("../../utils/terminalFilter");
const logger_1 = require("../../utils/logger");
const error_patterns_1 = require("../../parsers/error-patterns");
const bufferUtils_1 = require("../utils/bufferUtils");
const stderrSummary_1 = require("../utils/stderrSummary");
/**
 * Matches Codex Rust tracing log lines emitted to stderr.
 * Format: "TIMESTAMP LEVEL module::path: message"
 * e.g. "2026-02-08T04:39:23.868314Z ERROR codex_core::rollout::list: state db missing ..."
 */
const CODEX_TRACING_LINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[\d.]*Z\s+(?:TRACE|DEBUG|INFO|WARN|ERROR)\s+\w+/;
/**
 * Handles stderr data processing for child processes.
 * Detects agent errors, SSH errors, and accumulates stderr for exit analysis.
 */
class StderrHandler {
    constructor(deps) {
        this.processes = deps.processes;
        this.emitter = deps.emitter;
    }
    /**
     * Handle stderr data for a session
     */
    handleData(sessionId, stderrData) {
        const managedProcess = this.processes.get(sessionId);
        if (!managedProcess)
            return;
        const { outputParser, toolType } = managedProcess;
        logger_1.logger.debug('[ProcessManager] stderr event fired', 'ProcessManager', {
            sessionId,
            dataLength: stderrData.length,
            byteLength: Buffer.byteLength(stderrData, 'utf8'),
            lineCount: stderrData ? stderrData.split(/\r?\n/).length : 0,
        });
        // Accumulate stderr for error detection at exit (with UTF-8 byte tail limit and provenance tracking)
        const nextStderr = (0, bufferUtils_1.appendToBufferWithState)(managedProcess.stderrBuffer || '', stderrData, undefined, {
            truncated: Boolean(managedProcess.stderrTruncated),
            clean: managedProcess.stderrTruncated ? Boolean(managedProcess.stderrTruncatedClean) : true,
        });
        managedProcess.stderrBuffer = nextStderr.buffer;
        managedProcess.stderrTruncated = nextStderr.truncated;
        managedProcess.stderrTruncatedClean = nextStderr.clean;
        // Check for errors in stderr using the parser (if available).
        // `!interrupted` matches StdoutHandler: a turn the user stopped must not
        // surface as a crash, and several agents write a farewell to stderr on
        // their way out.
        if (outputParser && !managedProcess.errorEmitted && !managedProcess.interrupted) {
            const rawError = outputParser.detectErrorFromLine(stderrData);
            if (rawError) {
                rawError.sessionId = sessionId;
                const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)(rawError);
                managedProcess.errorEmitted = true;
                logger_1.logger.debug('[ProcessManager] Error detected from stderr', 'ProcessManager', {
                    sessionId,
                    errorType: agentError.type,
                    errorMessage: agentError.message,
                });
                this.emitter.emit('agent-error', sessionId, agentError);
            }
        }
        // Check for SSH-specific errors in stderr (only when running via SSH remote).
        // Same `!interrupted` rule as above: tearing down the remote process is
        // what produces these lines when the user stops a turn.
        if (!managedProcess.errorEmitted && !managedProcess.interrupted && managedProcess.sshRemoteId) {
            const sshError = (0, error_patterns_1.matchSshErrorPattern)(stderrData);
            if (sshError) {
                managedProcess.errorEmitted = true;
                const agentError = (0, stderrSummary_1.sanitizeAgentErrorPayload)({
                    type: sshError.type,
                    message: sshError.message,
                    recoverable: sshError.recoverable,
                    agentId: toolType,
                    sessionId,
                    sshRemoteId: managedProcess.sshRemoteId,
                    timestamp: Date.now(),
                    raw: {
                        stderr: stderrData,
                    },
                });
                logger_1.logger.debug('[ProcessManager] SSH error detected from stderr', 'ProcessManager', {
                    sessionId,
                    errorType: agentError.type,
                    errorMessage: agentError.message,
                });
                this.emitter.emit('agent-error', sessionId, agentError);
            }
        }
        // Strip ANSI codes and only emit if there's actual content
        const cleanedStderr = (0, terminalFilter_1.stripAllAnsiCodes)(stderrData).trim();
        if (cleanedStderr) {
            // Filter out known SSH informational messages that aren't actual errors
            const sshInfoPatterns = [
                /^Pseudo-terminal will not be allocated/i,
                /^Warning: Permanently added .* to the list of known hosts/i,
            ];
            const isKnownSshInfo = sshInfoPatterns.some((pattern) => pattern.test(cleanedStderr));
            if (isKnownSshInfo) {
                logger_1.logger.debug('[ProcessManager] Suppressing known SSH info message', 'ProcessManager', {
                    sessionId,
                    dataLength: cleanedStderr.length,
                    lineCount: cleanedStderr.split(/\r?\n/).length,
                });
                return;
            }
            // For JSONL agents with output parsers (copilot-cli, codex, opencode,
            // factory-droid), suppress stderr display. These agents emit MCP server
            // startup messages, shell profile banners, and other initialization noise
            // to stderr that should not be shown to the user. Error detection has
            // already happened above, so real errors are already captured.
            if (outputParser && toolType !== 'codex') {
                // Codex is excluded because it has its own special stderr handling below
                // that re-emits actual response content from stderr as data.
                logger_1.logger.info('[ProcessManager] Suppressing stderr for JSONL agent', 'ProcessManager', {
                    sessionId,
                    toolType,
                    dataLength: cleanedStderr.length,
                    byteLength: Buffer.byteLength(cleanedStderr, 'utf8'),
                    lineCount: cleanedStderr.split(/\r?\n/).length,
                });
                return;
            }
            // Codex writes both Rust tracing diagnostics and actual responses to stderr.
            // Strip tracing lines (e.g. "2026-02-08T04:39:23Z ERROR codex_core::rollout::list: ...")
            // and the "Reading prompt from stdin..." prefix, then re-emit any remaining
            // content as regular data so it renders normally instead of as an error.
            if (toolType === 'codex') {
                const lines = cleanedStderr.split('\n');
                const tracingLines = [];
                const contentLines = [];
                for (const line of lines) {
                    if (CODEX_TRACING_LINE.test(line)) {
                        tracingLines.push(line);
                    }
                    else if (line.startsWith('Reading prompt from stdin...')) {
                        // Strip the prefix; keep any trailing content on the same line
                        const after = line.slice('Reading prompt from stdin...'.length);
                        if (after)
                            contentLines.push(after);
                    }
                    else {
                        contentLines.push(line);
                    }
                }
                // Log suppressed tracing lines for debugging
                if (tracingLines.length > 0) {
                    logger_1.logger.debug('[ProcessManager] Codex tracing lines filtered from stderr', 'ProcessManager', {
                        sessionId,
                        count: tracingLines.length,
                    });
                }
                const remainingContent = contentLines.join('\n').trim();
                if (remainingContent) {
                    if (managedProcess.isStreamJsonMode) {
                        // In JSON mode, structured data comes from stdout via CodexOutputParser.
                        // Suppress stderr echo to prevent raw human-readable text in the terminal.
                        logger_1.logger.debug('[ProcessManager] Suppressing Codex stderr in stream-json mode', 'ProcessManager', {
                            sessionId,
                            contentLength: remainingContent.length,
                            lineCount: remainingContent.split(/\r?\n/).length,
                        });
                    }
                    else {
                        // Non-JSON mode: stderr may contain the actual response
                        this.emitter.emit('data', sessionId, remainingContent);
                    }
                }
                return;
            }
            // Emit to separate 'stderr' event for AI processes
            this.emitter.emit('stderr', sessionId, cleanedStderr);
        }
    }
}
exports.StderrHandler = StderrHandler;
