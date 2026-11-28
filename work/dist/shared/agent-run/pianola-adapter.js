"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PIANOLA_TASK_STATUSES = exports.PIANOLA_AGENT_RUN_STATES = exports.PIANOLA_PLANS_FILE = void 0;
exports.mapPianolaRunStateToAgentRunStatus = mapPianolaRunStateToAgentRunStatus;
exports.mapAgentRunStatusToPianolaRunState = mapAgentRunStatusToPianolaRunState;
exports.mapPianolaTaskStatusToCampaignTaskStatus = mapPianolaTaskStatusToCampaignTaskStatus;
exports.mapCampaignTaskStatusToPianolaTaskStatus = mapCampaignTaskStatusToPianolaTaskStatus;
exports.validatePianolaPlanLike = validatePianolaPlanLike;
exports.pianolaTaskAgentRunId = pianolaTaskAgentRunId;
exports.pianolaPlanToCampaign = pianolaPlanToCampaign;
exports.pianolaPlansToCampaigns = pianolaPlansToCampaigns;
const pianola_tasks_1 = require("../pianola/pianola-tasks");
const storage_1 = require("../pianola/storage");
exports.PIANOLA_PLANS_FILE = storage_1.PIANOLA_PLANS_FILENAME;
exports.PIANOLA_AGENT_RUN_STATES = [
    'idle',
    'busy',
    'waiting_input',
    'connecting',
    'error',
];
exports.PIANOLA_TASK_STATUSES = [
    'pending',
    'running',
    'done',
    'failed',
    'blocked',
    'skipped',
];
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isWorkingPianolaState(state) {
    return state === 'busy' || state === 'connecting';
}
function mapPianolaRunStateToAgentRunStatus(state, options = {}) {
    if (state === 'error' || options.failure)
        return 'failed';
    if (state === 'busy' || state === 'connecting')
        return 'running';
    if (state === 'waiting_input')
        return 'waiting';
    if (state === 'idle' && isWorkingPianolaState(options.previousState))
        return 'completed';
    return 'waiting';
}
function mapAgentRunStatusToPianolaRunState(status) {
    switch (status) {
        case 'running':
        case 'fixing':
            return 'busy';
        case 'waiting':
        case 'needs_review':
            return 'waiting_input';
        case 'completed':
        case 'merged':
            return 'idle';
        case 'failed':
            return 'error';
        case 'queued':
        case 'cancelled':
        case 'discarded':
            return null;
    }
}
function mapPianolaTaskStatusToCampaignTaskStatus(status) {
    switch (status) {
        case 'pending':
            return 'queued';
        case 'running':
            return 'running';
        case 'done':
            return 'passed';
        case 'failed':
            return 'failed';
        case 'blocked':
            return 'blocked';
        case 'skipped':
            return 'skipped';
        case 'needs_review':
            return 'needs_review';
        case 'fixing':
            return 'fixing';
    }
}
function mapCampaignTaskStatusToPianolaTaskStatus(status) {
    switch (status) {
        case 'queued':
            return 'pending';
        case 'running':
            return 'running';
        case 'passed':
        case 'merged':
            return 'done';
        case 'failed':
            return 'failed';
        case 'blocked':
            return 'blocked';
        case 'skipped':
        case 'discarded':
            return 'skipped';
        case 'waiting':
            return null;
        case 'needs_review':
            return 'needs_review';
        case 'fixing':
            return 'fixing';
    }
}
function validatePianolaPlanLike(raw) {
    return (0, pianola_tasks_1.validatePlan)(raw).plan;
}
function pianolaTaskAgentRunId(planId, taskId) {
    return `pianola:${planId}:${taskId}`;
}
function inferCampaignStatus(tasks) {
    if (tasks.some((task) => task.status === 'failed' || task.status === 'blocked'))
        return 'blocked';
    if (tasks.some((task) => task.status === 'running'))
        return 'running';
    if (tasks.every((task) => task.status === 'done' || task.status === 'skipped'))
        return 'complete';
    return 'queued';
}
function toPianolaMetadata(task) {
    const pianola = {
        prompt: task.prompt,
        status: task.status,
    };
    if (task.agentId !== undefined)
        pianola.agentId = task.agentId;
    if (task.agentType !== undefined)
        pianola.agentType = task.agentType;
    if (task.cwd !== undefined)
        pianola.cwd = task.cwd;
    if (task.tabId !== undefined)
        pianola.tabId = task.tabId;
    if (task.error !== undefined)
        pianola.error = task.error;
    return { pianola };
}
function pianolaPlanToCampaign(plan) {
    const runIds = plan.tasks.map((task) => pianolaTaskAgentRunId(plan.id, task.id));
    const tasks = plan.tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: mapPianolaTaskStatusToCampaignTaskStatus(task.status),
        runId: pianolaTaskAgentRunId(plan.id, task.id),
        dependsOn: [...task.dependsOn],
        prompt: task.prompt,
        ...(task.agentType !== undefined ? { agentType: task.agentType } : {}),
        ...(task.cwd !== undefined ? { cwd: task.cwd } : {}),
        ...(task.tabId !== undefined ? { tabId: task.tabId } : {}),
        ...(task.error !== undefined ? { error: task.error } : {}),
        metadata: toPianolaMetadata(task),
    }));
    return {
        id: `pianola:${plan.id}`,
        title: plan.title,
        createdAt: plan.createdAt,
        updatedAt: plan.createdAt,
        status: inferCampaignStatus(plan.tasks),
        objective: plan.title,
        runIds,
        tasks,
        source: {
            adapter: 'pianola',
            planId: plan.id,
            filename: exports.PIANOLA_PLANS_FILE,
        },
        metadata: {
            pianola: {
                planId: plan.id,
            },
        },
    };
}
function pianolaPlansToCampaigns(raw) {
    if (!isRecord(raw) || !Array.isArray(raw.plans))
        return [];
    return raw.plans.flatMap((plan) => {
        const validated = validatePianolaPlanLike(plan);
        return validated ? [pianolaPlanToCampaign(validated)] : [];
    });
}
