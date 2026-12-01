"use strict";
/**
 * Auto Run CRUD Operations
 *
 * Handles insertion, updating, and retrieval of Auto Run sessions and tasks.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.insertAutoRunSession = insertAutoRunSession;
exports.updateAutoRunSession = updateAutoRunSession;
exports.finishAutoRunSession = finishAutoRunSession;
exports.getAutoRunSessions = getAutoRunSessions;
exports.insertAutoRunTask = insertAutoRunTask;
exports.getAutoRunTasks = getAutoRunTasks;
exports.getAutoRunTurnsByHour = getAutoRunTurnsByHour;
exports.clearAutoRunCache = clearAutoRunCache;
const utils_1 = require("./utils");
const row_mappers_1 = require("./row-mappers");
const utils_2 = require("./utils");
const logger_1 = require("../utils/logger");
const stmtCache = new utils_2.StatementCache();
// ============================================================================
// Auto Run Sessions
// ============================================================================
const INSERT_SESSION_SQL = `
  INSERT INTO auto_run_sessions (id, session_id, agent_type, document_path, start_time, duration, tasks_total, tasks_completed, project_path)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
/**
 * Insert a new Auto Run session
 */
function insertAutoRunSession(db, session) {
    const id = (0, utils_1.generateId)();
    const stmt = stmtCache.get(db, INSERT_SESSION_SQL);
    stmt.run(id, session.sessionId, session.agentType, (0, utils_1.normalizePath)(session.documentPath), session.startTime, session.duration, session.tasksTotal ?? null, session.tasksCompleted ?? null, (0, utils_1.normalizePath)(session.projectPath));
    logger_1.logger.debug(`Inserted Auto Run session ${id}`, utils_1.LOG_CONTEXT);
    return id;
}
/**
 * Update an existing Auto Run session (e.g., when it completes)
 */
function updateAutoRunSession(db, id, updates) {
    const setClauses = [];
    const params = [];
    if (updates.duration !== undefined) {
        setClauses.push('duration = ?');
        params.push(updates.duration);
    }
    if (updates.tasksTotal !== undefined) {
        setClauses.push('tasks_total = ?');
        params.push(updates.tasksTotal ?? null);
    }
    if (updates.tasksCompleted !== undefined) {
        setClauses.push('tasks_completed = ?');
        params.push(updates.tasksCompleted ?? null);
    }
    if (updates.documentPath !== undefined) {
        setClauses.push('document_path = ?');
        params.push((0, utils_1.normalizePath)(updates.documentPath));
    }
    if (setClauses.length === 0) {
        return false;
    }
    params.push(id);
    const sql = `UPDATE auto_run_sessions SET ${setClauses.join(', ')} WHERE id = ?`;
    const stmt = db.prepare(sql);
    const result = stmt.run(...params);
    logger_1.logger.debug(`Updated Auto Run session ${id}`, utils_1.LOG_CONTEXT);
    return result.changes > 0;
}
/**
 * Record how an Auto Run ended: its wall time and the checkboxes it ticked.
 *
 * `tasks_total` is the checkbox count when the run STARTED. A looping run
 * re-checks the same tasks every loop, so its completions can pass that count
 * and a raw ratio reads over 100%. The stored total is therefore raised to at
 * least the completed count (and to `tasksTotal` when the caller knows a
 * better figure), so "done of attempted" never exceeds 100%.
 */
function finishAutoRunSession(db, id, duration, tasksCompleted, tasksTotal) {
    const result = stmtCache
        .get(db, `
      UPDATE auto_run_sessions
      SET duration = ?,
          tasks_completed = ?,
          tasks_total = MAX(COALESCE(tasks_total, 0), ?, ?)
      WHERE id = ?
    `)
        .run(duration, tasksCompleted, tasksCompleted, tasksTotal ?? 0, id);
    logger_1.logger.debug(`Finished Auto Run session ${id}`, utils_1.LOG_CONTEXT);
    return result.changes > 0;
}
/**
 * Get Auto Run sessions within a time range
 */
function getAutoRunSessions(db, range) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const stmt = stmtCache.get(db, `
      SELECT * FROM auto_run_sessions
      WHERE start_time >= ?
      ORDER BY start_time DESC
    `);
    const rows = stmt.all(startTime);
    return rows.map(row_mappers_1.mapAutoRunSessionRow);
}
// ============================================================================
// Auto Run Tasks
// ============================================================================
const INSERT_TASK_SQL = `
  INSERT INTO auto_run_tasks (id, auto_run_session_id, session_id, agent_type, task_index, task_content, start_time, duration, success)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
/**
 * Insert a new Auto Run task
 */
function insertAutoRunTask(db, task) {
    const id = (0, utils_1.generateId)();
    const stmt = stmtCache.get(db, INSERT_TASK_SQL);
    stmt.run(id, task.autoRunSessionId, task.sessionId, task.agentType, task.taskIndex, task.taskContent ?? null, task.startTime, task.duration, task.success ? 1 : 0);
    logger_1.logger.debug(`Inserted Auto Run task ${id}`, utils_1.LOG_CONTEXT);
    return id;
}
/**
 * Get all tasks for a specific Auto Run session
 */
function getAutoRunTasks(db, autoRunSessionId) {
    const stmt = stmtCache.get(db, `
      SELECT * FROM auto_run_tasks
      WHERE auto_run_session_id = ?
      ORDER BY task_index ASC
    `);
    const rows = stmt.all(autoRunSessionId);
    return rows.map(row_mappers_1.mapAutoRunTaskRow);
}
/**
 * Agent turns per local hour of day for runs in a range, in one grouped query
 * (the dashboard used to fetch every run's task list separately). Always 24
 * entries, zero-filled.
 */
function getAutoRunTurnsByHour(db, range) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const rows = stmtCache
        .get(db, `
      SELECT CAST(strftime('%H', start_time / 1000, 'unixepoch', 'localtime') AS INTEGER) AS hour,
             COUNT(*) AS count,
             COALESCE(SUM(success), 0) AS success_count
      FROM auto_run_tasks
      WHERE start_time >= ?
      GROUP BY hour
    `)
        .all(startTime);
    const hours = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        count: 0,
        successCount: 0,
    }));
    for (const row of rows) {
        const slot = hours[row.hour];
        if (!slot)
            continue;
        slot.count = row.count;
        slot.successCount = row.success_count;
    }
    return hours;
}
/**
 * Clear the statement cache (call when database is closed)
 */
function clearAutoRunCache() {
    stmtCache.clear();
}
