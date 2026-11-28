"use strict";
/**
 * Type definitions for the Cue stats aggregation system.
 *
 * Shared between the main process aggregation query (src/main/cue/stats/)
 * and the renderer dashboard component that consumes the IPC payload.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUE_SLOWEST_RUNS_LIMIT = void 0;
/** How many runs `CueStatsAggregation.slowestRuns` carries at most. */
exports.CUE_SLOWEST_RUNS_LIMIT = 50;
