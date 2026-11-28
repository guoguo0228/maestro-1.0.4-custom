"use strict";
/**
 * Query event write buffer.
 *
 * Replaces the previous one-write-per-event path on the `stats:record-query`
 * IPC channel. The renderer fires a recordQuery on every interactive turn
 * (and the auto-run path adds more on top); each fire used to do a single
 * `stmt.run()` against the stats SQLite DB. Under normal load that's many
 * synchronous writes per second on the main process's hot path.
 *
 * Mirrors the batching cadence already used elsewhere in the codebase
 * (logger 50ms, thinking-chunk 50ms - see commit `e475c0bad`):
 *
 *  - Auto-flush after FLUSH_INTERVAL_MS or when the buffer reaches BATCH_SIZE
 *  - Synchronous flush hook for app-quit so we don't lose buffered events
 *  - Single transaction per flush - better-sqlite3 wraps an arbitrary number
 *    of inserts atomically, so the per-event WAL + fsync overhead collapses
 *    into one
 *
 * The buffer is intentionally module-level (not a class). The IPC handler
 * calls `enqueueQueryEvent(db, event)`; main process registers
 * `flushQueryEventsSync()` on `app:before-quit`.
 *
 * See PR-B 1.5 and CLAUDE-PERFORMANCE.md §"Update Batching".
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.QUERY_EVENT_FLUSH_INTERVAL_MS = exports.QUERY_EVENT_BATCH_SIZE = void 0;
exports.setQueryEventsFlushListener = setQueryEventsFlushListener;
exports.enqueueQueryEvent = enqueueQueryEvent;
exports.flushQueryEventsSync = flushQueryEventsSync;
exports.getQueryEventBufferSize = getQueryEventBufferSize;
exports.resetQueryEventBufferForTests = resetQueryEventBufferForTests;
const utils_1 = require("./utils");
const query_event_insert_1 = require("./query-event-insert");
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
/** Flush when this many events accumulate. */
exports.QUERY_EVENT_BATCH_SIZE = 50;
/** Auto-flush after this many ms since the first event in the current batch. */
exports.QUERY_EVENT_FLUSH_INTERVAL_MS = 500;
const stmtCache = new utils_1.StatementCache();
let buffer = [];
let flushTimer = null;
let lastDb = null;
let flushListener = null;
/**
 * Register the one callback told when a batch is committed (the stats IPC
 * module broadcasts `stats:updated` from it). Announcing the write here rather
 * than at enqueue time means a dashboard that refetches on the event reads the
 * new rows instead of racing the flush timer. Pass null to unregister.
 */
function setQueryEventsFlushListener(listener) {
    flushListener = listener;
}
/**
 * Enqueue a query event for batched persistence.
 *
 * Returns the generated id immediately (synchronously). The actual SQL
 * INSERT happens later - when the batch fills up, the flush timer fires,
 * or `flushQueryEventsSync` is called explicitly. Callers that don't need
 * the id can ignore it.
 */
function enqueueQueryEvent(db, event) {
    if (lastDb !== db) {
        // DB instance changed (rare - only at startup or in tests). Drop the
        // statement cache because prepared statements are bound to a DB.
        stmtCache.clear();
        lastDb = db;
    }
    const id = (0, utils_1.generateId)();
    buffer.push({ id, event });
    if (buffer.length >= exports.QUERY_EVENT_BATCH_SIZE) {
        flushQueryEventsSync();
    }
    else if (!flushTimer) {
        flushTimer = setTimeout(() => {
            flushTimer = null;
            flushQueryEventsSync();
        }, exports.QUERY_EVENT_FLUSH_INTERVAL_MS);
    }
    return id;
}
/**
 * Synchronously flush any buffered events to disk.
 *
 * Called automatically by the timer / batch threshold. Also called
 * explicitly on app-quit and when the test harness needs deterministic
 * write ordering.
 *
 * On flush failure, the buffered events are dropped (not retried). The
 * stats DB is best-effort telemetry - losing a handful of events on the
 * rare occasion the DB is unavailable is preferred to a retry loop that
 * could spin during a real DB-corruption incident.
 */
function flushQueryEventsSync() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    if (!lastDb || buffer.length === 0) {
        return;
    }
    // The stats DB can already be closed by the time we get here. `closeStatsDB()`
    // runs from the quit handler's cleanup, which itself executes inside a
    // `before-quit` listener that re-enters `app.quit()`; the re-emitted
    // `before-quit` then runs the stats module's flush listener *after* the close.
    // better-sqlite3 answers that with `TypeError: The database connection is not
    // open`, thrown from inside the transaction, which the catch below used to
    // report to Sentry as a crash (MAESTRO-ZC).
    //
    // A closed handle during shutdown is an expected boundary, not a bug: drop the
    // batch with a warning and let go of the dead handle so a late `enqueueQueryEvent`
    // can't keep feeding it. `StatsDB.close()` now flushes while the connection is
    // still open, so in practice there is nothing left to drop here.
    if (!lastDb.open) {
        logger_1.logger.warn('Stats DB already closed - dropping buffered query events', utils_1.LOG_CONTEXT, {
            count: buffer.length,
        });
        buffer = [];
        stmtCache.clear();
        lastDb = null;
        return;
    }
    const events = buffer;
    buffer = [];
    const db = lastDb;
    try {
        // Statement preparation is inside the try on purpose. This runs from
        // `StatsDB.close()` during quit cleanup, and a prepare can still fail on a
        // handle that reports `open` (a damaged schema, a disk fault). Outside the
        // try that exception escapes the flush, aborts the close, and leaves the
        // connection and the singleton's `initialized` flag alive for the rest of
        // shutdown.
        const stmt = stmtCache.get(db, query_event_insert_1.INSERT_QUERY_EVENT_SQL);
        const tx = db.transaction(() => {
            for (const { id, event } of events) {
                stmt.run(...(0, query_event_insert_1.bindQueryEvent)(id, event));
            }
        });
        tx();
        logger_1.logger.debug(`Flushed ${events.length} query event(s)`, utils_1.LOG_CONTEXT);
    }
    catch (err) {
        logger_1.logger.error('Failed to flush query event buffer', utils_1.LOG_CONTEXT, {
            count: events.length,
            error: err instanceof Error ? err.message : String(err),
        });
        // Surface to Sentry with the full Error object (not just .message) so
        // the stack trace makes it across the wire - matters for diagnosing
        // rare DB corruption / lock contention. Per CLAUDE.md §"Error
        // Handling & Sentry".
        void (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
            operation: 'stats:flushQueryEventBuffer',
            count: events.length,
        });
        // Don't re-buffer - events are lost rather than risk an infinite
        // retry loop if the DB is in a permanently bad state.
        return;
    }
    // Outside the try: a throwing listener is a bug in the listener, not a
    // failed flush, and must not be reported as one.
    flushListener?.(events.length);
}
/** Number of events currently waiting to flush. Test/diagnostic helper. */
function getQueryEventBufferSize() {
    return buffer.length;
}
/**
 * Reset internal state - tests only. Production has a single global buffer
 * for the lifetime of the process; tests need to reset between cases.
 */
function resetQueryEventBufferForTests() {
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
    }
    buffer = [];
    stmtCache.clear();
    lastDb = null;
    flushListener = null;
}
