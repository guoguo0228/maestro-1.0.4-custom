"use strict";
/**
 * Preload API for stats operations
 *
 * Provides the window.maestro.stats namespace for:
 * - Usage tracking and analytics
 * - Query event recording
 * - Auto Run session tracking
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createStatsApi = createStatsApi;
const electron_1 = require("electron");
/**
 * Creates the Stats API object for preload exposure
 */
function createStatsApi() {
    return {
        // Record a query event (interactive conversation turn)
        recordQuery: (event) => electron_1.ipcRenderer.invoke('stats:record-query', event),
        // Start an Auto Run session (returns session ID)
        startAutoRun: (session) => electron_1.ipcRenderer.invoke('stats:start-autorun', session),
        // End an Auto Run session (update duration and completed count). The
        // optional `tasksTotal` is the run's best checkbox total (a looping run
        // re-checks tasks); main never stores a total below the completed count.
        endAutoRun: (id, duration, tasksCompleted, tasksTotal) => electron_1.ipcRenderer.invoke('stats:end-autorun', id, duration, tasksCompleted, tasksTotal),
        // Record an Auto Run task completion
        recordAutoTask: (task) => electron_1.ipcRenderer.invoke('stats:record-task', task),
        // Get query events with time range and optional filters
        getStats: (range, filters) => electron_1.ipcRenderer.invoke('stats:get-stats', range, filters),
        // Get Auto Run sessions within a time range
        getAutoRunSessions: (range) => electron_1.ipcRenderer.invoke('stats:get-autorun-sessions', range),
        // Auto Run agent turns per local hour of day (24 entries, zero-filled)
        getAutoRunTurnsByHour: (range) => electron_1.ipcRenderer.invoke('stats:get-autorun-turns-by-hour', range),
        // Get aggregated stats for dashboard display
        getAggregation: (range) => electron_1.ipcRenderer.invoke('stats:get-aggregation', range),
        // Interactive vs autonomous (Auto Run + Cue) totals. Merges the stats DB
        // and the Cue DB in the main process; defaults to all retained history,
        // which is what the lifetime delegation score reads.
        getDelegationTotals: (range = 'all') => electron_1.ipcRenderer.invoke('stats:get-delegation-totals', range),
        // The same split bucketed by local-time day. Days with no activity are
        // omitted; the caller zero-fills.
        getDelegationByDay: (range = 'all') => electron_1.ipcRenderer.invoke('stats:get-delegation-by-day', range),
        // Token & cost usage aggregate (Cost & Tokens tab). Reads agent session
        // storage; `force` bypasses the accessor's in-memory memo for a refresh.
        getAntigravityQuota:(force=false)=>electron_1.ipcRenderer.invoke("stats:get-antigravity-quota",force==="cached"?"cached":force===true),
    onAntigravityQuota:callback=>{
        const listener=(_event,snapshot)=>callback(snapshot);
        electron_1.ipcRenderer.on("stats:antigravity-quota",listener);
        return ()=>electron_1.ipcRenderer.removeListener("stats:antigravity-quota",listener);
    },getTokenUsage: (query = {}, force = false) => electron_1.ipcRenderer.invoke('stats:get-token-usage', query, force),
        // Export every stats table for a range to `filePath`: one JSON file, or a
        // zip with one CSV per table. Main writes the file.
        exportUsage: (range, format, filePath) => electron_1.ipcRenderer.invoke('stats:export', range, format, filePath),
        // Progress of the long transcript scans behind the usage caches (a version
        // upgrade or a first index). `getIndexingState` reads it once; the
        // subscription follows it.
        getIndexingState: () => electron_1.ipcRenderer.invoke('stats:get-indexing-state'),
        onIndexingUpdate: (callback) => {
            const handler = (_event, state) => callback(state);
            electron_1.ipcRenderer.on('stats:indexingUpdate', handler);
            return () => electron_1.ipcRenderer.removeListener('stats:indexingUpdate', handler);
        },
        // Subscribe to stats updates (for real-time dashboard refresh)
        // The event names the table that changed (undefined when unknown), so a
        // panel can skip refetches for tables it does not read.
        onStatsUpdate: (callback) => {
            const handler = (_event, table) => callback(table);
            electron_1.ipcRenderer.on('stats:updated', handler);
            return () => electron_1.ipcRenderer.removeListener('stats:updated', handler);
        },
        // Get database size in bytes
        getDatabaseSize: () => electron_1.ipcRenderer.invoke('stats:get-database-size'),
        // Record a keyboard shortcut firing. The main process buckets `firedAt`
        // into a local-time day and increments that day's counter. Resolves to
        // the YYYY-MM-DD bucket, or null when stats collection is disabled.
        // `shortcutId` also bumps that shortcut's own counter (Most used shortcuts).
        recordShortcutUsage: (firedAt, shortcutId) => electron_1.ipcRenderer.invoke('stats:record-shortcut-usage', firedAt, shortcutId),
        // Get per-day shortcut usage counts within a time range. Days with no
        // activity are omitted; the renderer is responsible for zero-filling.
        getShortcutUsageByDay: (range) => electron_1.ipcRenderer.invoke('stats:get-shortcut-usage-by-day', range),
        // Get the total number of shortcut firings in a time range
        getShortcutUsageTotal: (range) => electron_1.ipcRenderer.invoke('stats:get-shortcut-usage-total', range),
        // Firings per shortcut id within a time range, most used first
        getShortcutUsageByShortcut: (range) => electron_1.ipcRenderer.invoke('stats:get-shortcut-usage-by-shortcut', range),
        // Record an image annotation save event
        recordImageAnnotation: (createdAt) => electron_1.ipcRenderer.invoke('stats:record-image-annotation', createdAt),
        // Record a resolved Agent Resilience outage
        recordResilience: (event) => electron_1.ipcRenderer.invoke('stats:record-resilience', event),
        getResilience: (range) => electron_1.ipcRenderer.invoke('stats:get-resilience', range),
        // Upsert one Auto Run wizard run (idempotent on run.id) - called at each
        // milestone of a wizard conversation, not just at the end.
        recordWizardRun: (run) => electron_1.ipcRenderer.invoke('stats:record-wizard-run', run),
        getWizardRuns: (range) => electron_1.ipcRenderer.invoke('stats:get-wizard-runs', range),
        recordSessionCreated: (event) => electron_1.ipcRenderer.invoke('stats:record-session-created', event),
        // Record session closure (for lifecycle tracking)
        recordSessionClosed: (sessionId, closedAt) => electron_1.ipcRenderer.invoke('stats:record-session-closed', sessionId, closedAt),
        // Get session lifecycle events within a time range
        getSessionLifecycle: (range) => electron_1.ipcRenderer.invoke('stats:get-session-lifecycle', range),
        // Get initialization result (for showing database reset notification).
        // Non-null only when opening the database had to replace a damaged file.
        getInitializationResult: () => electron_1.ipcRenderer.invoke('stats:get-initialization-result'),
        // Clear initialization result (after user has acknowledged the notification)
        clearInitializationResult: () => electron_1.ipcRenderer.invoke('stats:clear-initialization-result'),
    };
}
