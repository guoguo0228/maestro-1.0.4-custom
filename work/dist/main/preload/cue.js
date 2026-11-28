"use strict";
/**
 * Preload API for Cue operations
 *
 * Provides the window.maestro.cue namespace for:
 * - Engine status and activity log queries
 * - Runtime engine controls (enable/disable)
 * - Run management (stop individual or all)
 * - YAML configuration management (read, write, validate)
 * - Scheduled Tasks (list / create / edit / cancel time-driven subscriptions)
 * - Real-time activity updates via event listener
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueApi = createCueApi;
const electron_1 = require("electron");
/**
 * Creates the Cue API object for preload exposure
 */
function createCueApi() {
    return {
        // Get global Cue settings (timeout, concurrency, queue)
        getSettings: () => electron_1.ipcRenderer.invoke('cue:getSettings'),
        // Persist global Cue settings to every known cue.yaml on disk +
        // refresh engine in-memory state. Returns the list of project roots
        // that were actually written so callers can detect the "no sessions
        // registered" case and warn the user.
        saveSettings: (settings) => electron_1.ipcRenderer.invoke('cue:saveSettings', { settings }),
        // Get status of all Cue-enabled sessions
        getStatus: () => electron_1.ipcRenderer.invoke('cue:getStatus'),
        // Get all sessions with their subscriptions (for graph visualization)
        getGraphData: () => electron_1.ipcRenderer.invoke('cue:getGraphData'),
        // Get currently active Cue runs
        getActiveRuns: () => electron_1.ipcRenderer.invoke('cue:getActiveRuns'),
        // Snapshot the in-flight stdout/stderr for an active Cue run (live logs).
        // Returns null when the runId isn't currently active.
        getRunLiveOutput: (runId) => electron_1.ipcRenderer.invoke('cue:getRunLiveOutput', { runId }),
        // Get activity log (recent completed/failed runs)
        getActivityLog: (limit) => electron_1.ipcRenderer.invoke('cue:getActivityLog', { limit }),
        // Lifetime count of Cue events (dashboard stats)
        getEventCount: () => electron_1.ipcRenderer.invoke('cue:getEventCount'),
        // Enable the Cue engine (runtime control)
        enable: () => electron_1.ipcRenderer.invoke('cue:enable'),
        // Disable the Cue engine (runtime control)
        disable: () => electron_1.ipcRenderer.invoke('cue:disable'),
        // Visibility-aware pause - the renderer flips this on visibilitychange
        // so the scanner subsystem skips expensive background work while the
        // app is hidden. Idempotent.
        setActive: (active) => electron_1.ipcRenderer.invoke('cue:setActive', active),
        // Stop a specific running Cue execution
        stopRun: (runId) => electron_1.ipcRenderer.invoke('cue:stopRun', { runId }),
        // Stop all running Cue executions
        stopAll: () => electron_1.ipcRenderer.invoke('cue:stopAll'),
        // Manually trigger a subscription by name (Run Now), with optional prompt override
        triggerSubscription: (subscriptionName, prompt, sourceAgentId) => electron_1.ipcRenderer.invoke('cue:triggerSubscription', { subscriptionName, prompt, sourceAgentId }),
        // Get queue status per session
        getQueueStatus: () => electron_1.ipcRenderer.invoke('cue:getQueueStatus'),
        // Get engine metrics snapshot (runsStarted, eventsDropped, etc.)
        getMetrics: () => electron_1.ipcRenderer.invoke('cue:getMetrics'),
        // Get stalled fan-in subscriptions (> 50% timeout). Empty = healthy.
        getFanInHealth: () => electron_1.ipcRenderer.invoke('cue:getFanInHealth'),
        // Refresh a session's Cue configuration
        refreshSession: (sessionId, projectRoot) => electron_1.ipcRenderer.invoke('cue:refreshSession', { sessionId, projectRoot }),
        // Remove a session from Cue tracking
        removeSession: (sessionId) => electron_1.ipcRenderer.invoke('cue:removeSession', { sessionId }),
        // ── Scheduled Tasks (time.once / time.scheduled / time.heartbeat) ──
        // Same on-disk representation as `maestro-cli cue schedule`.
        listScheduledTasks: () => electron_1.ipcRenderer.invoke('cue:listScheduledTasks'),
        createScheduledTask: (input) => electron_1.ipcRenderer.invoke('cue:createScheduledTask', { input }),
        updateScheduledTask: (projectRoot, name, patch) => electron_1.ipcRenderer.invoke('cue:updateScheduledTask', { projectRoot, name, patch }),
        cancelScheduledTask: (projectRoot, name) => electron_1.ipcRenderer.invoke('cue:cancelScheduledTask', { projectRoot, name }),
        // Read raw YAML content from a session's maestro-cue.yaml
        readYaml: (projectRoot) => electron_1.ipcRenderer.invoke('cue:readYaml', { projectRoot }),
        // Write YAML content to a session's maestro-cue.yaml (with optional external prompt files)
        writeYaml: (projectRoot, content, promptFiles) => electron_1.ipcRenderer.invoke('cue:writeYaml', { projectRoot, content, promptFiles }),
        // Delete a session's cue.yaml config file
        deleteYaml: (projectRoot) => electron_1.ipcRenderer.invoke('cue:deleteYaml', { projectRoot }),
        // Rename a pipeline across every cue.yaml it spans
        renamePipeline: (oldName, newName) => electron_1.ipcRenderer.invoke('cue:renamePipeline', { oldName, newName }),
        // Validate YAML content as a Cue configuration
        validateYaml: (content) => electron_1.ipcRenderer.invoke('cue:validateYaml', { content }),
        // Save pipeline layout (node positions, viewport, pipeline selection)
        savePipelineLayout: (layout) => electron_1.ipcRenderer.invoke('cue:savePipelineLayout', { layout }),
        // Load saved pipeline layout
        loadPipelineLayout: () => electron_1.ipcRenderer.invoke('cue:loadPipelineLayout'),
        // Listen for real-time activity updates from the main process. Payload
        // is a typed CueLogPayload discriminated union - narrow on `data.type`
        // to handle specific events (queueOverflow, runFinished, ...).
        onActivityUpdate: (callback) => {
            const handler = (_e, data) => callback(data);
            electron_1.ipcRenderer.on('cue:activityUpdate', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('cue:activityUpdate', handler);
            };
        },
    };
}
