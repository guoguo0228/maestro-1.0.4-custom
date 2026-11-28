"use strict";
/**
 * Logs Collector
 *
 * Collects recent system logs from the logger.
 * These are system/application logs, not conversation logs.
 * Log messages are sanitized to remove embedded paths and truncate
 * long messages that may contain prompts or conversation content.
 * The raw `data` field is dropped entirely to prevent leaking sensitive objects.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectLogs = collectLogs;
const logger_1 = require("../../utils/logger");
const sanitize_1 = require("./sanitize");
/**
 * Sanitize a log entry for inclusion in the debug package.
 * Strips embedded paths, truncates long messages, and drops raw data.
 */
function sanitizeEntry(entry) {
    return {
        timestamp: entry.timestamp,
        level: entry.level,
        message: (0, sanitize_1.sanitizeLogMessage)(entry.message),
        context: entry.context,
    };
}
/**
 * Collect recent system logs.
 * @param limit Maximum number of log entries to include (default: 500)
 */
function collectLogs(limit = 500) {
    const allLogs = logger_1.logger.getLogs();
    const entries = allLogs.slice(-limit).map(sanitizeEntry);
    // Count by level
    const byLevel = {};
    for (const entry of allLogs) {
        byLevel[entry.level] = (byLevel[entry.level] || 0) + 1;
    }
    return {
        totalEntries: allLogs.length,
        includedEntries: entries.length,
        byLevel,
        entries,
    };
}
