"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validateCampaign = validateCampaign;
exports.validateCampaignStrict = validateCampaignStrict;
exports.validateCampaignFile = validateCampaignFile;
exports.getRunnableCampaignTasks = getRunnableCampaignTasks;
exports.summarizeCampaign = summarizeCampaign;
const CAMPAIGN_STATUSES = [
    'queued',
    'running',
    'needs_review',
    'blocked',
    'complete',
    'archived',
];
const CAMPAIGN_TASK_STATUSES = [
    'queued',
    'running',
    'waiting',
    'needs_review',
    'fixing',
    'passed',
    'failed',
    'blocked',
    'merged',
    'discarded',
    'skipped',
];
const READY_DEPENDENCY_STATUSES = new Set(['passed', 'merged']);
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isNonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}
function validateOptionalString(value) {
    return typeof value === 'string' ? value : undefined;
}
function validateStringArray(value) {
    if (!Array.isArray(value))
        return null;
    if (!value.every((item) => typeof item === 'string'))
        return null;
    return [...value];
}
function normalizeTimestamp(value) {
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}
function validateCampaignStatus(value) {
    return CAMPAIGN_STATUSES.includes(value) ? value : null;
}
function validateCampaignTaskStatus(value) {
    return CAMPAIGN_TASK_STATUSES.includes(value)
        ? value
        : null;
}
function validateMetadata(value) {
    return isRecord(value) ? { ...value } : undefined;
}
function validateSource(value) {
    if (typeof value === 'string')
        return value;
    return validateMetadata(value);
}
function validateSummaryValue(value) {
    if (typeof value === 'string')
        return value;
    return validateMetadata(value);
}
function hasInvalidOptionalStrings(raw, keys) {
    return keys.some((key) => raw[key] !== undefined && typeof raw[key] !== 'string');
}
function hasInvalidOptionalMetadata(raw, keys) {
    return keys.some((key) => raw[key] !== undefined && !isRecord(raw[key]));
}
function hasInvalidOptionalSummaryValues(raw, keys) {
    return keys.some((key) => {
        const value = raw[key];
        return value !== undefined && typeof value !== 'string' && !isRecord(value);
    });
}
function hasInvalidOptionalSource(raw) {
    return raw.source !== undefined && typeof raw.source !== 'string' && !isRecord(raw.source);
}
function assignOptionalTaskString(target, key, value) {
    const validated = validateOptionalString(value);
    if (validated !== undefined) {
        target[key] = validated;
    }
}
function assignOptionalCampaignString(target, key, value) {
    const validated = validateOptionalString(value);
    if (validated !== undefined) {
        target[key] = validated;
    }
}
function assignOptionalSummaryValue(target, key, value) {
    const validated = validateSummaryValue(value);
    if (validated !== undefined) {
        target[key] = validated;
    }
}
function validateCampaignTask(raw, options) {
    if (!isRecord(raw))
        return null;
    if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.title))
        return null;
    const status = validateCampaignTaskStatus(raw.status);
    if (!status)
        return null;
    const dependsOn = validateStringArray(raw.dependsOn);
    if (!dependsOn)
        return null;
    if (options.strictOptional &&
        (hasInvalidOptionalStrings(raw, [
            'runId',
            'worktreePath',
            'branch',
            'pullRequestUrl',
            'prompt',
            'agentType',
            'cwd',
            'tabId',
            'error',
        ]) ||
            hasInvalidOptionalSummaryValues(raw, ['checkSummary', 'reviewSummary', 'mergeSummary']) ||
            hasInvalidOptionalMetadata(raw, ['metadata']))) {
        return null;
    }
    const task = {
        id: raw.id,
        title: raw.title,
        status,
        dependsOn,
    };
    assignOptionalTaskString(task, 'runId', raw.runId);
    assignOptionalTaskString(task, 'worktreePath', raw.worktreePath);
    assignOptionalTaskString(task, 'branch', raw.branch);
    assignOptionalTaskString(task, 'pullRequestUrl', raw.pullRequestUrl);
    assignOptionalTaskString(task, 'prompt', raw.prompt);
    assignOptionalTaskString(task, 'agentType', raw.agentType);
    assignOptionalTaskString(task, 'cwd', raw.cwd);
    assignOptionalTaskString(task, 'tabId', raw.tabId);
    assignOptionalTaskString(task, 'error', raw.error);
    assignOptionalSummaryValue(task, 'checkSummary', raw.checkSummary);
    assignOptionalSummaryValue(task, 'reviewSummary', raw.reviewSummary);
    assignOptionalSummaryValue(task, 'mergeSummary', raw.mergeSummary);
    const metadata = validateMetadata(raw.metadata);
    if (metadata)
        task.metadata = metadata;
    return task;
}
function validateCampaignTasks(value, options) {
    if (!Array.isArray(value))
        return null;
    const tasks = value.flatMap((item) => {
        const task = validateCampaignTask(item, { strictOptional: options.strictChildren });
        return task ? [task] : [];
    });
    if (options.strictChildren && tasks.length !== value.length)
        return null;
    return tasks;
}
function hasValidTaskGraph(tasks) {
    const ids = new Set();
    for (const task of tasks) {
        if (ids.has(task.id) || task.dependsOn.includes(task.id))
            return false;
        ids.add(task.id);
    }
    for (const task of tasks) {
        if (task.dependsOn.some((dependencyId) => !ids.has(dependencyId)))
            return false;
    }
    const visiting = new Set();
    const visited = new Set();
    const tasksById = new Map(tasks.map((task) => [task.id, task]));
    const visit = (taskId) => {
        if (visiting.has(taskId))
            return false;
        if (visited.has(taskId))
            return true;
        visiting.add(taskId);
        const task = tasksById.get(taskId);
        for (const dependencyId of task?.dependsOn ?? []) {
            if (!visit(dependencyId))
                return false;
        }
        visiting.delete(taskId);
        visited.add(taskId);
        return true;
    };
    return tasks.every((task) => visit(task.id));
}
function validateCampaignWithOptions(raw, options) {
    if (!isRecord(raw))
        return null;
    if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.title))
        return null;
    const createdAt = normalizeTimestamp(raw.createdAt);
    const updatedAt = normalizeTimestamp(raw.updatedAt);
    if (createdAt === null || updatedAt === null)
        return null;
    const status = validateCampaignStatus(raw.status);
    if (!status)
        return null;
    const runIds = validateStringArray(raw.runIds);
    const tasks = validateCampaignTasks(raw.tasks, options);
    if (!runIds || !tasks || !hasValidTaskGraph(tasks))
        return null;
    if (options.strictChildren &&
        (hasInvalidOptionalStrings(raw, ['objective']) ||
            hasInvalidOptionalSource(raw) ||
            hasInvalidOptionalMetadata(raw, ['metadata']))) {
        return null;
    }
    const campaign = {
        id: raw.id,
        title: raw.title,
        createdAt,
        updatedAt,
        status,
        runIds,
        tasks,
    };
    assignOptionalCampaignString(campaign, 'objective', raw.objective);
    const source = validateSource(raw.source);
    if (source !== undefined)
        campaign.source = source;
    const metadata = validateMetadata(raw.metadata);
    if (metadata)
        campaign.metadata = metadata;
    return campaign;
}
function validateCampaign(raw) {
    return validateCampaignWithOptions(raw, { strictChildren: false });
}
function validateCampaignStrict(raw) {
    return validateCampaignWithOptions(raw, { strictChildren: true });
}
function validateCampaignFile(raw) {
    const campaignsRaw = isRecord(raw) ? raw.campaigns : undefined;
    if (!Array.isArray(campaignsRaw))
        return { campaigns: [] };
    return {
        campaigns: campaignsRaw.flatMap((item) => {
            const campaign = validateCampaign(item);
            return campaign ? [campaign] : [];
        }),
    };
}
function makeEmptyStatusCounts() {
    return CAMPAIGN_TASK_STATUSES.reduce((counts, status) => {
        counts[status] = 0;
        return counts;
    }, {});
}
function getRunnableCampaignTasks(campaign) {
    const tasksById = new Map(campaign.tasks.map((task) => [task.id, task]));
    return campaign.tasks.filter((task) => {
        if (task.status !== 'queued')
            return false;
        return task.dependsOn.every((dependencyId) => {
            const dependency = tasksById.get(dependencyId);
            return dependency ? READY_DEPENDENCY_STATUSES.has(dependency.status) : false;
        });
    });
}
function summarizeCampaign(campaign) {
    const statusCounts = makeEmptyStatusCounts();
    for (const task of campaign.tasks) {
        statusCounts[task.status] += 1;
    }
    const summary = {
        id: campaign.id,
        title: campaign.title,
        status: campaign.status,
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
        runCount: campaign.runIds.length,
        totalTasks: campaign.tasks.length,
        runnableTaskIds: getRunnableCampaignTasks(campaign).map((task) => task.id),
        statusCounts,
    };
    if (campaign.objective !== undefined)
        summary.objective = campaign.objective;
    return summary;
}
