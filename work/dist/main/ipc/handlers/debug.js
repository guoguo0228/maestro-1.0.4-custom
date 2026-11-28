"use strict";
/**
 * Debug Package IPC Handlers
 *
 * Provides IPC handlers for generating debug/support packages.
 * These packages contain sanitized diagnostic information for bug analysis.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDebugHandlers = registerDebugHandlers;
const electron_1 = require("electron");
const child_process_1 = require("child_process");
const util_1 = require("util");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const safe_send_1 = require("../../utils/safe-send");
const debug_package_1 = require("../../debug-package");
const profiling_1 = require("../../profiling");
const execFileAsync = (0, util_1.promisify)(child_process_1.execFile);
const LOG_CONTEXT = '[DebugPackage]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Register all Debug Package-related IPC handlers.
 *
 * These handlers provide:
 * - Generate debug package with user-selected save location
 * - Preview what will be included in the package
 */
function registerDebugHandlers(deps) {
    const { getMainWindow, getAgentDetector, getProcessManager, getWebServer, settingsStore, sessionsStore, groupsStore, bootstrapStore, } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    // Generate debug package with user-selected save location
    electron_1.ipcMain.handle('debug:createPackage', (0, ipcHandler_1.createIpcHandler)(handlerOpts('createPackage'), async (options) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('No main window available');
        }
        // Generate a default filename with timestamp
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const defaultFilename = `maestro-debug-${timestamp}.zip`;
        // Show save dialog
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
            title: 'Save Debug Package',
            defaultPath: path_1.default.join(electron_1.app.getPath('desktop'), defaultFilename),
            filters: [{ name: 'Zip Files', extensions: ['zip'] }],
        });
        if (result.canceled || !result.filePath) {
            return {
                path: null,
                filesIncluded: [],
                totalSizeBytes: 0,
                cancelled: true,
            };
        }
        const outputDir = path_1.default.dirname(result.filePath);
        // Create dependencies object for the debug package generator
        const debugDeps = {
            getAgentDetector,
            getProcessManager,
            getWebServer,
            settingsStore,
            sessionsStore,
            groupsStore,
            bootstrapStore,
        };
        const packageResult = await (0, debug_package_1.generateDebugPackage)(outputDir, debugDeps, options);
        if (!packageResult.success) {
            throw new Error(packageResult.error || 'Failed to generate debug package');
        }
        logger_1.logger.info(`Debug package created: ${packageResult.path}`, LOG_CONTEXT);
        return {
            path: packageResult.path,
            filesIncluded: packageResult.filesIncluded,
            totalSizeBytes: packageResult.totalSizeBytes,
            cancelled: false,
        };
    }));
    // Preview what will be included (for UI)
    electron_1.ipcMain.handle('debug:previewPackage', (0, ipcHandler_1.createIpcHandler)(handlerOpts('previewPackage', false), async () => {
        const preview = (0, debug_package_1.previewDebugPackage)();
        return preview;
    }));
    // Snapshot of runtime memory / process info for the Debug: View Application Stats modal
    electron_1.ipcMain.handle('debug:getAppStats', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getAppStats', false), async () => {
        const mainMemory = process.memoryUsage();
        const electronProcesses = electron_1.app.getAppMetrics().map((m) => ({
            pid: m.pid,
            type: m.type,
            name: m.name,
            serviceName: m.serviceName,
            cpuPercent: m.cpu?.percentCPUUsage,
            // memory.workingSetSize is in KB on Electron
            workingSetBytes: typeof m.memory?.workingSetSize === 'number' ? m.memory.workingSetSize * 1024 : undefined,
            peakWorkingSetBytes: typeof m.memory?.peakWorkingSetSize === 'number'
                ? m.memory.peakWorkingSetSize * 1024
                : undefined,
        }));
        // Collect spawned agent/PTY PIDs so we can attribute memory to them
        const processManager = getProcessManager();
        const managedProcesses = processManager
            ? processManager.getAll().map((p) => ({
                sessionId: p.sessionId,
                toolType: p.toolType,
                pid: p.pid,
                isTerminal: p.isTerminal,
                isBatchMode: p.isBatchMode || false,
                startTime: p.startTime,
            }))
            : [];
        // Try to attach RSS for each managed PID using `ps` on macOS/Linux.
        // Windows: leave rssBytes undefined (would require wmic/tasklist - not worth the dependency).
        const memoryByPid = new Map();
        if (process.platform !== 'win32' && managedProcesses.length > 0) {
            const pids = managedProcesses.map((p) => p.pid).filter((pid) => !!pid);
            if (pids.length > 0) {
                try {
                    const { stdout } = await execFileAsync('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')]);
                    for (const line of stdout.split('\n')) {
                        const trimmed = line.trim();
                        if (!trimmed)
                            continue;
                        const [pidStr, rssStr] = trimmed.split(/\s+/);
                        const pid = Number(pidStr);
                        const rssKb = Number(rssStr);
                        if (Number.isFinite(pid) && Number.isFinite(rssKb)) {
                            memoryByPid.set(pid, rssKb * 1024);
                        }
                    }
                }
                catch (err) {
                    logger_1.logger.debug(`${LOG_CONTEXT} ps lookup failed`, undefined, err);
                }
            }
        }
        const managedWithMemory = managedProcesses.map((p) => ({
            ...p,
            rssBytes: p.pid ? memoryByPid.get(p.pid) : undefined,
        }));
        return {
            timestamp: Date.now(),
            platform: process.platform,
            main: {
                rss: mainMemory.rss,
                heapTotal: mainMemory.heapTotal,
                heapUsed: mainMemory.heapUsed,
                external: mainMemory.external,
                arrayBuffers: mainMemory.arrayBuffers,
            },
            electronProcesses,
            managedProcesses: managedWithMemory,
        };
    }));
    // --- Performance profiling (Chromium contentTracing) ---------------------
    // Off by default with zero steady-state cost: Chromium's trace points are
    // dormant until a recording enables their category.
    const profilingStatusPayload = () => {
        const s = (0, profiling_1.getProfilingStatus)();
        return {
            active: s.active,
            startedAt: s.startedAt,
            elapsedMs: s.elapsedMs,
            categories: s.categories,
            bufferPercent: s.bufferPercent,
            peakBufferPercent: s.peakBufferPercent,
            bufferSizeKb: s.bufferSizeKb,
            autoStopRequested: s.autoStopRequested,
        };
    };
    // The buffer watchdog ends a recording before Chromium starts dropping
    // events. It deliberately does NOT stop the recording itself: it tells the
    // renderer, which opens the same capture modal the user's own "End
    // Performance Profiling" opens, so an automatic stop and a manual one run
    // the identical stop -> save -> bundle path. One flow, one set of bugs.
    (0, profiling_1.setProfilingAutoStopHandler)((reason) => {
        const mainWindow = getMainWindow();
        if (!mainWindow || mainWindow.isDestroyed()) {
            logger_1.logger.warn(`${LOG_CONTEXT} Trace buffer full but no window is available to finish the capture`);
            return;
        }
        logger_1.logger.info(`${LOG_CONTEXT} Auto-stopping capture (${reason})`);
        try {
            mainWindow.webContents.send('debug:profilingAutoStopped', {
                reason,
                ...profilingStatusPayload(),
            });
        }
        catch {
            // window gone mid-capture; ignore
        }
    });
    // Whether a recording is currently in flight (drives the palette toggle) and
    // how close it is to the buffer limit.
    electron_1.ipcMain.handle('debug:getProfilingStatus', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getProfilingStatus', false), async () => profilingStatusPayload()));
    // Begin capturing a trace across all Electron processes.
    electron_1.ipcMain.handle('debug:startProfiling', (0, ipcHandler_1.createIpcHandler)(handlerOpts('startProfiling'), async () => {
        await (0, profiling_1.startProfiling)();
        return profilingStatusPayload();
    }));
    // Stop the recording, then prompt for a save location and write the bundle
    // (raw trace + capture metadata) as a compressed .zip. Analysis is a
    // development-time activity - see scripts/analyze-perf-trace.mjs.
    //
    // Flushing the trace and (especially) zip compression can take tens of
    // seconds for a large capture. We emit `debug:profilingProgress` phase events
    // throughout so the renderer can show a live progress modal instead of the UI
    // looking frozen after the user hits "End Performance Profiling".
    // Set when the user dismisses the progress modal while the stop is still
    // running. The save dialog is a sheet over the main window, so raising it
    // later would grab the app back from someone who deliberately walked away;
    // a backgrounded capture saves to the default location instead and reports
    // the path through a toast.
    let profilingRunInBackground = false;
    electron_1.ipcMain.handle('debug:profilingRunInBackground', () => {
        profilingRunInBackground = true;
        return { success: true };
    });
    electron_1.ipcMain.handle('debug:stopProfiling', (0, ipcHandler_1.createIpcHandler)(handlerOpts('stopProfiling'), async () => {
        profilingRunInBackground = false;
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('No main window available');
        }
        // Best-effort progress ping; safeSend swallows closed/destroyed
        // windows and also fans out to web-desktop bridge clients.
        const sendProgress = (payload) => {
            safeSend('debug:profilingProgress', payload);
        };
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        // Flush the trace to a temp file first so recording (and its overhead)
        // ends immediately, before the user fiddles with the save dialog.
        const tracePath = path_1.default.join(electron_1.app.getPath('temp'), `maestro-trace-${timestamp}.json`);
        sendProgress({ phase: 'stopping' });
        const outcome = await (0, profiling_1.stopProfiling)(tracePath);
        const { durationMs } = outcome;
        const defaultPath = path_1.default.join(electron_1.app.getPath('desktop'), `maestro-profile-${timestamp}.zip`);
        let result;
        if (profilingRunInBackground) {
            result = { canceled: false, filePath: defaultPath };
        }
        else {
            sendProgress({ phase: 'awaiting-save' });
            result = await electron_1.dialog.showSaveDialog(mainWindow, {
                title: 'Save Performance Profile',
                defaultPath,
                filters: [{ name: 'Zip Files', extensions: ['zip'] }],
            });
        }
        if (result.canceled || !result.filePath) {
            await fs_1.default.promises.unlink(tracePath).catch(() => { });
            sendProgress({ phase: 'cancelled' });
            return {
                path: null,
                cancelled: true,
                bundleSizeBytes: 0,
                traceSizeBytes: 0,
                durationMs,
                peakBufferPercent: outcome.peakBufferPercent,
                autoStopped: outcome.autoStopped,
                bufferExhausted: outcome.bufferExhausted,
            };
        }
        try {
            sendProgress({ phase: 'compressing', percent: 0 });
            const finalized = await (0, profiling_1.finalizeCapture)(tracePath, result.filePath, outcome, (percent, bytesProcessed, totalBytes) => sendProgress({ phase: 'compressing', percent, bytesProcessed, totalBytes }));
            logger_1.logger.info(`${LOG_CONTEXT} Performance profile saved: ${finalized.path}`);
            sendProgress({
                phase: 'done',
                percent: 100,
                path: finalized.path,
                bundleSizeBytes: finalized.bundleSizeBytes,
            });
            return {
                path: finalized.path,
                cancelled: false,
                bundleSizeBytes: finalized.bundleSizeBytes,
                traceSizeBytes: finalized.traceSizeBytes,
                durationMs,
                peakBufferPercent: outcome.peakBufferPercent,
                autoStopped: outcome.autoStopped,
                bufferExhausted: outcome.bufferExhausted,
            };
        }
        catch (err) {
            sendProgress({
                phase: 'error',
                error: err instanceof Error ? err.message : 'Failed to save profile',
            });
            throw err;
        }
        finally {
            await fs_1.default.promises.unlink(tracePath).catch(() => { });
        }
    }));
    // Stop the recording and write the bundle to a temp file WITHOUT prompting
    // for a save location, returning the path. Used by the Feedback modal to
    // attach a performance trace directly to a report. The caller either hands
    // the path to feedback submission (which consumes and deletes it) or drops it
    // via debug:discardTrace so the (potentially large) zip never lingers.
    electron_1.ipcMain.handle('debug:stopProfilingToFile', (0, ipcHandler_1.createIpcHandler)(handlerOpts('stopProfilingToFile'), async () => {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const tracePath = path_1.default.join(electron_1.app.getPath('temp'), `maestro-trace-${timestamp}.json`);
        const outcome = await (0, profiling_1.stopProfiling)(tracePath);
        const { durationMs } = outcome;
        const bundlePath = path_1.default.join(electron_1.app.getPath('temp'), `maestro-profile-${timestamp}.zip`);
        try {
            const finalized = await (0, profiling_1.finalizeCapture)(tracePath, bundlePath, outcome);
            logger_1.logger.info(`${LOG_CONTEXT} Performance profile captured for feedback: ${finalized.path}`);
            return {
                path: finalized.path,
                bundleSizeBytes: finalized.bundleSizeBytes,
                traceSizeBytes: finalized.traceSizeBytes,
                durationMs,
            };
        }
        finally {
            await fs_1.default.promises.unlink(tracePath).catch(() => { });
        }
    }));
    // Delete a temp trace bundle produced by debug:stopProfilingToFile that the
    // user abandoned (removed the attachment or discarded the report). Guarded to
    // our own temp-dir naming so it can only unlink a maestro trace zip.
    electron_1.ipcMain.handle('debug:discardTrace', (0, ipcHandler_1.createIpcHandler)(handlerOpts('discardTrace', false), async (filePath) => {
        const tempDir = electron_1.app.getPath('temp');
        if (typeof filePath === 'string' &&
            filePath.startsWith(tempDir) &&
            /[/\\]maestro-profile-[^/\\]+\.zip$/.test(filePath)) {
            await fs_1.default.promises.unlink(filePath).catch(() => { });
            return { success: true };
        }
        return { success: false };
    }));
    /**
     * Simulate a provider credential failure.
     *
     * Emits the REAL `agent:error` / `agent:authExpired` event rather than
     * poking the renderer's stores, so everything downstream runs exactly as it
     * does in production: classification, the provider-scoped outage grouping,
     * the modal, the login PTY, and the resume that replays blocked turns.
     * Anything that only works when a test reaches past the IPC boundary is a
     * bug this is meant to catch, not hide.
     *
     * Expects the FULL process id (`{sessionId}-ai-{tabId}`) for the interactive
     * path, because that is what a real agent error carries and it is how the
     * failing tab is identified for replay.
     */
    electron_1.ipcMain.handle('debug:simulateAuthExpiry', (0, ipcHandler_1.createIpcHandler)(handlerOpts('simulateAuthExpiry'), async (payload) => {
        const mainWindow = getMainWindow();
        if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
            throw new Error('No main window available');
        }
        const message = 'Session expired. Please run "claude /login" to re-authenticate. [simulated]';
        if (payload.fromPipeline) {
            // The Cue path: these agents are spawned outside the ProcessManager,
            // so they arrive on their own channel and carry the base agent id.
            mainWindow.webContents.send('agent:authExpired', {
                sessionId: payload.processSessionId,
                agentId: payload.agentId,
                sshRemoteId: payload.sshRemoteId,
                message,
                fromPipeline: true,
            });
        }
        else {
            mainWindow.webContents.send('agent:error', payload.processSessionId, {
                type: 'auth_expired',
                message,
                recoverable: true,
                agentId: payload.agentId,
                sshRemoteId: payload.sshRemoteId,
                timestamp: Date.now(),
            });
        }
        logger_1.logger.info(`${LOG_CONTEXT} Simulated auth expiry`, undefined, {
            processSessionId: payload.processSessionId,
            agentId: payload.agentId,
            fromPipeline: !!payload.fromPipeline,
        });
        return { success: true };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} Debug IPC handlers registered`);
}
