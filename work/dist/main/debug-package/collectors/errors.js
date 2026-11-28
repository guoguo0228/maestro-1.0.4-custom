"use strict";
/**
 * Errors Collector
 *
 * Collects error states from sessions and recent error logs.
 * - Only error type and metadata, no full error messages that might contain sensitive data
 * - Error log messages are sanitized and data fields are dropped
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectErrors = collectErrors;
const logger_1 = require("../../utils/logger");
const sanitize_1 = require("./sanitize");
/**
 * Sanitize an error log entry - same approach as the logs collector.
 */
function sanitizeErrorEntry(entry) {
    return {
        timestamp: entry.timestamp,
        level: entry.level,
        message: (0, sanitize_1.sanitizeLogMessage)(entry.message),
        context: entry.context,
    };
}
/**
 * Collect error information from sessions and logs.
 */
function collectErrors(sessionsStore) {
    const result = {
        currentSessionErrors: [],
        recentErrorLogs: [],
        errorCount24h: 0,
    };
    // Get current session errors
    const sessions = sessionsStore.get('sessions', []);
    for (const session of sessions) {
        if (session.agentError) {
            result.currentSessionErrors.push({
                sessionId: session.id || 'unknown',
                errorType: session.agentError.type || 'unknown',
                recoverable: !!session.agentError.recoverable,
                timestamp: session.agentError.timestamp || Date.now(),
                agentId: session.toolType || 'unknown',
            });
        }
    }
    // Get recent error logs (sanitized)
    const allLogs = logger_1.logger.getLogs();
    const errorLogs = allLogs.filter((log) => log.level === 'error');
    // Get last 100 error logs, sanitized
    result.recentErrorLogs = errorLogs.slice(-100).map(sanitizeErrorEntry);
    // Count errors in last 24 hours
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    result.errorCount24h = errorLogs.filter((log) => log.timestamp > oneDayAgo).length;
    return result;
}
