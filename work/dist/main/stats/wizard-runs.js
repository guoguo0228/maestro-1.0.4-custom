"use strict";
/**
 * Wizard Run CRUD Operations
 *
 * One row per Auto Run wizard conversation (see `wizard_runs` in schema.ts).
 * The renderer UPSERTS the same row at every milestone - opened, each exchange,
 * documents written, closed - so a run that is never closed (app quit, tab
 * closed mid-wizard) still leaves accurate counts behind instead of vanishing.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordWizardRun = recordWizardRun;
exports.getWizardRuns = getWizardRuns;
exports.clearWizardRunsCache = clearWizardRunsCache;
const utils_1 = require("./utils");
const logger_1 = require("../utils/logger");
const stmtCache = new utils_1.StatementCache();
const UPSERT_SQL = `
  INSERT OR REPLACE INTO wizard_runs
    (id, session_id, agent_type, surface, mode, outcome, started_at, ended_at, exchanges, documents, tasks, project_path, active_ms)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
/**
 * Record (or re-record) a wizard run. OR REPLACE keyed on the caller's stable
 * run id makes every milestone flush idempotent: the row always holds the
 * latest known state of that run, and a repeated flush never double-counts.
 */
function recordWizardRun(db, run) {
    const stmt = stmtCache.get(db, UPSERT_SQL);
    stmt.run(run.id, run.sessionId, run.agentType, run.surface, run.mode, run.outcome, run.startedAt, run.endedAt, run.exchanges, run.documents, run.tasks, (0, utils_1.normalizePath)(run.projectPath), run.activeMs ?? null);
    logger_1.logger.debug(`Recorded wizard run ${run.id} (${run.outcome})`, utils_1.LOG_CONTEXT);
    return run.id;
}
/** Get wizard runs that STARTED within the time range, newest first. */
function getWizardRuns(db, range) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const stmt = stmtCache.get(db, `
      SELECT * FROM wizard_runs
      WHERE started_at >= ?
      ORDER BY started_at DESC
    `);
    const rows = stmt.all(startTime);
    return rows.map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        agentType: row.agent_type,
        surface: row.surface,
        mode: row.mode,
        outcome: row.outcome,
        startedAt: row.started_at,
        endedAt: row.ended_at,
        exchanges: row.exchanges,
        documents: row.documents,
        tasks: row.tasks,
        projectPath: row.project_path ?? undefined,
        activeMs: row.active_ms ?? undefined,
    }));
}
/** Clear the statement cache (call when database is closed). */
function clearWizardRunsCache() {
    stmtCache.clear();
}
