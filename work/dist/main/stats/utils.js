"use strict";
/**
 * Stats Database Utilities
 *
 * Shared helper functions and constants used across the stats module.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.StatementCache = exports.getTimeRangeStart = exports.toLocalYmd = exports.perfMetrics = exports.LOG_CONTEXT = void 0;
exports.generateId = generateId;
exports.rangeStartYmd = rangeStartYmd;
exports.isStatsCollectionEnabled = isStatsCollectionEnabled;
exports.normalizePath = normalizePath;
const logger_1 = require("../utils/logger");
const performance_metrics_1 = require("../../shared/performance-metrics");
const localDay_1 = require("../../shared/localDay");
const statsTimeRange_1 = require("../../shared/statsTimeRange");
exports.LOG_CONTEXT = '[StatsDB]';
/**
 * Performance metrics logger for StatsDB operations.
 *
 * Disabled by default - enable via setPerformanceLoggingEnabled(true).
 * Logs at debug level through the main process logger.
 */
exports.perfMetrics = new performance_metrics_1.PerformanceMetrics('StatsDB', (message, context) => logger_1.logger.debug(message, context ?? exports.LOG_CONTEXT), false // Disabled by default - enable for debugging
);
/**
 * Generate a unique ID for database entries.
 *
 * Uses timestamp-random format (e.g., `1712345-abc123`) rather than UUID
 * because the stats DB treats this format as a load-bearing invariant
 * (primary keys, foreign keys, and backward compatibility with existing
 * data rely on it). Do not replace with generateUUID().
 */
function generateId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
/**
 * Convert a Unix timestamp (ms) to a YYYY-MM-DD bucket using the local
 * timezone. Shared by every per-day rolled-up counter (shortcut usage,
 * multi-window usage) so the bucket boundary is identical across them.
 * Re-exported from `src/shared/localDay.ts`, its canonical home.
 */
var localDay_2 = require("../../shared/localDay");
Object.defineProperty(exports, "toLocalYmd", { enumerable: true, get: function () { return localDay_2.toLocalYmd; } });
/**
 * Convert a StatsTimeRange to its YYYY-MM-DD lower bound for the daily-bucket
 * tables. The all-time range resolves to '0000-01-01' so the SELECT picks up
 * every row.
 */
function rangeStartYmd(range) {
    if (range === 'all') {
        return '0000-01-01';
    }
    return (0, localDay_1.toLocalYmd)((0, statsTimeRange_1.getTimeRangeStart)(range));
}
/**
 * Whether usage-statistics collection is enabled. This is the single
 * telemetry/analytics gate for every stats writer (IPC handlers and the
 * main-process multi-window telemetry): nothing is recorded when the user has
 * turned `statsCollectionEnabled` off. Defaults to enabled when the setting is
 * unset or no store is provided.
 */
function isStatsCollectionEnabled(settingsStore) {
    if (!settingsStore)
        return true; // Default to enabled if no settings store
    // Default to true if not explicitly set to false
    return settingsStore.get('statsCollectionEnabled') !== false;
}
/**
 * Get timestamp for start of time range.
 * Re-exported from `src/shared/statsTimeRange.ts`, its canonical home.
 */
var statsTimeRange_2 = require("../../shared/statsTimeRange");
Object.defineProperty(exports, "getTimeRangeStart", { enumerable: true, get: function () { return statsTimeRange_2.getTimeRangeStart; } });
/**
 * Normalize file paths to use forward slashes consistently across platforms.
 *
 * This ensures that paths stored in the database use a consistent format
 * regardless of the operating system, enabling cross-platform data portability
 * and consistent filtering by project path.
 *
 * - Converts Windows-style backslashes to forward slashes
 * - Preserves UNC paths (\\server\share -> //server/share)
 * - Handles null/undefined by returning null
 *
 * @param filePath - The file path to normalize (may be Windows or Unix style)
 * @returns The normalized path with forward slashes, or null if input is null/undefined
 */
function normalizePath(filePath) {
    if (filePath == null) {
        return null;
    }
    // Replace all backslashes with forward slashes
    return filePath.replace(/\\/g, '/');
}
/**
 * Cache for prepared SQL statements.
 *
 * Eliminates repeated `db.prepare()` overhead for frequently executed queries.
 * Each cache instance should be cleared when the database connection is closed.
 */
class StatementCache {
    constructor() {
        this.cache = new Map();
    }
    get(db, sql) {
        let stmt = this.cache.get(sql);
        if (!stmt) {
            stmt = db.prepare(sql);
            this.cache.set(sql, stmt);
        }
        return stmt;
    }
    clear() {
        this.cache.clear();
    }
}
exports.StatementCache = StatementCache;
