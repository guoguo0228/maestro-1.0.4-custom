"use strict";
/**
 * Session Lifecycle CRUD Operations
 *
 * Tracks when sessions are created (launched) and closed,
 * enabling session duration and lifecycle analytics.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordSessionCreated = recordSessionCreated;
exports.recordSessionClosed = recordSessionClosed;
exports.getSessionLifecycleEvents = getSessionLifecycleEvents;
exports.clearSessionLifecycleCache = clearSessionLifecycleCache;
const utils_1 = require("./utils");
const row_mappers_1 = require("./row-mappers");
const utils_2 = require("./utils");
const logger_1 = require("../utils/logger");
const stmtCache = new utils_2.StatementCache();
const INSERT_SQL = `
  INSERT INTO session_lifecycle (id, session_id, agent_type, project_path, created_at, is_remote, is_worktree)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`;
/**
 * Record a session being created (launched)
 */
function recordSessionCreated(db, event) {
    const id = (0, utils_1.generateId)();
    const stmt = stmtCache.get(db, INSERT_SQL);
    stmt.run(id, event.sessionId, event.agentType, (0, utils_1.normalizePath)(event.projectPath), event.createdAt, event.isRemote !== undefined ? (event.isRemote ? 1 : 0) : null, event.isWorktree !== undefined ? (event.isWorktree ? 1 : 0) : null);
    logger_1.logger.debug(`Recorded session created: ${event.sessionId}`, utils_1.LOG_CONTEXT);
    return id;
}
/**
 * Record a session being closed
 */
function recordSessionClosed(db, sessionId, closedAt) {
    // Get the session's created_at time to calculate duration
    const session = db
        .prepare('SELECT created_at FROM session_lifecycle WHERE session_id = ?')
        .get(sessionId);
    if (!session) {
        logger_1.logger.debug(`Session not found for closure: ${sessionId}`, utils_1.LOG_CONTEXT);
        return false;
    }
    const duration = closedAt - session.created_at;
    const stmt = stmtCache.get(db, `
      UPDATE session_lifecycle
      SET closed_at = ?, duration = ?
      WHERE session_id = ?
    `);
    const result = stmt.run(closedAt, duration, sessionId);
    logger_1.logger.debug(`Recorded session closed: ${sessionId}, duration: ${duration}ms`, utils_1.LOG_CONTEXT);
    return result.changes > 0;
}
/**
 * Get session lifecycle events within a time range
 */
function getSessionLifecycleEvents(db, range) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const stmt = stmtCache.get(db, `
      SELECT * FROM session_lifecycle
      WHERE created_at >= ?
      ORDER BY created_at DESC
    `);
    const rows = stmt.all(startTime);
    return rows.map(row_mappers_1.mapSessionLifecycleRow);
}
/**
 * Clear the statement cache (call when database is closed)
 */
function clearSessionLifecycleCache() {
    stmtCache.clear();
}
