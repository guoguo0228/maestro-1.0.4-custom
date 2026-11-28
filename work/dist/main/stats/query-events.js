"use strict";
/**
 * Query Event CRUD Operations
 *
 * Handles insertion and retrieval of individual AI query/response cycle records.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.insertQueryEvent = insertQueryEvent;
exports.getQueryEvents = getQueryEvents;
exports.clearQueryEventCache = clearQueryEventCache;
const utils_1 = require("./utils");
const query_event_insert_1 = require("./query-event-insert");
const row_mappers_1 = require("./row-mappers");
const utils_2 = require("./utils");
const logger_1 = require("../utils/logger");
const stmtCache = new utils_2.StatementCache();
/**
 * Insert a new query event
 */
function insertQueryEvent(db, event) {
    const id = (0, utils_1.generateId)();
    const stmt = stmtCache.get(db, query_event_insert_1.INSERT_QUERY_EVENT_SQL);
    stmt.run(...(0, query_event_insert_1.bindQueryEvent)(id, event));
    logger_1.logger.debug(`Inserted query event ${id}`, utils_1.LOG_CONTEXT);
    return id;
}
/**
 * Get query events within a time range with optional filters
 */
function getQueryEvents(db, range, filters) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    let sql = 'SELECT * FROM query_events WHERE start_time >= ?';
    const params = [startTime];
    if (filters?.agentType) {
        sql += ' AND agent_type = ?';
        params.push(filters.agentType);
    }
    if (filters?.source) {
        sql += ' AND source = ?';
        params.push(filters.source);
    }
    if (filters?.projectPath) {
        sql += ' AND project_path = ?';
        // Normalize filter path to match stored format
        params.push((0, utils_1.normalizePath)(filters.projectPath) ?? '');
    }
    if (filters?.sessionId) {
        sql += ' AND session_id = ?';
        params.push(filters.sessionId);
    }
    sql += ' ORDER BY start_time DESC';
    const stmt = db.prepare(sql);
    const rows = stmt.all(...params);
    return rows.map(row_mappers_1.mapQueryEventRow);
}
/**
 * Clear the statement cache (call when database is closed)
 */
function clearQueryEventCache() {
    stmtCache.clear();
}
