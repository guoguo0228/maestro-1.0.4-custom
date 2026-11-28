"use strict";
/**
 * Sentry utilities for error reporting in the main process.
 *
 * These utilities lazily load Sentry to avoid module initialization issues
 * that can occur when importing @sentry/electron/main before app.whenReady().
 */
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
exports.captureException = captureException;
exports.captureMessage = captureMessage;
exports.addBreadcrumb = addBreadcrumb;
exports.setSentryScopeTags = setSentryScopeTags;
exports.attachSentryScopeTags = attachSentryScopeTags;
exports.noteSentryAgentInventory = noteSentryAgentInventory;
exports.noteSentryWorkReasons = noteSentryWorkReasons;
exports.resetSentryScopeTagsForTests = resetSentryScopeTagsForTests;
exports.setScopeContext = setScopeContext;
exports.startMemoryMonitoring = startMemoryMonitoring;
const logger_1 = require("./logger");
const sentryContext_1 = require("../../shared/sentryContext");
/** Cached Sentry module reference */
let sentryModule = null;
/**
 * Reports an exception to Sentry from the main process.
 * Lazily loads Sentry to avoid module initialization issues.
 *
 * @param error - The error to report
 * @param extra - Additional context data
 */
async function captureException(error, extra) {
    try {
        if (!sentryModule) {
            const sentry = await Promise.resolve().then(() => __importStar(require('@sentry/electron/main')));
            sentryModule = sentry;
        }
        sentryModule.captureException(error, { extra });
    }
    catch {
        // Sentry not available (development mode or initialization failed)
        logger_1.logger.debug('Sentry not available for exception reporting', '[Sentry]');
    }
}
/**
 * Reports a message to Sentry from the main process.
 * Lazily loads Sentry to avoid module initialization issues.
 *
 * @param message - The message to report
 * @param level - Severity level
 * @param extra - Additional context data
 */
async function captureMessage(message, level = 'error', extra) {
    try {
        if (!sentryModule) {
            const sentry = await Promise.resolve().then(() => __importStar(require('@sentry/electron/main')));
            sentryModule = sentry;
        }
        sentryModule.captureMessage(message, { level, extra });
    }
    catch {
        // Sentry not available (development mode or initialization failed)
        logger_1.logger.debug('Sentry not available for message reporting', '[Sentry]');
    }
}
/**
 * Adds a breadcrumb to track user actions for crash diagnostics.
 * Breadcrumbs are recorded and sent with crash reports to help identify
 * what the user was doing before a crash occurred.
 *
 * Use this at key interaction points:
 * - Session switches, creates, deletes
 * - Agent spawns/kills
 * - Heavy UI operations (document graph, large history loads)
 * - File operations
 *
 * @param category - Category of the action (session, agent, navigation, ui, ipc, memory, file)
 * @param message - Brief description of the action
 * @param data - Optional additional context data
 * @param level - Severity level (default: 'info')
 */
async function addBreadcrumb(category, message, data, level = 'info') {
    try {
        if (!sentryModule) {
            const sentry = await Promise.resolve().then(() => __importStar(require('@sentry/electron/main')));
            sentryModule = sentry;
        }
        sentryModule.addBreadcrumb({
            category,
            message,
            level,
            data,
        });
    }
    catch {
        // Sentry not available - silently ignore
    }
}
/** The last value of every scope tag, whether or not it has been delivered yet. */
const scopeTags = {};
let scopeTagSink = null;
/**
 * Record context tags (Auto Run active, agent counts, ...) on the Sentry scope.
 *
 * Only tags whose value changed reach Sentry, so callers can report on every
 * state transition without per-event work. Values set before Sentry has been
 * initialized (it loads asynchronously, and not at all when crash reporting is
 * off or the build carries no DSN) are held and delivered by
 * `attachSentryScopeTags`. Nothing here imports Sentry, so a build that never
 * initializes it never loads it on this path either.
 *
 * The scope is also what `@sentry/electron` persists for native crashes, so a
 * minidump found on the next launch carries the values from the moment of the
 * crash.
 */
function setSentryScopeTags(tags) {
    const changed = {};
    let hasChange = false;
    for (const [key, value] of Object.entries(tags)) {
        if (scopeTags[key] === value)
            continue;
        scopeTags[key] = value;
        changed[key] = value;
        hasChange = true;
    }
    if (!hasChange || !scopeTagSink)
        return;
    try {
        scopeTagSink.setTags(changed);
    }
    catch {
        // Context is best-effort: a failing scope write must never break the
        // state transition that reported it.
    }
}
/**
 * Connect the initialized Sentry scope and deliver every tag recorded so far.
 * Called once from the Sentry init block in `src/main/index.ts`.
 */
function attachSentryScopeTags(sink) {
    scopeTagSink = sink;
    if (Object.keys(scopeTags).length > 0) {
        sink.setTags({ ...scopeTags });
    }
}
/**
 * Report the configured agents (count + agent type ids) to the Sentry scope.
 * Called at startup and after every sessions write; a no-op unless the count
 * or the set of provider types changed.
 */
function noteSentryAgentInventory(sessions) {
    setSentryScopeTags((0, sentryContext_1.agentInventoryTags)((0, sentryContext_1.summarizeAgentInventory)(sessions)));
}
/**
 * Report background work in flight (Auto Run, busy agents, Cue, group chat),
 * derived from the power manager's block reasons.
 */
function noteSentryWorkReasons(reasons) {
    setSentryScopeTags((0, sentryContext_1.workContextTags)((0, sentryContext_1.summarizeWorkReasons)(reasons)));
}
/** Test-only: forget recorded tags and detach the sink. */
function resetSentryScopeTagsForTests() {
    for (const key of Object.keys(scopeTags))
        delete scopeTags[key];
    scopeTagSink = null;
}
/**
 * Set tags and a named context on the main-process scope.
 *
 * Unlike a breadcrumb or a captured event, this outlives a native crash:
 * @sentry/electron persists the main scope to disk as it changes and applies
 * the last persisted scope to the minidump it uploads on the next launch. So
 * whatever is set here describes the process at the moment it died.
 */
async function setScopeContext(tags, contextName, context) {
    try {
        if (!sentryModule) {
            const sentry = await Promise.resolve().then(() => __importStar(require('@sentry/electron/main')));
            sentryModule = sentry;
        }
        sentryModule.setTags(tags);
        sentryModule.setContext(contextName, context);
    }
    catch {
        // Sentry not available - silently ignore
    }
}
/**
 * Memory monitoring interval ID for cleanup
 */
let memoryMonitorInterval = null;
/**
 * Starts periodic memory monitoring that adds breadcrumbs when memory usage is high.
 * This helps diagnose crashes that may be related to memory pressure.
 *
 * @param thresholdMB - Memory threshold in MB above which to log warnings (default: 500MB)
 * @param intervalMs - Check interval in milliseconds (default: 60000 = 1 minute)
 */
function startMemoryMonitoring(thresholdMB = 500, intervalMs = 60000) {
    // Don't start if already running
    if (memoryMonitorInterval) {
        return;
    }
    memoryMonitorInterval = setInterval(async () => {
        const memUsage = process.memoryUsage();
        const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
        const heapTotalMB = Math.round(memUsage.heapTotal / 1024 / 1024);
        const rssMB = Math.round(memUsage.rss / 1024 / 1024);
        // Always add a breadcrumb with current memory state
        await addBreadcrumb('memory', `Memory: ${heapUsedMB}MB heap, ${rssMB}MB RSS`, {
            heapUsedMB,
            heapTotalMB,
            rssMB,
            externalMB: Math.round(memUsage.external / 1024 / 1024),
        });
        // Log warning if heap usage exceeds threshold
        if (heapUsedMB > thresholdMB) {
            logger_1.logger.warn(`High memory usage: ${heapUsedMB}MB heap (threshold: ${thresholdMB}MB)`, 'Memory', {
                heapUsedMB,
                heapTotalMB,
                rssMB,
            });
            await addBreadcrumb('memory', `HIGH MEMORY: ${heapUsedMB}MB exceeds ${thresholdMB}MB threshold`, { heapUsedMB, heapTotalMB, rssMB }, 'warning');
        }
    }, intervalMs);
    logger_1.logger.info(`Memory monitoring started (threshold: ${thresholdMB}MB, interval: ${intervalMs}ms)`, 'Memory');
}
