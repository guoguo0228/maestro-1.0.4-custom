"use strict";
/**
 * Stats Database Singleton Management & Performance Metrics API
 *
 * Provides the global StatsDB instance and performance monitoring utilities.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getStatsDB = getStatsDB;
exports.initializeStatsDB = initializeStatsDB;
exports.closeStatsDB = closeStatsDB;
exports.setPerformanceLoggingEnabled = setPerformanceLoggingEnabled;
exports.isPerformanceLoggingEnabled = isPerformanceLoggingEnabled;
exports.getPerformanceMetrics = getPerformanceMetrics;
exports.clearPerformanceMetrics = clearPerformanceMetrics;
const stats_db_1 = require("./stats-db");
const utils_1 = require("./utils");
const logger_1 = require("../utils/logger");
// ============================================================================
// Singleton Instance
// ============================================================================
let statsDbInstance = null;
/**
 * Get the singleton StatsDB instance
 */
function getStatsDB() {
    if (!statsDbInstance) {
        statsDbInstance = new stats_db_1.StatsDB();
    }
    return statsDbInstance;
}
/**
 * Initialize the stats database (call on app ready)
 */
function initializeStatsDB() {
    const db = getStatsDB();
    db.initialize();
}
/**
 * Close the stats database (call on app quit)
 */
function closeStatsDB() {
    if (statsDbInstance) {
        statsDbInstance.close();
        statsDbInstance = null;
    }
}
// ============================================================================
// Performance Metrics API
// ============================================================================
/**
 * Enable or disable performance metrics logging for StatsDB operations.
 *
 * When enabled, detailed timing information is logged at debug level for:
 * - Database queries (getAggregatedStats, getQueryEvents, etc.)
 * - Individual SQL operations (totals, byAgent, bySource, byDay queries)
 *
 * Performance warnings are always logged (even when metrics are disabled)
 * when operations exceed defined thresholds.
 *
 * @param enabled - Whether to enable performance metrics logging
 */
function setPerformanceLoggingEnabled(enabled) {
    utils_1.perfMetrics.setEnabled(enabled);
    logger_1.logger.info(`Performance metrics logging ${enabled ? 'enabled' : 'disabled'}`, utils_1.LOG_CONTEXT);
}
/**
 * Check if performance metrics logging is currently enabled.
 */
function isPerformanceLoggingEnabled() {
    return utils_1.perfMetrics.isEnabled();
}
/**
 * Get collected performance metrics for analysis.
 *
 * Returns the last 100 recorded metrics (when enabled).
 */
function getPerformanceMetrics() {
    return utils_1.perfMetrics.getMetrics();
}
/**
 * Clear collected performance metrics.
 */
function clearPerformanceMetrics() {
    utils_1.perfMetrics.clearMetrics();
}
