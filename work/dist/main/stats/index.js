"use strict";
/**
 * Stats Module
 *
 * Consolidated module for all stats database functionality:
 * - SQLite database lifecycle and integrity management
 * - Migration system for schema evolution
 * - CRUD operations for query events, auto-run sessions/tasks, and session lifecycle
 * - Aggregated statistics for the Usage Dashboard
 * - The dashboard export lives in usage-export.ts (there is no automatic retention)
 * - Singleton instance management
 * - Performance metrics API
 *
 * Usage:
 * ```typescript
 * import { getStatsDB, initializeStatsDB, closeStatsDB } from './stats';
 * import type { StatsDB } from './stats';
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearPerformanceMetrics = exports.getPerformanceMetrics = exports.isPerformanceLoggingEnabled = exports.setPerformanceLoggingEnabled = exports.wireMultiWindowTelemetry = exports.closeStatsDB = exports.initializeStatsDB = exports.getStatsDB = exports.StatsDB = exports.normalizePath = void 0;
// ============ Utilities ============
var utils_1 = require("./utils");
Object.defineProperty(exports, "normalizePath", { enumerable: true, get: function () { return utils_1.normalizePath; } });
// ============ Core Database ============
var stats_db_1 = require("./stats-db");
Object.defineProperty(exports, "StatsDB", { enumerable: true, get: function () { return stats_db_1.StatsDB; } });
// ============ Singleton & Lifecycle ============
var singleton_1 = require("./singleton");
Object.defineProperty(exports, "getStatsDB", { enumerable: true, get: function () { return singleton_1.getStatsDB; } });
Object.defineProperty(exports, "initializeStatsDB", { enumerable: true, get: function () { return singleton_1.initializeStatsDB; } });
Object.defineProperty(exports, "closeStatsDB", { enumerable: true, get: function () { return singleton_1.closeStatsDB; } });
// ============ Multi-Window Telemetry ============
var multi_window_telemetry_1 = require("./multi-window-telemetry");
Object.defineProperty(exports, "wireMultiWindowTelemetry", { enumerable: true, get: function () { return multi_window_telemetry_1.wireMultiWindowTelemetry; } });
// ============ Performance Metrics API ============
var singleton_2 = require("./singleton");
Object.defineProperty(exports, "setPerformanceLoggingEnabled", { enumerable: true, get: function () { return singleton_2.setPerformanceLoggingEnabled; } });
Object.defineProperty(exports, "isPerformanceLoggingEnabled", { enumerable: true, get: function () { return singleton_2.isPerformanceLoggingEnabled; } });
Object.defineProperty(exports, "getPerformanceMetrics", { enumerable: true, get: function () { return singleton_2.getPerformanceMetrics; } });
Object.defineProperty(exports, "clearPerformanceMetrics", { enumerable: true, get: function () { return singleton_2.clearPerformanceMetrics; } });
