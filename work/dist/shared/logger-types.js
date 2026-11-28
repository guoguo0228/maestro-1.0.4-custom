"use strict";
/**
 * Shared logger types used across main, renderer, and web processes
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MAX_LOGS = exports.LOG_LEVEL_PRIORITY = void 0;
/**
 * Priority mapping for log levels used in filtering.
 * Lower numbers = more verbose, higher numbers = more severe.
 */
exports.LOG_LEVEL_PRIORITY = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
    toast: 1, // Toast notifications always logged at info priority (always visible)
    autorun: 1, // Auto Run logs always logged at info priority (always visible)
    cue: 1, // Cue event-driven automation logs (always visible)
};
/**
 * Default maximum log buffer size (number of entries to keep)
 */
exports.DEFAULT_MAX_LOGS = 1000;
