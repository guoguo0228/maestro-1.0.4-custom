"use strict";
/**
 * Cue IPC Handlers
 *
 * Provides IPC handlers for the Maestro Cue event-driven automation system:
 * - Engine runtime controls (enable/disable, stop runs)
 * - Status and activity log queries
 * - YAML configuration management (read, write, validate)
 *
 * This module is a thin transport layer: business logic and filesystem I/O
 * live in domain modules (cue-engine, cue-config-repository,
 * pipeline-layout-store). Each handler should be a 1-line delegation.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerCueHandlers = registerCueHandlers;
const electron_1 = require("electron");
const path = __importStar(require("path"));
const yaml = __importStar(require("js-yaml"));
const ipcHandler_1 = require("../../utils/ipcHandler");
const cue_yaml_loader_1 = require("../../cue/cue-yaml-loader");
const cueDebug_1 = require("../../../shared/cueDebug");
const cue_config_repository_1 = require("../../cue/config/cue-config-repository");
const cue_active_state_1 = require("../../cue/cue-active-state");
const cue_scheduled_tasks_1 = require("../../cue/cue-scheduled-tasks");
const stores_1 = require("../../stores");
const pipeline_layout_store_1 = require("../../cue/pipeline-layout-store");
const cue_pipeline_rename_1 = require("../../cue/cue-pipeline-rename");
const sentry_1 = require("../../utils/sentry");
const LOG_CONTEXT = '[Cue]';
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Every agent, in the shape the scheduled-task module wants. Read straight
 * from the sessions store rather than from `CueEngine.getStatus()`: creating a
 * task must work for an agent that has no cue.yaml yet, and `getStatus()` only
 * knows about agents that already have one.
 */
function readTaskAgents() {
    const stored = (0, stores_1.getSessionsStore)().get('sessions', []);
    return stored
        .filter((session) => session.toolType !== 'terminal')
        .map((session) => ({
        id: session.id,
        name: session.name,
        projectRoot: session.projectRoot || session.cwd || '',
    }))
        .filter((agent) => agent.projectRoot.length > 0);
}
/**
 * Register all Cue IPC handlers.
 *
 * These handlers provide:
 * - Engine status and activity log queries
 * - Runtime engine controls (enable/disable)
 * - Run management (stop individual or all)
 * - YAML configuration management
 */
function registerCueHandlers(deps) {
    const { getCueEngine } = deps;
    const requireEngine = () => {
        const engine = getCueEngine();
        if (!engine) {
            throw new Error('Cue engine not initialized');
        }
        return engine;
    };
    // Get global Cue settings (merged from engine state)
    electron_1.ipcMain.handle('cue:getSettings', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getSettings'), async () => {
        return requireEngine().getSettings();
    }));
    // Persist global Cue settings to every known cue.yaml on disk + refresh
    // engine in-memory state. Used by Settings → Encore Features → Maestro Cue.
    electron_1.ipcMain.handle('cue:saveSettings', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('saveSettings'), async (options) => {
        return requireEngine().saveSettings(options.settings);
    }));
    // Get status of all Cue-enabled sessions
    electron_1.ipcMain.handle('cue:getStatus', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getStatus'), async () => {
        return requireEngine().getStatus();
    }));
    // Get currently active Cue runs
    electron_1.ipcMain.handle('cue:getActiveRuns', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getActiveRuns'), async () => {
        return requireEngine().getActiveRuns();
    }));
    // Snapshot the in-flight stdout/stderr for an active Cue run. Returns null
    // when the runId isn't currently active. Powers the dashboard's
    // expand-active-run-row "live logs" UX (renderer polls this while expanded).
    electron_1.ipcMain.handle('cue:getRunLiveOutput', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getRunLiveOutput'), async (options) => {
        return requireEngine().getRunLiveOutput(options.runId);
    }));
    // Get activity log (recent completed/failed runs)
    electron_1.ipcMain.handle('cue:getActivityLog', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getActivityLog'), async (options) => {
        return requireEngine().getActivityLog(options?.limit);
    }));
    // Get lifetime count of Cue events (dashboard stats card)
    electron_1.ipcMain.handle('cue:getEventCount', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getEventCount'), async () => {
        return requireEngine().getEventCount();
    }));
    // Enable the Cue engine (runtime control)
    electron_1.ipcMain.handle('cue:enable', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('enable'), async () => {
        requireEngine().start('system-boot');
    }));
    // Disable the Cue engine (runtime control)
    electron_1.ipcMain.handle('cue:disable', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('disable'), async () => {
        requireEngine().stop();
    }));
    // Visibility-aware pause: the renderer flips this on visibilitychange so
    // scanners (file-watcher / task-scanner / github-poller) stop doing
    // expensive background work while the app is hidden. Different from
    // enable/disable, which fully starts/stops the engine - setActive only
    // gates the per-tick work and does not tear down state.
    electron_1.ipcMain.handle('cue:setActive', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setActive'), async (active) => {
        // Strict type check rather than Boolean(active) coercion. Coercion
        // would silently accept truthy strings / numbers / objects from a
        // misbehaving caller, hiding the bug. withIpcErrorLogging surfaces
        // thrown TypeErrors to Sentry so we get a real signal.
        if (typeof active !== 'boolean') {
            throw new TypeError(`cue:setActive expected boolean, got ${typeof active} (${String(active)})`);
        }
        (0, cue_active_state_1.setCueActive)(active);
    }));
    // Stop a specific running Cue execution
    electron_1.ipcMain.handle('cue:stopRun', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('stopRun'), async (options) => {
        return requireEngine().stopRun(options.runId);
    }));
    // Stop all running Cue executions
    electron_1.ipcMain.handle('cue:stopAll', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('stopAll'), async () => {
        requireEngine().stopAll();
    }));
    // Manually trigger a subscription by name (Run Now)
    electron_1.ipcMain.handle('cue:triggerSubscription', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('triggerSubscription'), async (options) => {
        return requireEngine().triggerSubscription(options.subscriptionName, options.prompt, options.sourceAgentId);
    }));
    // Get queue status per session
    electron_1.ipcMain.handle('cue:getQueueStatus', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getQueueStatus'), async () => {
        const queueMap = requireEngine().getQueueStatus();
        const result = {};
        for (const [sessionId, count] of queueMap) {
            result[sessionId] = count;
        }
        return result;
    }));
    // Get engine metrics snapshot (runsStarted, eventsDropped, etc.)
    electron_1.ipcMain.handle('cue:getMetrics', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getMetrics'), async () => {
        return requireEngine().getMetrics();
    }));
    // Get fan-in health - stalled trackers > 50% timeout (empty = healthy).
    electron_1.ipcMain.handle('cue:getFanInHealth', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getFanInHealth'), async () => {
        return requireEngine().getFanInHealth();
    }));
    // Refresh a session's Cue configuration
    electron_1.ipcMain.handle('cue:refreshSession', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('refreshSession'), async (options) => {
        requireEngine().refreshSession(options.sessionId, options.projectRoot);
    }));
    // Remove a session from Cue tracking
    electron_1.ipcMain.handle('cue:removeSession', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('removeSession'), async (options) => {
        requireEngine().removeSession(options.sessionId);
    }));
    // Get all sessions with their subscriptions (for graph visualization)
    electron_1.ipcMain.handle('cue:getGraphData', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGraphData'), async () => {
        return requireEngine().getGraphData();
    }));
    // ── Scheduled Tasks ──────────────────────────────────────────────────────
    // The clock-driven slice of Cue (time.once / time.scheduled / time.heartbeat),
    // surfaced by the Cue modal's Scheduled Tasks tab. Filesystem work and
    // validation live in `cue-scheduled-tasks.ts`, shared byte-for-byte with
    // `maestro-cli cue schedule` so both surfaces write identical YAML.
    electron_1.ipcMain.handle('cue:listScheduledTasks', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('listScheduledTasks'), async () => {
        return (0, cue_scheduled_tasks_1.collectScheduledTasks)(readTaskAgents());
    }));
    electron_1.ipcMain.handle('cue:createScheduledTask', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('createScheduledTask'), async (options) => {
        const agent = readTaskAgents().find((entry) => entry.id === options.input.agentId);
        if (!agent)
            throw new Error(`Agent ${options.input.agentId} not found`);
        const { names } = (0, cue_scheduled_tasks_1.createScheduledTask)(agent, options.input);
        return { names };
    }));
    electron_1.ipcMain.handle('cue:updateScheduledTask', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('updateScheduledTask'), async (options) => {
        return (0, cue_scheduled_tasks_1.updateScheduledTask)(options.projectRoot, options.name, options.patch);
    }));
    electron_1.ipcMain.handle('cue:cancelScheduledTask', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('cancelScheduledTask'), async (options) => {
        return (0, cue_scheduled_tasks_1.cancelScheduledTask)(options.projectRoot, options.name);
    }));
    // Read raw YAML content from a session's cue config (checks .maestro/cue.yaml then legacy)
    electron_1.ipcMain.handle('cue:readYaml', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('readYaml'), async (options) => {
        const file = (0, cue_config_repository_1.readCueConfigFile)(options.projectRoot);
        return file ? file.raw : null;
    }));
    // Write YAML content to .maestro/cue.yaml (canonical path, creates .maestro/ if needed)
    // Optionally writes external prompt files alongside the YAML.
    electron_1.ipcMain.handle('cue:writeYaml', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('writeYaml'), async (options) => {
        (0, cueDebug_1.cueDebugLog)('main:writeYaml:received', {
            projectRoot: options.projectRoot,
            yamlBytes: options.content.length,
            promptFileCount: Object.keys(options.promptFiles ?? {}).length,
        });
        // Snapshot what's already on disk BEFORE writing so we can tell the
        // caller whether this save actually changed anything. A pipeline-
        // editor save that only moved nodes (layout) emits byte-identical
        // YAML and prompt files; in that case we skip the rewrites entirely
        // (no mtime bump → the cue.yaml/prompt watchers don't fire a reload)
        // and report `changed: false` so the renderer skips the engine
        // refresh that would otherwise re-arm triggers and re-execute the
        // pipeline.
        let existingYaml = null;
        try {
            existingYaml = (0, cue_config_repository_1.readCueConfigFile)(options.projectRoot)?.raw ?? null;
        }
        catch {
            // Existing file unreadable for some reason → assume changed so the
            // write proceeds and the engine refreshes (conservative default).
            existingYaml = null;
        }
        const yamlChanged = existingYaml !== options.content;
        let promptsChanged = false;
        const keepPaths = new Set();
        if (options.promptFiles) {
            const promptsBase = path.resolve(options.projectRoot, '.maestro/prompts');
            for (const [relativePath, content] of Object.entries(options.promptFiles)) {
                // Reject obviously malformed keys before path.resolve - empty
                // strings would resolve to the project root itself, and
                // pre-normalized `..` segments make the containment check
                // harder to reason about even though resolve normalizes them.
                if (typeof relativePath !== 'string' || relativePath.length === 0) {
                    throw new Error('cue:writeYaml: promptFiles key must be a non-empty string');
                }
                if (path.isAbsolute(relativePath)) {
                    throw new Error(`cue:writeYaml: promptFiles key must be a relative path, got "${relativePath}"`);
                }
                // Normalize backslashes to forward-slashes BEFORE path.resolve on
                // non-Windows. A Windows-authored YAML shipping with a key like
                // `prompts\sub.md` would otherwise create a literal file called
                // `prompts\sub.md` on macOS/Linux, silently orphaning the real
                // prompts/ directory next save.
                const normalizedKey = path.sep === '/' ? relativePath.replace(/\\/g, '/') : relativePath;
                // Reject both '..' (escapes the prompts dir) and '.' (harmless
                // but ambiguous - `foo/.` and `foo` refer to the same file,
                // so accepting both breaks the keep-set invariant that
                // distinct keys map to distinct files on disk).
                if (normalizedKey.split(/[/\\]/).some((segment) => segment === '..' || segment === '.')) {
                    throw new Error(`cue:writeYaml: promptFiles key "${relativePath}" contains "." or ".." segment`);
                }
                const target = path.resolve(options.projectRoot, normalizedKey);
                // Must resolve strictly INSIDE .maestro/prompts/. The earlier
                // check allowed `target === promptsBase` which would attempt
                // to write to the directory path itself.
                if (!target.startsWith(promptsBase + path.sep)) {
                    throw new Error(`cue:writeYaml: promptFiles key "${relativePath}" resolves outside the .maestro/prompts directory`);
                }
                // Must be a .md file. pruneOrphanedPromptFiles only deletes
                // .md files, so accepting other extensions here would let
                // non-markdown junk accumulate forever (it's never on the
                // prune keep-set's enforcement path).
                if (path.extname(target).toLowerCase() !== '.md') {
                    throw new Error(`cue:writeYaml: promptFiles key "${relativePath}" must end with .md`);
                }
                // Skip the write when the prompt file already holds identical
                // content - avoids an mtime bump that would wake the prompt
                // watcher and trigger a needless reload/re-execution.
                if ((0, cue_config_repository_1.readCuePromptFile)(options.projectRoot, normalizedKey) !== content) {
                    (0, cue_config_repository_1.writeCuePromptFile)(options.projectRoot, normalizedKey, content);
                    promptsChanged = true;
                }
                keepPaths.add(normalizedKey);
            }
        }
        // Parse the YAML ONCE up front and reuse the result for the prune
        // keep-set, validation, and debug logging below. Parsing is
        // synchronous and blocks the main process, so the historical
        // triple-parse added avoidable latency to every save. Deriving the
        // keep-set up front also means a parse failure becomes a hard skip
        // on pruning instead of a partial keep-set that could mass-delete
        // prompt files referenced only inside options.content (and not
        // duplicated in options.promptFiles).
        let parseSucceeded = true;
        let parsed;
        try {
            parsed = yaml.load(options.content);
            const subs = parsed?.subscriptions;
            if (Array.isArray(subs)) {
                for (const sub of subs) {
                    if (!sub || typeof sub !== 'object')
                        continue;
                    const rec = sub;
                    const pf = rec.prompt_file;
                    const opf = rec.output_prompt_file;
                    if (typeof pf === 'string' && pf.length > 0 && !path.isAbsolute(pf)) {
                        keepPaths.add(pf);
                    }
                    if (typeof opf === 'string' && opf.length > 0 && !path.isAbsolute(opf)) {
                        keepPaths.add(opf);
                    }
                    // `fan_out_prompt_files` is a positional array of per-agent
                    // prompt files. Each entry must survive the prune or the
                    // next save would re-create it unnecessarily.
                    const fopf = rec.fan_out_prompt_files;
                    if (Array.isArray(fopf)) {
                        for (const entry of fopf) {
                            if (typeof entry === 'string' && entry.length > 0 && !path.isAbsolute(entry)) {
                                keepPaths.add(entry);
                            }
                        }
                    }
                }
            }
        }
        catch (parseErr) {
            parseSucceeded = false;
            (0, sentry_1.captureException)(parseErr, {
                operation: 'cue:writeYaml.parseForPrune',
                projectRoot: options.projectRoot,
            });
        }
        // Only rewrite cue.yaml when its content actually changed. Writing
        // identical bytes still bumps mtime and wakes the config watcher,
        // which refreshes the session and re-arms its triggers.
        if (yamlChanged) {
            (0, cue_config_repository_1.writeCueConfigFile)(options.projectRoot, options.content);
        }
        try {
            const validation = (0, cue_yaml_loader_1.validateCueConfig)(parsed);
            const subs = Array.isArray(parsed?.subscriptions) ? parsed.subscriptions : [];
            (0, cueDebug_1.cueDebugLog)('main:writeYaml:parsed', {
                projectRoot: options.projectRoot,
                parseSucceeded,
                validation,
                subscriptionCount: subs.length,
                subscriptions: subs.map((s) => {
                    const r = s;
                    return {
                        name: r.name,
                        event: r.event,
                        enabled: r.enabled,
                        agent_id: r.agent_id,
                        source_session: r.source_session,
                        fan_out: r.fan_out,
                        forward_output_from: r.forward_output_from,
                    };
                }),
                settings: parsed?.settings ?? null,
            });
        }
        catch (err) {
            (0, cueDebug_1.cueDebugLog)('main:writeYaml:parsed:error', {
                projectRoot: options.projectRoot,
                message: err instanceof Error ? err.message : String(err),
            });
        }
        // Only prune when we have an authoritative keep-set. If the YAML
        // failed to parse, the keep-set may be missing prompt files the
        // YAML actually references - running prune anyway risks
        // mass-deleting files we'd lose forever. The next successful save
        // (with valid YAML) will catch up.
        let prunedCount = 0;
        if (parseSucceeded) {
            prunedCount = (0, cue_config_repository_1.pruneOrphanedPromptFiles)(options.projectRoot, keepPaths).length;
            // If the user saved an empty pipeline state (no prompts left)
            // collapse `.maestro/prompts/` too so the on-disk footprint
            // matches the empty UI. Non-empty dirs are left alone.
            if (keepPaths.size === 0) {
                (0, cue_config_repository_1.removeEmptyPromptsDir)(options.projectRoot);
            }
        }
        // `changed` drives whether the renderer refreshes the affected
        // session(s). Deleting an orphaned prompt is itself a content change
        // (a downstream agent's prompt_file vanished), so a prune counts.
        return { changed: yamlChanged || promptsChanged || prunedCount > 0 };
    }));
    // Delete a session's cue.yaml config file. Also prunes every `.md` file
    // under `.maestro/prompts/` (keep-set is empty since there are no
    // subscriptions left to reference any prompt) and removes the prompts
    // directory if it ends up empty. Without this, "Remove Cue configuration"
    // left orphaned prompt files behind and the `.maestro` footprint never
    // shrank.
    electron_1.ipcMain.handle('cue:deleteYaml', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('deleteYaml'), async (options) => {
        const deleted = (0, cue_config_repository_1.deleteCueConfigFile)(options.projectRoot);
        // Run prompt cleanup regardless of whether the yaml file was
        // present - if the user deleted cue.yaml by hand and then
        // invokes this, we still want orphaned prompts cleaned up.
        (0, cue_config_repository_1.pruneOrphanedPromptFiles)(options.projectRoot, []);
        (0, cue_config_repository_1.removeEmptyPromptsDir)(options.projectRoot);
        // Collapse .maestro/ itself if nothing else lives there.
        (0, cue_config_repository_1.removeEmptyMaestroDir)(options.projectRoot);
        return deleted;
    }));
    // Rename a pipeline in place, across every cue.yaml it spans.
    //
    // The roots are enumerated here rather than taken from the caller: a
    // cross-agent pipeline is physically N files at N project roots, and the
    // engine is the only side that knows the full set. A caller passing "the
    // root of the agent I clicked" would silently rename half a pipeline.
    electron_1.ipcMain.handle('cue:renamePipeline', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('renamePipeline'), async (options) => {
        const roots = requireEngine()
            .getStatus()
            .map((s) => s.projectRoot)
            .filter((root) => typeof root === 'string' && root.length > 0);
        return (0, cue_pipeline_rename_1.renamePipelineOnDisk)(roots, options.oldName, options.newName);
    }));
    // Validate YAML content as a Cue configuration
    electron_1.ipcMain.handle('cue:validateYaml', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('validateYaml'), async (options) => {
        try {
            const parsed = yaml.load(options.content);
            return (0, cue_yaml_loader_1.validateCueConfig)(parsed);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { valid: false, errors: [`YAML parse error: ${message}`] };
        }
    }));
    // Save pipeline layout (node positions, viewport, selected pipeline)
    electron_1.ipcMain.handle('cue:savePipelineLayout', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('savePipelineLayout'), async (options) => {
        (0, pipeline_layout_store_1.savePipelineLayout)(options.layout);
    }));
    // Load saved pipeline layout
    electron_1.ipcMain.handle('cue:loadPipelineLayout', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('loadPipelineLayout'), async () => {
        return (0, pipeline_layout_store_1.loadPipelineLayout)();
    }));
}
