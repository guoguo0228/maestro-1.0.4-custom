"use strict";
/**
 * Stats IPC Handlers
 *
 * These handlers provide access to the stats tracking database for recording
 * and querying AI interaction metrics across Maestro sessions.
 *
 * Features:
 * - Record query events (interactive AI conversations)
 * - Track Auto Run sessions and individual tasks
 * - Query stats with time range and filter support
 * - Aggregated statistics for dashboard display
 * - Usage export (JSON, or a zip of CSVs) for data analysis
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerStatsHandlers = registerStatsHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const ipcHandler_1 = require("../../utils/ipcHandler");
const safe_send_1 = require("../../utils/safe-send");
const stats_1 = require("../../stats");
const utils_1 = require("../../stats/utils");
const cue_telemetry_1 = require("../../cue/cue-telemetry");
const usage_export_1 = require("../../stats/usage-export");
const usage_dashboard_reads_1 = require("../../stats/usage-dashboard-reads");
const query_events_buffer_1 = require("../../stats/query-events-buffer");
const acting_user_1 = require("../../web-server/auth/acting-user");
const turn_attribution_1 = require("../../web-server/auth/turn-attribution");
const token_usage_accessor_1 = require("../../stats/token-usage/token-usage-accessor");
const stats_indexing_1 = require("../../stats/stats-indexing");
const LOG_CONTEXT = '[Stats]';
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Broadcast a stats update to every window and web-desktop bridge client,
 * naming the table that changed so a dashboard panel can skip refetches for
 * tables it does not read.
 */
function broadcastStatsUpdate(safeSend, table) {
    safeSend('stats:updated', table);
}
/**
 * Register all Stats-related IPC handlers.
 *
 * These handlers provide stats persistence and query operations:
 * - Record query events for interactive sessions
 * - Start/end Auto Run sessions
 * - Record individual Auto Run tasks
 * - Get stats with filtering and time range
 * - Get aggregated stats for dashboard
 * - Export every stats table for a range (JSON, or a zip of CSVs)
 */
function registerStatsHandlers(deps) {
    const { settingsStore } = deps;
    // Every window (and web-desktop client) can open the Usage Dashboard, so
    // stats updates and indexing progress reach all of them, not just the main
    // window.
    const broadcastToAllWindows = (0, safe_send_1.createSafeSend)(() => electron_1.BrowserWindow.getAllWindows());
    const safeSend = broadcastToAllWindows;
    const Store = require('electron-store');
    const ledgerStore = new Store({cwd:electron_1.app.getPath('userData'),name:'quota-reminder-state'});
    const sendAlert = (0,safe_send_1.createSafeSend)(() =>
        electron_1.BrowserWindow.getFocusedWindow() || electron_1.BrowserWindow.getAllWindows()[0]);
    const reminders = createQuotaReminderMonitor({settingsStore,ledgerStore,
        notify:message=>sendAlert('remote:notifyToast',message)});
    const runReminder = fn => {
        try { fn(); }
        catch(error) { logger_1.logger.warn('Quota reminder unavailable',LOG_CONTEXT,{error:String(error)}); }
    };
    const antigravityAccount = () =>
        require('../../stores/getters').getAgentConfigsStore().get('configs',{}).antigravity?.customPath || '';
    require('../../agents/codex-usage-startup').onCodexQuotaSampled(snapshot=>{
        safeSend('stats:updated','codex_quota');
        runReminder(()=>reminders.codex(snapshot));
    });
    usage_dashboard_reads_1.setAntigravityQuotaNotifier(snapshot=>{
        safeSend('stats:antigravity-quota',snapshot);
        runReminder(()=>reminders.antigravity(snapshot,antigravityAccount()));
    });
    const stopWatchingReminder = settingsStore.onDidChange('quotaReminder',()=>{
        safeSend('stats:updated','quota_alert_preference');
        runReminder(()=>{
            if (!reminders.enabled()) { reminders.clear(); return; }
            // Re-evaluate the last good readings without issuing network requests.
            for (const snapshot of Object.values(require('../../stores/codexUsageStore').getAllCodexUsageSnapshots())) {
                reminders.codex(snapshot);
            }
            const account = antigravityAccount();
            void usage_dashboard_reads_1.getAntigravityQuota('cached').then(snapshot=>{
                if (account===antigravityAccount()) runReminder(()=>reminders.antigravity(snapshot,account));
            }).catch(()=>{});
        });
    });
    electron_1.app.once('will-quit',stopWatchingReminder);

    electron_1.ipcMain.handle('stats:get-antigravity-quota', (_event, force) => usage_dashboard_reads_1.getAntigravityQuota(force === "cached" ? "cached" : force === true));
    (0, stats_indexing_1.setStatsIndexingBroadcaster)((state) => broadcastToAllWindows(stats_indexing_1.STATS_INDEXING_CHANNEL, state));
    // Query events are buffered, so the update is announced when the batch is
    // committed: a dashboard that refetches on the event then reads the new rows.
    (0, query_events_buffer_1.setQueryEventsFlushListener)(() => broadcastStatsUpdate(safeSend, 'query_events'));
    // PR-B 1.5: flush any buffered query events synchronously before the app
    // exits so we don't drop them. The handler is fire-and-forget - if it
    // throws (e.g. DB already closed) the buffer module logs it; we don't
    // want to block quit on stats persistence.
    electron_1.app.on('before-quit', () => {
        try {
            (0, query_events_buffer_1.flushQueryEventsSync)();
        }
        catch (err) {
            logger_1.logger.warn('Failed to flush query event buffer on quit', LOG_CONTEXT, err);
            // Surface to Sentry so we get a real signal in production -
            // quit-time data loss is the worst time to lose telemetry, since
            // we can't retry. Per CLAUDE.md §"Error Handling & Sentry".
            void (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
                operation: 'stats:beforeQuitFlush',
            });
        }
    });
    // Record a query event (interactive conversation turn).
    //
    // PR-B 1.5: events are buffered and flushed in a single transaction every
    // 500ms or every 50 events (whichever first). This collapses many
    // per-turn fsyncs into one, on the streaming hot path. The buffered
    // id is generated synchronously and returned - callers don't need to
    // wait for the actual write.
    electron_1.ipcMain.handle('stats:record-query', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordQuery'), async (event) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping query event', LOG_CONTEXT);
            return null;
        }
        // Web Login attribution. Like the History entry, this row is written
        // by the DESKTOP renderer's exit listener even when a browser sent
        // the turn, so `getActingUser()` is undefined here and the account
        // comes from what the spawn noted (web-server/auth/turn-attribution).
        // A call carrying an acting user came over the bridge, and that user
        // wins whatever the payload claims: a browser must not file its turns
        // under another account. Only the desktop's own calls may name one.
        const attributed = (() => {
            const acting = (0, acting_user_1.getActingUser)();
            if (!acting && event.userName)
                return event;
            const username = acting?.username ?? (0, turn_attribution_1.resolveTurnActor)(event.sessionId, event.tabId)?.username;
            return username ? { ...event, userName: username } : event;
        })();
        const db = (0, stats_1.getStatsDB)();
        const id = (0, query_events_buffer_1.enqueueQueryEvent)(db.database, attributed);
        logger_1.logger.debug(`Buffered query event: ${id}`, LOG_CONTEXT, {
            sessionId: event.sessionId,
            agentType: event.agentType,
            source: event.source,
            duration: event.duration,
        });
        // No broadcast here: the flush listener announces the write once the
        // batch is committed (at most QUERY_EVENT_FLUSH_INTERVAL_MS later).
        return id;
    }));
    // Start an Auto Run session (returns ID for later updates)
    electron_1.ipcMain.handle('stats:start-autorun', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('startAutoRun'), async (session) => {
        // Check if stats collection is enabled
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping Auto Run session start', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        const fullSession = {
            ...session,
            duration: 0, // Will be updated when session ends
        };
        const id = db.insertAutoRunSession(fullSession);
        logger_1.logger.info(`Started Auto Run session: ${id}`, LOG_CONTEXT, {
            sessionId: session.sessionId,
            documentPath: session.documentPath,
        });
        broadcastStatsUpdate(safeSend, 'auto_run');
        return id;
    }));
    // End an Auto Run session (update duration and completed count)
    electron_1.ipcMain.handle('stats:end-autorun', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('endAutoRun'), async (id, duration, tasksCompleted, tasksTotal) => {
        const db = (0, stats_1.getStatsDB)();
        // Raises tasks_total to at least tasks_completed, so a looping run
        // cannot report more than 100% done (see finishAutoRunSession).
        const updated = db.finishAutoRunSession(id, duration, tasksCompleted, typeof tasksTotal === 'number' && Number.isFinite(tasksTotal) ? tasksTotal : undefined);
        if (updated) {
            logger_1.logger.info(`Ended Auto Run session: ${id}`, LOG_CONTEXT, {
                duration,
                tasksCompleted,
            });
        }
        else {
            logger_1.logger.warn(`Auto Run session not found: ${id}`, LOG_CONTEXT);
        }
        broadcastStatsUpdate(safeSend, 'auto_run');
        // Cue telemetry - autorun completion is the user's natural quiet
        // window, so we flush the outbox here. Fire-and-forget: a failed
        // flush leaves rows in the outbox for the next attempt and must
        // not delay the IPC return. The submitter checks Encore flags
        // internally; nothing happens if Cue/usageStats are off.
        (0, cue_telemetry_1.flushTelemetry)({ reason: 'autorun' }).catch((error) => {
            void (0, sentry_1.captureException)(error, {
                operation: 'stats:end-autorun.flushTelemetry',
            });
        });
        return updated;
    }));
    // Record an Auto Run task completion
    electron_1.ipcMain.handle('stats:record-task', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordTask'), async (task) => {
        // Check if stats collection is enabled
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping Auto Run task', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        const id = db.insertAutoRunTask(task);
        logger_1.logger.debug(`Recorded Auto Run task: ${id}`, LOG_CONTEXT, {
            autoRunSessionId: task.autoRunSessionId,
            taskIndex: task.taskIndex,
            success: task.success,
        });
        broadcastStatsUpdate(safeSend, 'auto_run');
        return id;
    }));
    // Get query events with time range and optional filters
    electron_1.ipcMain.handle('stats:get-stats', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getStats'), async (range, filters) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getQueryEvents(range, filters);
    }));
    // Get Auto Run sessions within a time range
    electron_1.ipcMain.handle('stats:get-autorun-sessions', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAutoRunSessions'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getAutoRunSessions(range);
    }));
    // Auto Run agent turns per local hour of day over a range, in one grouped
    // query (24 entries, zero-filled).
    electron_1.ipcMain.handle('stats:get-autorun-turns-by-hour', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAutoRunTurnsByHour'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getAutoRunTurnsByHour(range);
    }));
    // Get aggregated stats for dashboard display
    electron_1.ipcMain.handle('stats:get-aggregation', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAggregation'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getAggregatedStats(range);
    }));
    // Interactive vs autonomous (Auto Run + Cue) split for the delegation
    // surfaces. The merge of the two stats systems lives in
    // usage-dashboard-reads.ts so `maestro-cli stats-delegation` reads the same
    // function.
    electron_1.ipcMain.handle('stats:get-delegation-totals', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getDelegationTotals'), async (range = 'all') => (0, usage_dashboard_reads_1.getDelegationTotals)(range)));
    // The same split bucketed by local-time day, for the Activity trend chart.
    // Days with no activity in either system are omitted - the renderer
    // zero-fills so the axis stays calendar-true.
    electron_1.ipcMain.handle('stats:get-delegation-by-day', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getDelegationByDay'), async (range = 'all') => (0, usage_dashboard_reads_1.getDelegationByDay)(range)));
    // Progress of the long transcript scans behind the usage caches (version
    // upgrades and first indexing). Pushed on `stats:indexingUpdate` as it moves;
    // this read is for a surface that mounts mid-scan.
    electron_1.ipcMain.handle('stats:get-indexing-state', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getIndexingState'), async () => {
        return (0, stats_indexing_1.getStatsIndexingState)();
    }));
    // Token & cost usage aggregate for the Cost & Tokens dashboard. Reads each
    // agent's on-disk session storage (not the stats DB), served through a
    // per-session incremental cache. `force` bypasses the in-memory memo.
    electron_1.ipcMain.handle('stats:get-token-usage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getTokenUsage'), async (query = {}, force = false) => {
        return (0, token_usage_accessor_1.getTokenUsageAggregate)(query, force);
    }));
    // Export everything the Usage Dashboard reads for a range. The work lives in
    // usage-export.ts so `maestro-cli stats-export` runs the same function.
    electron_1.ipcMain.handle('stats:export', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('export'), async (range, format, filePath) => (0, usage_export_1.exportUsageData)({
        range,
        format,
        filePath,
        settingsStore: settingsStore ?? { get: () => undefined },
        appVersion: electron_1.app.getVersion(),
    })));
    // Get database size (for UI display)
    electron_1.ipcMain.handle('stats:get-database-size', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getDatabaseSize'), async () => {
        const db = (0, stats_1.getStatsDB)();
        return db.getDatabaseSize();
    }));
    // Record session creation (launched)
    electron_1.ipcMain.handle('stats:record-session-created', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordSessionCreated'), async (event) => {
        // Check if stats collection is enabled
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping session creation', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        // Fire-and-forget analytics: an agent can be created (restored on boot,
        // spawned by the wizard) before the stats DB has finished initializing.
        // Skip that window rather than throwing "Database not initialized", an
        // unactionable error that otherwise crosses the IPC bridge into Sentry.
        // (MAESTRO-2S, same startup race as MAESTRO-SP below.)
        if (!db.isReady()) {
            return null;
        }
        const id = db.recordSessionCreated(event);
        logger_1.logger.debug(`Recorded session created: ${event.sessionId}`, LOG_CONTEXT, {
            agentType: event.agentType,
            projectPath: event.projectPath,
        });
        broadcastStatsUpdate(safeSend, 'session_lifecycle');
        return id;
    }));
    // Record session closure
    electron_1.ipcMain.handle('stats:record-session-closed', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordSessionClosed'), async (sessionId, closedAt) => {
        const db = (0, stats_1.getStatsDB)();
        // Same fire-and-forget startup race as record-session-created: agents torn
        // down during early boot would otherwise throw "Database not initialized".
        // (MAESTRO-2Z)
        if (!db.isReady()) {
            return false;
        }
        const updated = db.recordSessionClosed(sessionId, closedAt);
        if (updated) {
            logger_1.logger.debug(`Recorded session closed: ${sessionId}`, LOG_CONTEXT);
        }
        broadcastStatsUpdate(safeSend, 'session_lifecycle');
        return updated;
    }));
    // Agent Resilience: record a RESOLVED outage (recovered or user-stopped).
    // Called fire-and-forget from the renderer's retryStore at resolution time;
    // live countdowns are never recorded.
    electron_1.ipcMain.handle('stats:record-resilience', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordResilience'), async (event) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping resilience event', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        const id = db.recordResilienceEvent(event);
        broadcastStatsUpdate(safeSend, 'resilience');
        return id;
    }));
    electron_1.ipcMain.handle('stats:get-resilience', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getResilience'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getResilienceEvents(range);
    }));
    // Auto Run wizard: upsert one run row. Called at every milestone of a wizard
    // conversation (opened, exchange, documents written, closed) so a run that
    // is never closed still leaves accurate counts behind.
    electron_1.ipcMain.handle('stats:record-wizard-run', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordWizardRun'), async (run) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping wizard run', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        const id = db.recordWizardRun(run);
        broadcastStatsUpdate(safeSend, 'wizard_runs');
        return id;
    }));
    electron_1.ipcMain.handle('stats:get-wizard-runs', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getWizardRuns'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getWizardRuns(range);
    }));
    // Get session lifecycle events within a time range
    electron_1.ipcMain.handle('stats:get-session-lifecycle', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getSessionLifecycle'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getSessionLifecycleEvents(range);
    }));
    // Record a keyboard shortcut firing. Buckets the event into the local-time
    // day that contains `firedAt`. Idempotent at the call-site level only -
    // every invocation increments the daily counter by 1.
    electron_1.ipcMain.handle('stats:record-shortcut-usage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordShortcutUsage'), async (firedAt, shortcutId) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        // Shortcut usage is fire-and-forget analytics. A shortcut can fire
        // during early startup before the stats DB has finished initializing;
        // skip silently in that window rather than throwing "Database not
        // initialized" - an unactionable error that otherwise propagates
        // across the IPC bridge and into Sentry. (MAESTRO-SP)
        if (!db.isReady()) {
            return null;
        }
        const date = db.incrementShortcutUsage(firedAt, typeof shortcutId === 'string' && shortcutId.length > 0 ? shortcutId : undefined);
        broadcastStatsUpdate(safeSend, 'shortcut_usage');
        return date;
    }));
    // Get per-day shortcut usage counts within a time range
    electron_1.ipcMain.handle('stats:get-shortcut-usage-by-day', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getShortcutUsageByDay'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getShortcutUsageByDay(range);
    }));
    // Get total shortcut firings within a time range (summary card)
    electron_1.ipcMain.handle('stats:get-shortcut-usage-total', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getShortcutUsageTotal'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getShortcutUsageTotal(range);
    }));
    // Firings per shortcut id within a time range, most used first
    electron_1.ipcMain.handle('stats:get-shortcut-usage-by-shortcut', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getShortcutUsageByShortcut'), async (range) => {
        const db = (0, stats_1.getStatsDB)();
        return db.getShortcutUsageByShortcut(range);
    }));
    // Record an image annotation save event
    electron_1.ipcMain.handle('stats:record-image-annotation', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('recordImageAnnotation'), async (createdAt) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore)) {
            logger_1.logger.debug('Stats collection disabled, skipping image annotation', LOG_CONTEXT);
            return null;
        }
        const db = (0, stats_1.getStatsDB)();
        const id = db.insertImageAnnotation(createdAt);
        logger_1.logger.debug(`Recorded image annotation: ${id}`, LOG_CONTEXT);
        broadcastStatsUpdate(safeSend, 'image_annotations');
        return id;
    }));
    // What opening the database had to do to a damaged file (restored from a
    // backup, or started fresh), for the renderer's one-shot warning toast.
    // Null when it opened cleanly or the notice was already shown.
    electron_1.ipcMain.handle('stats:get-initialization-result', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getInitializationResult'), async () => {
        return (0, stats_1.getStatsDB)().getInitializationResult();
    }));
    // Clear the initialization result once the renderer has shown it, so a
    // second window (or a reload) does not repeat the toast.
    electron_1.ipcMain.handle('stats:clear-initialization-result', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('clearInitializationResult'), async () => {
        (0, stats_1.getStatsDB)().clearInitializationResult();
        return true;
    }));
}

// Quota samples arrive in main even while the dashboard is closed. Keep one
// crossing ledger on this machine for all desktop windows and web clients.
function createQuotaReminderMonitor({settingsStore, ledgerStore, notify, now = Date.now}) {
    const hash = require('node:crypto').createHash;
    const day = 86400000;
    const percent = new Intl.NumberFormat('zh-CN', {maximumFractionDigits:1});
    function preference() {
        const setting = settingsStore.get('quotaReminder');
        return setting?.enabled === true && Number.isInteger(setting.threshold) &&
            setting.threshold >= 1 && setting.threshold <= 100 ? setting.threshold : 0;
    }
    function check(provider, account, sampleTime, rows) {
        const threshold = preference();
        const timestamp = now();
        if (!threshold || !Number.isFinite(sampleTime) || sampleTime > timestamp || timestamp-sampleTime >= day) return;
        const ledger = {...ledgerStore.get('lowWindows', {})};
        let changed = false;
        const newlyLow = [];
        for (const [key, previous] of Object.entries(ledger)) {
            if ((previous.reset && previous.reset <= timestamp) || previous.seen < timestamp-30*day) {
                delete ledger[key];
                changed = true;
            }
        }
        for (const {windowKey,label,remaining,reset} of rows) {
            if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100 || (reset && reset <= timestamp)) continue;
            const id = hash('sha256').update(JSON.stringify([provider, account, windowKey])).digest('hex');
            const previous = ledger[id];
            if (previous && sampleTime < previous.seen) continue;
            if (remaining >= threshold) {
                if (previous) { delete ledger[id]; changed = true; }
                continue;
            }
            if (!previous) newlyLow.push({label,remaining});
            if (!previous || previous.reset !== reset || sampleTime-previous.seen >= day) {
                ledger[id] = {reset,seen:sampleTime};
                changed = true;
            }
        }
        if (changed) ledgerStore.set('lowWindows',ledger);
        if (newlyLow.length) {
            const lowest = newlyLow.reduce((a,b)=>a.remaining <= b.remaining ? a : b);
            const extra = newlyLow.length > 1 ? '，共 '+newlyLow.length+' 个窗口低于阈值' : '';
            notify({title:provider+' 剩余额度提醒',
                message:lowest.label+' 剩余 '+percent.format(lowest.remaining)+'%，低于 '+threshold+'%'+extra+'。',color:'red'});
        }
    }
    function codex(snapshot) {
        if (!snapshot || snapshot.authState !== 'authenticated' || !snapshot.codexHomeKey) return;
        const account = process.platform === 'win32' ? snapshot.codexHomeKey.toLowerCase() : snapshot.codexHomeKey;
        const rows = [];
        const add = (windowKey,label,window) => {
            if (!window || !Number.isFinite(window.percent)) return;
            rows.push({windowKey,label,remaining:100-Math.max(0, Math.min(100,window.percent)),
                reset:Date.parse(window.resetsAt)||0});
        };
        add('session','会话窗口',snapshot.session);
        add('weekly','每周窗口',snapshot.weekly);
        for (const limit of snapshot.additionalLimits ?? []) add('limit:'+limit.name,limit.name,limit);
        check('Codex',account,Date.parse(snapshot.sampledAt),rows);
    }
    function antigravity(snapshot, account) {
        if (!snapshot || snapshot.error || snapshot.refreshing) return;
        const rows = [];
        for (const group of snapshot.groups ?? []) {
            for (const bucket of group.buckets) {
                const name = ({weekly:'每周','5h':'5 小时'})[bucket.window] || bucket.name || bucket.window;
                rows.push({windowKey:[group.name,bucket.window,bucket.name],label:group.name+' · '+name,
                    remaining:Number.isFinite(bucket.remaining) ? Number((bucket.remaining*100).toFixed(8)) : null,
                    reset:bucket.resetAt||0});
            }
        }
        check('Antigravity',account||'',snapshot.sampledAt,rows);
    }
    return {codex,antigravity,enabled:preference,clear:()=>ledgerStore.delete('lowWindows')};
}
