"use strict";
/**
 * Usage Dashboard Export
 *
 * Builds one bundle of everything the Usage Dashboard reads for a time range -
 * every stats.db table, the dashboard's own aggregation, token usage, the
 * delegation split, and Cue runs plus the Cue tab's aggregate - and writes it as
 * JSON (one file) or CSV (a zip with one CSV per table). JSON and CSV carry the
 * same fields: a value the JSON rows hold is a column in the CSV.
 *
 * `exportUsageData()` is the one entry point: the dashboard's Export button
 * (`stats:export`) and `maestro-cli stats-export` both call it.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.USAGE_EXPORT_VERSION = void 0;
exports.getAutoRunTasksSince = getAutoRunTasksSince;
exports.buildUsageExport = buildUsageExport;
exports.countUsageExportRows = countUsageExportRows;
exports.rowsToCsv = rowsToCsv;
exports.usageExportToCsvFiles = usageExportToCsvFiles;
exports.writeUsageExport = writeUsageExport;
exports.rangeExceedsCueRetention = rangeExceedsCueRetention;
exports.exportUsageData = exportUsageData;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const archiver_1 = __importDefault(require("archiver"));
const singleton_1 = require("./singleton");
const row_mappers_1 = require("./row-mappers");
const cue_db_1 = require("../cue/cue-db");
const token_usage_accessor_1 = require("./token-usage/token-usage-accessor");
const usage_dashboard_reads_1 = require("./usage-dashboard-reads");
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const tokenUsage_1 = require("../../shared/tokenUsage");
const statsTimeRange_1 = require("../../shared/statsTimeRange");
const retention_1 = require("../../shared/cue/retention");
const LOG_CONTEXT = '[UsageExport]';
/** Bump when a field is renamed or removed, so scripts can tell exports apart. */
exports.USAGE_EXPORT_VERSION = 1;
/**
 * Every Auto Run task whose run started inside the range, in ONE query. The
 * dashboard reads tasks per run; an export of a long range used to issue one
 * query per run.
 */
function getAutoRunTasksSince(db, sinceMs) {
    const rows = db
        .prepare(`SELECT t.* FROM auto_run_tasks t
			 JOIN auto_run_sessions s ON s.id = t.auto_run_session_id
			 WHERE s.start_time >= ?
			 ORDER BY s.start_time DESC, t.task_index ASC`)
        .all(sinceMs);
    return rows.map(row_mappers_1.mapAutoRunTaskRow);
}
function buildAgentLabeler(agents, groups) {
    const groupNames = new Map(groups.map((group) => [group.id, group.name]));
    const byId = new Map();
    for (const agent of agents) {
        const groupId = agent.groupId ?? null;
        byId.set(agent.id, {
            id: agent.id,
            name: agent.name,
            toolType: agent.toolType,
            groupId,
            groupName: groupId ? (groupNames.get(groupId) ?? null) : null,
        });
    }
    return {
        label: (row) => {
            const agent = byId.get(row.sessionId);
            return { ...row, agentName: agent?.name ?? null, groupName: agent?.groupName ?? null };
        },
        directory: Array.from(byId.values()),
    };
}
function buildUsageExport(input) {
    const { db, range } = input;
    const { label, directory } = buildAgentLabeler(input.agents, input.groups);
    return {
        exportVersion: exports.USAGE_EXPORT_VERSION,
        appVersion: input.appVersion,
        exportedAt: new Date(input.now ?? Date.now()).toISOString(),
        range,
        rangeStart: range === 'all' ? null : new Date(input.sinceMs).toISOString(),
        aggregation: db.getAggregatedStats(range),
        agents: directory,
        queryEvents: db.getQueryEvents(range).map(label),
        autoRunSessions: db.getAutoRunSessions(range).map(label),
        autoRunTasks: getAutoRunTasksSince(db.database, input.sinceMs).map(label),
        sessionLifecycle: db.getSessionLifecycleEvents(range).map(label),
        resilienceEvents: db.getResilienceEvents(range).map(label),
        wizardRuns: db.getWizardRuns(range).map(label),
        shortcutUsageByDay: db.getShortcutUsageByDay(range),
        multiWindowUsage: db.getMultiWindowUsage(range),
        delegation: input.delegation,
        cueEvents: input.cueEvents ? input.cueEvents.map(label) : null,
        cueStats: input.cueStats,
        tokenUsage: input.tokenUsage,
        notes: input.notes,
    };
}
/** Rows per table, keyed by the table's file stem. */
function countUsageExportRows(bundle) {
    const counts = {
        agents: bundle.agents.length,
        'query-events': bundle.queryEvents.length,
        'auto-run-sessions': bundle.autoRunSessions.length,
        'auto-run-tasks': bundle.autoRunTasks.length,
        'session-lifecycle': bundle.sessionLifecycle.length,
        'resilience-events': bundle.resilienceEvents.length,
        'wizard-runs': bundle.wizardRuns.length,
        'shortcut-usage-by-day': bundle.shortcutUsageByDay.length,
        'delegation-totals': DELEGATION_SOURCES.length,
        'delegation-by-day': bundle.delegation.byDay.length,
    };
    if (bundle.cueEvents)
        counts['cue-events'] = bundle.cueEvents.length;
    if (bundle.cueStats) {
        counts['cue-stats-by-pipeline'] = bundle.cueStats.byPipeline.length;
        counts['cue-stats-by-agent'] = bundle.cueStats.byAgent.length;
        counts['cue-stats-by-subscription'] = bundle.cueStats.bySubscription.length;
        counts['cue-stats-by-trigger-type'] = bundle.cueStats.byTriggerType.length;
        counts['cue-stats-by-hour-of-day'] = bundle.cueStats.byHourOfDay.length;
        counts['cue-stats-time-series'] = bundle.cueStats.timeSeries.length;
        counts['cue-stats-chain-nodes'] = bundle.cueStats.chains.reduce((sum, chain) => sum + chain.nodes.length, 0);
    }
    if (bundle.tokenUsage) {
        counts['token-usage-by-agent'] = bundle.tokenUsage.byAgent.length;
        counts['token-usage-by-model'] = bundle.tokenUsage.byModel.length;
        counts['token-usage-by-project'] = bundle.tokenUsage.byProject.length;
        counts['token-usage-by-account'] = bundle.tokenUsage.byAccount.length;
        counts['token-usage-timeline'] = bundle.tokenUsage.timeline.length;
        counts['token-speed-by-agent'] = bundle.tokenUsage.speed.byAgent.length;
        counts['token-speed-by-model'] = bundle.tokenUsage.speed.byModel.length;
        counts['token-speed-by-hour-of-day'] = bundle.tokenUsage.speed.byHourOfDay.length;
        counts['token-speed-timeline'] = bundle.tokenUsage.speed.timeline.length;
    }
    return counts;
}
// ============================================================================
// CSV
// ============================================================================
/** Epoch-ms fields rendered as ISO time, so a spreadsheet shows a date. */
const TIMESTAMP_FIELDS = new Set([
    'startTime',
    'createdAt',
    'closedAt',
    'startedAt',
    'endedAt',
    'resolvedAt',
    'completedAt',
    'startMs',
    'peakOutputAtMs',
    'bucketStartMs',
    'startedAtMs',
]);
/** Appended to every table whose rows carry an agent id. */
const AGENT_LABEL_COLUMNS = ['agentName', 'groupName'];
const AGENT_COLUMNS = [
    'id',
    'name',
    'toolType',
    'groupId',
    'groupName',
];
const QUERY_EVENT_COLUMNS = [
    'id',
    'sessionId',
    'agentType',
    'source',
    'startTime',
    'duration',
    'projectPath',
    'tabId',
    'isRemote',
    'isWorktree',
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheCreationTokens',
    'costUsd',
    'userName',
    ...AGENT_LABEL_COLUMNS,
];
const AUTO_RUN_SESSION_COLUMNS = [
    'id',
    'sessionId',
    'agentType',
    'documentPath',
    'startTime',
    'duration',
    'tasksTotal',
    'tasksCompleted',
    'projectPath',
    ...AGENT_LABEL_COLUMNS,
];
const AUTO_RUN_TASK_COLUMNS = [
    'id',
    'autoRunSessionId',
    'sessionId',
    'agentType',
    'taskIndex',
    'taskContent',
    'startTime',
    'duration',
    'success',
    ...AGENT_LABEL_COLUMNS,
];
const SESSION_LIFECYCLE_COLUMNS = [
    'id',
    'sessionId',
    'agentType',
    'projectPath',
    'createdAt',
    'closedAt',
    'duration',
    'isRemote',
    'isWorktree',
    ...AGENT_LABEL_COLUMNS,
];
const RESILIENCE_COLUMNS = [
    'id',
    'sessionId',
    'agentType',
    'strategy',
    'outcome',
    'startedAt',
    'resolvedAt',
    'retries',
    ...AGENT_LABEL_COLUMNS,
];
const WIZARD_RUN_COLUMNS = [
    'id',
    'sessionId',
    'agentType',
    'surface',
    'mode',
    'outcome',
    'startedAt',
    'endedAt',
    'exchanges',
    'documents',
    'tasks',
    'projectPath',
    'activeMs',
    ...AGENT_LABEL_COLUMNS,
];
const SHORTCUT_COLUMNS = ['date', 'count'];
const MULTI_WINDOW_COLUMNS = [
    'windowsOpened',
    'peakConcurrent',
];
const CUE_EVENT_COLUMNS = [
    'id',
    'type',
    'triggerName',
    'sessionId',
    'subscriptionName',
    'status',
    'createdAt',
    'completedAt',
    'pipelineId',
    'chainRootId',
    'parentEventId',
    'providerSessionId',
    'errorMessage',
    'exitCode',
    'payload',
    ...AGENT_LABEL_COLUMNS,
];
/** The three delegation slices, in the order the dashboard draws them. */
const DELEGATION_SOURCES = ['interactive', 'autoRun', 'cue'];
function delegationTotalsRows(totals) {
    return DELEGATION_SOURCES.map((source) => ({ source, ...totals[source] }));
}
function delegationDayRows(days) {
    return days.map((day) => ({
        date: day.date,
        interactiveCount: day.interactive.count,
        interactiveDurationMs: day.interactive.durationMs,
        autoRunCount: day.autoRun.count,
        autoRunDurationMs: day.autoRun.durationMs,
        cueCount: day.cue.count,
        cueDurationMs: day.cue.durationMs,
    }));
}
const DELEGATION_DAY_COLUMNS = [
    'date',
    'interactiveCount',
    'interactiveDurationMs',
    'autoRunCount',
    'autoRunDurationMs',
    'cueCount',
    'cueDurationMs',
];
const CUE_TOTAL_COLUMNS = [
    'occurrences',
    'successCount',
    'failureCount',
    'totalDurationMs',
    'totalInputTokens',
    'totalOutputTokens',
    'totalCacheReadTokens',
    'totalCacheCreationTokens',
    'totalCostUsd',
];
function cueGroupRows(groups) {
    return groups.map((group) => ({ key: group.key, label: group.label, ...group.totals }));
}
const CUE_GROUP_COLUMNS = ['key', 'label', ...CUE_TOTAL_COLUMNS];
const CUE_HOUR_COLUMNS = [
    'hour',
    'occurrences',
    'successCount',
    'failureCount',
];
const CUE_TIME_SERIES_COLUMNS = [
    'bucketStartMs',
    'occurrences',
    'successCount',
    'failureCount',
    'inputTokens',
    'outputTokens',
];
function cueChainNodeRows(stats) {
    return stats.chains.flatMap((chain) => chain.nodes.map((node) => ({ chainRootId: chain.rootId, ...node })));
}
const CUE_CHAIN_NODE_COLUMNS = [
    'chainRootId',
    'eventId',
    'parentEventId',
    'subscriptionName',
    'pipelineId',
    'agentType',
    'status',
    'startedAtMs',
    'durationMs',
    'inputTokens',
    'outputTokens',
    'costUsd',
];
const TOKEN_TOTAL_COLUMNS = [
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheCreationTokens',
    'costUsd',
    'costEstimated',
    'sessionCount',
];
const TOKEN_GROUP_COLUMNS = [
    'key',
    'label',
    ...TOKEN_TOTAL_COLUMNS,
];
const TOKEN_TIMELINE_COLUMNS = [
    'startMs',
    ...TOKEN_TOTAL_COLUMNS,
];
const TOKEN_SPEED_STAT_COLUMNS = [
    'calls',
    'inputTokens',
    'outputTokens',
    'durationMs',
    'avgInputTps',
    'avgOutputTps',
    'avgTotalTps',
    'peakInputTps',
    'peakOutputTps',
    'peakTotalTps',
    'peakOutputAtMs',
    'peakOutputModel',
];
const TOKEN_SPEED_GROUP_COLUMNS = [
    'key',
    'label',
    ...TOKEN_SPEED_STAT_COLUMNS,
];
const TOKEN_SPEED_TIMELINE_COLUMNS = [
    'startMs',
    ...TOKEN_SPEED_STAT_COLUMNS,
];
/** Quote a value and double any embedded quotes (RFC 4180). */
function csvEscape(value) {
    return `"${value.replace(/"/g, '""')}"`;
}
function csvCell(column, value) {
    if (value === undefined || value === null)
        return '""';
    if (typeof value === 'number' && TIMESTAMP_FIELDS.has(column)) {
        return csvEscape(new Date(value).toISOString());
    }
    if (typeof value === 'object')
        return csvEscape(JSON.stringify(value));
    return csvEscape(String(value));
}
/**
 * Render rows as CSV with a fixed column list, so an empty table still carries
 * its header and a missing optional field is an empty cell, not a shifted row.
 */
function rowsToCsv(rows, columns) {
    const header = columns.map(String).join(',');
    const lines = rows.map((row) => columns
        .map((column) => csvCell(String(column), row[column]))
        .join(','));
    return [header, ...lines].join('\n');
}
/**
 * The parts of the bundle that are not tables: the dashboard aggregation, and
 * the summary halves of the token and Cue aggregates whose arrays are written
 * as their own CSVs. Rides `export-info.json` in the zip, so the CSV form
 * carries every field the JSON form does.
 */
function nonTabularSummary(bundle) {
    const tokens = bundle.tokenUsage;
    const cue = bundle.cueStats;
    return {
        aggregation: bundle.aggregation,
        tokenUsageTotals: tokens?.totals ?? null,
        tokenUsageSummary: tokens
            ? {
                series: tokens.series,
                coverageByAgent: tokens.coverageByAgent,
                generatedAtMs: tokens.generatedAtMs,
                speed: {
                    overall: tokens.speed.overall,
                    granularity: tokens.speed.granularity,
                    busiestHour: tokens.speed.busiestHour,
                    measuredAgents: tokens.speed.measuredAgents,
                    timelineByAgent: tokens.speed.timelineByAgent,
                    timelineByModel: tokens.speed.timelineByModel,
                },
            }
            : null,
        cueStatsSummary: cue
            ? {
                timeRange: cue.timeRange,
                windowStartMs: cue.windowStartMs,
                windowEndMs: cue.windowEndMs,
                bucketSizeMs: cue.bucketSizeMs,
                totals: cue.totals,
                durationPercentiles: cue.durationPercentiles,
                triggerTypeOptions: cue.triggerTypeOptions,
                excludedTriggerTypes: cue.excludedTriggerTypes,
                coverageWarnings: cue.coverageWarnings,
                // Each chain's nodes are cue-stats-chain-nodes.csv.
                chains: cue.chains.map((chain) => ({
                    rootId: chain.rootId,
                    rootSubscriptionName: chain.rootSubscriptionName,
                    totals: chain.totals,
                })),
            }
            : null,
    };
}
/**
 * The files inside the CSV zip: one CSV per table, plus `export-info.json`
 * with the metadata, notes, row counts, and the non-tabular summaries.
 */
function usageExportToCsvFiles(bundle) {
    const files = [
        { name: 'agents.csv', content: rowsToCsv(bundle.agents, AGENT_COLUMNS) },
        { name: 'query-events.csv', content: rowsToCsv(bundle.queryEvents, QUERY_EVENT_COLUMNS) },
        {
            name: 'auto-run-sessions.csv',
            content: rowsToCsv(bundle.autoRunSessions, AUTO_RUN_SESSION_COLUMNS),
        },
        { name: 'auto-run-tasks.csv', content: rowsToCsv(bundle.autoRunTasks, AUTO_RUN_TASK_COLUMNS) },
        {
            name: 'session-lifecycle.csv',
            content: rowsToCsv(bundle.sessionLifecycle, SESSION_LIFECYCLE_COLUMNS),
        },
        {
            name: 'resilience-events.csv',
            content: rowsToCsv(bundle.resilienceEvents, RESILIENCE_COLUMNS),
        },
        { name: 'wizard-runs.csv', content: rowsToCsv(bundle.wizardRuns, WIZARD_RUN_COLUMNS) },
        {
            name: 'shortcut-usage-by-day.csv',
            content: rowsToCsv(bundle.shortcutUsageByDay, SHORTCUT_COLUMNS),
        },
        {
            name: 'multi-window-usage.csv',
            content: rowsToCsv([bundle.multiWindowUsage], MULTI_WINDOW_COLUMNS),
        },
        {
            name: 'delegation-totals.csv',
            content: rowsToCsv(delegationTotalsRows(bundle.delegation.totals), [
                'source',
                'count',
                'durationMs',
            ]),
        },
        {
            name: 'delegation-by-day.csv',
            content: rowsToCsv(delegationDayRows(bundle.delegation.byDay), DELEGATION_DAY_COLUMNS),
        },
    ];
    if (bundle.cueEvents) {
        files.push({ name: 'cue-events.csv', content: rowsToCsv(bundle.cueEvents, CUE_EVENT_COLUMNS) });
    }
    if (bundle.cueStats) {
        const cue = bundle.cueStats;
        files.push({
            name: 'cue-stats-by-pipeline.csv',
            content: rowsToCsv(cueGroupRows(cue.byPipeline), CUE_GROUP_COLUMNS),
        }, {
            name: 'cue-stats-by-agent.csv',
            content: rowsToCsv(cueGroupRows(cue.byAgent), CUE_GROUP_COLUMNS),
        }, {
            name: 'cue-stats-by-subscription.csv',
            content: rowsToCsv(cueGroupRows(cue.bySubscription), CUE_GROUP_COLUMNS),
        }, {
            name: 'cue-stats-by-trigger-type.csv',
            content: rowsToCsv(cueGroupRows(cue.byTriggerType), CUE_GROUP_COLUMNS),
        }, {
            name: 'cue-stats-by-hour-of-day.csv',
            content: rowsToCsv(cue.byHourOfDay, CUE_HOUR_COLUMNS),
        }, {
            name: 'cue-stats-time-series.csv',
            content: rowsToCsv(cue.timeSeries, CUE_TIME_SERIES_COLUMNS),
        }, {
            name: 'cue-stats-chain-nodes.csv',
            content: rowsToCsv(cueChainNodeRows(cue), CUE_CHAIN_NODE_COLUMNS),
        });
    }
    if (bundle.tokenUsage) {
        const tokens = bundle.tokenUsage;
        files.push({ name: 'token-usage-by-agent.csv', content: rowsToCsv(tokens.byAgent, TOKEN_GROUP_COLUMNS) }, { name: 'token-usage-by-model.csv', content: rowsToCsv(tokens.byModel, TOKEN_GROUP_COLUMNS) }, {
            name: 'token-usage-by-project.csv',
            content: rowsToCsv(tokens.byProject, TOKEN_GROUP_COLUMNS),
        }, {
            name: 'token-usage-by-account.csv',
            content: rowsToCsv(tokens.byAccount, TOKEN_GROUP_COLUMNS),
        }, {
            name: 'token-usage-timeline.csv',
            content: rowsToCsv(tokens.timeline, TOKEN_TIMELINE_COLUMNS),
        }, {
            name: 'token-speed-by-agent.csv',
            content: rowsToCsv(tokens.speed.byAgent, TOKEN_SPEED_GROUP_COLUMNS),
        }, {
            name: 'token-speed-by-model.csv',
            content: rowsToCsv(tokens.speed.byModel, TOKEN_SPEED_GROUP_COLUMNS),
        }, {
            name: 'token-speed-by-hour-of-day.csv',
            content: rowsToCsv(tokens.speed.byHourOfDay.map((stats, hour) => ({ hour, ...stats })), ['hour', ...TOKEN_SPEED_STAT_COLUMNS]),
        }, {
            name: 'token-speed-timeline.csv',
            content: rowsToCsv(tokens.speed.timeline, TOKEN_SPEED_TIMELINE_COLUMNS),
        });
    }
    files.push({
        name: 'export-info.json',
        content: JSON.stringify({
            exportVersion: bundle.exportVersion,
            appVersion: bundle.appVersion,
            exportedAt: bundle.exportedAt,
            range: bundle.range,
            rangeStart: bundle.rangeStart,
            rowCounts: countUsageExportRows(bundle),
            notes: bundle.notes,
            ...nonTabularSummary(bundle),
        }, null, 2),
    });
    return files;
}
function writeZip(filePath, files) {
    return new Promise((resolve, reject) => {
        const output = fs_1.default.createWriteStream(filePath);
        const archive = (0, archiver_1.default)('zip', { zlib: { level: 9 } });
        output.on('close', () => resolve());
        output.on('error', reject);
        archive.on('error', reject);
        archive.pipe(output);
        for (const file of files)
            archive.append(file.content, { name: file.name });
        archive.finalize().catch(reject);
    });
}
async function writeUsageExport(filePath, format, bundle) {
    if (format === 'json') {
        await fs_1.default.promises.writeFile(filePath, JSON.stringify(bundle, null, 2), 'utf8');
        return;
    }
    await writeZip(filePath, usageExportToCsvFiles(bundle));
}
/** True when a range reaches further back than Cue keeps its run history. */
function rangeExceedsCueRetention(range, retentionDays) {
    return range === 'all' || statsTimeRange_1.STATS_RANGE_DAYS[range] > retentionDays;
}
/**
 * Export everything the Usage Dashboard reads for a range. Main writes the file
 * itself because the CSV form is a binary zip. A failed token scan or Cue
 * aggregate does not fail the export: it is left out and `notes` says why.
 */
async function exportUsageData(request) {
    const { range, format, filePath, settingsStore } = request;
    if (format !== 'json' && format !== 'csv') {
        throw new Error(`Unsupported export format: ${String(format)}`);
    }
    if (typeof filePath !== 'string' || !path_1.default.isAbsolute(filePath)) {
        throw new Error('Export path must be absolute');
    }
    const sinceMs = (0, statsTimeRange_1.getTimeRangeStart)(range);
    const notes = [];
    // Same gate as the Cue tab: Cue data only when both flags are on.
    let cueEvents = null;
    let cueStats = null;
    if (!(0, usage_dashboard_reads_1.isUsageDashboardCueEnabled)(settingsStore)) {
        notes.push('Cue runs are not included because Maestro Cue is off.');
    }
    else {
        cueEvents = (0, cue_db_1.getRecentCueEvents)(sinceMs);
        try {
            cueStats = await (0, usage_dashboard_reads_1.getUsageDashboardCueStats)(range, settingsStore);
        }
        catch (err) {
            notes.push(`Cue statistics are not included: ${err instanceof Error ? err.message : String(err)}`);
            void (0, sentry_1.captureException)(err, { operation: 'stats.export.cueStats' });
        }
        const retentionDays = (0, retention_1.resolveCueHistoryRetentionDays)(settingsStore.get('cueHistoryRetentionDays'));
        if (rangeExceedsCueRetention(range, retentionDays)) {
            notes.push(`Cue keeps ${(0, retention_1.formatCueHistoryRetention)(retentionDays)} of run history, so older Cue runs are not included.`);
        }
    }
    let tokenUsage = null;
    try {
        tokenUsage = await (0, token_usage_accessor_1.getTokenUsageAggregate)((0, tokenUsage_1.tokenUsageQueryForRange)(range));
    }
    catch (err) {
        notes.push(`Token usage is not included: ${err instanceof Error ? err.message : String(err)}`);
        void (0, sentry_1.captureException)(err, { operation: 'stats.export.tokenUsage' });
    }
    const { agents, groups } = (0, usage_dashboard_reads_1.readAgentDirectory)();
    const bundle = buildUsageExport({
        db: (0, singleton_1.getStatsDB)(),
        range,
        sinceMs,
        appVersion: request.appVersion,
        delegation: { totals: (0, usage_dashboard_reads_1.getDelegationTotals)(range), byDay: (0, usage_dashboard_reads_1.getDelegationByDay)(range) },
        cueEvents,
        cueStats,
        tokenUsage,
        agents,
        groups,
        notes,
    });
    await writeUsageExport(filePath, format, bundle);
    logger_1.logger.info(`Exported usage data (${format}, ${range}) to ${filePath}`, LOG_CONTEXT);
    return { path: filePath, format, rowCounts: countUsageExportRows(bundle), notes };
}
