"use strict";
/**
 * Row Mapper Functions
 *
 * Converts snake_case SQLite row objects to camelCase TypeScript interfaces.
 * Centralizes the mapping logic that was previously duplicated across CRUD methods.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.mapQueryEventRow = mapQueryEventRow;
exports.mapAutoRunSessionRow = mapAutoRunSessionRow;
exports.mapAutoRunTaskRow = mapAutoRunTaskRow;
exports.mapSessionLifecycleRow = mapSessionLifecycleRow;
exports.mapMigrationRecordRow = mapMigrationRecordRow;
// ============================================================================
// Mapper Functions
// ============================================================================
function mapQueryEventRow(row) {
    return {
        id: row.id,
        sessionId: row.session_id,
        agentType: row.agent_type,
        source: row.source,
        startTime: row.start_time,
        duration: row.duration,
        projectPath: row.project_path ?? undefined,
        tabId: row.tab_id ?? undefined,
        isRemote: row.is_remote !== null ? row.is_remote === 1 : undefined,
        isWorktree: row.is_worktree !== null ? row.is_worktree === 1 : undefined,
        userName: row.user_name ?? undefined,
        // NULL stays undefined rather than collapsing to 0 - a turn with no
        // reported usage is not a turn that used nothing.
        inputTokens: row.input_tokens ?? undefined,
        outputTokens: row.output_tokens ?? undefined,
        cacheReadTokens: row.cache_read_tokens ?? undefined,
        cacheCreationTokens: row.cache_creation_tokens ?? undefined,
        costUsd: row.cost_usd ?? undefined,
    };
}
function mapAutoRunSessionRow(row) {
    return {
        id: row.id,
        sessionId: row.session_id,
        agentType: row.agent_type,
        documentPath: row.document_path ?? undefined,
        startTime: row.start_time,
        duration: row.duration,
        tasksTotal: row.tasks_total ?? undefined,
        tasksCompleted: row.tasks_completed ?? undefined,
        projectPath: row.project_path ?? undefined,
    };
}
function mapAutoRunTaskRow(row) {
    return {
        id: row.id,
        autoRunSessionId: row.auto_run_session_id,
        sessionId: row.session_id,
        agentType: row.agent_type,
        taskIndex: row.task_index,
        taskContent: row.task_content ?? undefined,
        startTime: row.start_time,
        duration: row.duration,
        success: row.success === 1,
    };
}
function mapSessionLifecycleRow(row) {
    return {
        id: row.id,
        sessionId: row.session_id,
        agentType: row.agent_type,
        projectPath: row.project_path ?? undefined,
        createdAt: row.created_at,
        closedAt: row.closed_at ?? undefined,
        duration: row.duration ?? undefined,
        isRemote: row.is_remote !== null ? row.is_remote === 1 : undefined,
        isWorktree: row.is_worktree !== null ? row.is_worktree === 1 : undefined,
    };
}
function mapMigrationRecordRow(row) {
    return {
        version: row.version,
        description: row.description,
        appliedAt: row.applied_at,
        status: row.status,
        errorMessage: row.error_message ?? undefined,
    };
}
