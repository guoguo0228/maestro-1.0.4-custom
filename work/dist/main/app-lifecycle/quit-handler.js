"use strict";
/**
 * Application quit handler.
 * Manages quit confirmation flow and cleanup on application exit.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createQuitHandler = createQuitHandler;
exports.wasModeratorInterruptedOnQuit = wasModeratorInterruptedOnQuit;
exports.recordModeratorInterruptions = recordModeratorInterruptions;
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
const window_state_persistence_1 = require("../window-state-persistence");
const safe_send_1 = require("../utils/safe-send");
const cli_server_discovery_1 = require("../../shared/cli-server-discovery");
const cue_executor_1 = require("../cue/cue-executor");
const cue_telemetry_1 = require("../cue/cue-telemetry");
const sentry_1 = require("../utils/sentry");
const platformDetection_1 = require("../../shared/platformDetection");
const starred_transcript_mirror_1 = require("../storage/starred-transcript-mirror");
const stores_1 = require("../stores");
const interruptedModerators = new Set();

function wasModeratorInterruptedOnQuit(sessionId) {
    return interruptedModerators.has(sessionId);
}

// Record only processes that shutdown is about to stop. An initialized room
// can be idle, and a superseded batch no longer owns a reply in the room.
function recordModeratorInterruptions(processManager) {
    const { REGEX_MODERATOR_SESSION_TIMESTAMP } = require('../constants');
    const fs = require('node:fs');
    const path = require('node:path');
    let formatLogLine;
    try {
        ({ formatLogLine } = require('../group-chat/group-chat-log'));
    }
    catch {
        formatLogLine = undefined;
    }
    for (const proc of processManager?.getAll?.() ?? []) {
        const match = REGEX_MODERATOR_SESSION_TIMESTAMP.exec(proc.sessionId);
        if (!match || proc.interrupted || proc.resultEmitted || proc.errorEmitted ||
            wasModeratorInterruptedOnQuit(proc.sessionId)) {
            continue;
        }
        const child = proc.childProcess;
        if (!child && !proc.ptyProcess && !proc.sdkController)
            continue;
        if (child && (!child.pid || child.killed || child.exitCode != null || child.signalCode != null))
            continue;
        try {
            const { getActiveModeratorBatchLogPath } = require('../group-chat/group-chat-moderator');
            const logPath = getActiveModeratorBatchLogPath(match[1], proc.sessionId);
            if (!logPath)
                continue;
            // Normal chat appends are async. Teardown must commit this line
            // before killing the child and before the hard-exit grace timer.
            const message = 'Maestro 关闭时，本轮主持人任务仍在运行，现已中断。已执行的操作可能已经生效，请先核实结果，再决定是否继续。';
            const rawMessageId = 'notice:quit-interrupted:' + proc.sessionId;
            const line = typeof formatLogLine === 'function'
                ? formatLogLine(new Date().toISOString(), 'system', message, undefined, undefined, { messageId: rawMessageId })
                : `${new Date().toISOString()}|system|${message}|messageId:${encodeURIComponent(rawMessageId)}\n`;
            fs.mkdirSync(path.dirname(logPath), { recursive: true });
            fs.appendFileSync(logPath, line, 'utf8');
            interruptedModerators.add(proc.sessionId);
        }
        catch (error) {
            logger_1.logger.warn('Could not record interrupted moderator turn on quit', 'Shutdown', {
                sessionId: proc.sessionId,
                error: String(error),
            });
        }
    }
}
/**
 * Safety timeout for quit confirmation from the renderer.
 * If the renderer doesn't respond within this time (e.g., window already closing,
 * renderer crashed), force-quit to prevent the app from lingering in the background.
 */
const QUIT_CONFIRMATION_TIMEOUT_MS = 5000;
/**
 * Grace window between running cleanup and hard-exiting on a normal user quit.
 *
 * After performCleanup() the only work left is fire-and-forget (telemetry POST,
 * the tunnel's SIGTERM->exit, web-server socket close). The critical teardown
 * (PTY SIGKILL, stats DB close) already ran synchronously. We let those tails
 * make progress for this long, then hardExit() the process. Kept short so quit
 * still feels instant; the trade is a sub-second delay for a guaranteed exit.
 */
const FORCE_EXIT_GRACE_MS = 750;
/**
 * Grace window for the macOS update-install path before hard-exiting.
 *
 * By the time before-quit fires, `autoUpdater.quitAndInstall()` has already
 * spawned Squirrel.Mac's ShipIt helper, which only waits for our PID to die
 * before swapping the .app bundle and relaunching - it needs nothing from our
 * in-process teardown. We give the spawned helper a slightly longer settle
 * window than a normal quit (the cost of a failed update is high), then
 * hardExit() to dodge the native-addon finalizer deadlock that the *graceful*
 * teardown hits (see hardExit() and the before-quit handler).
 */
const UPDATE_EXIT_GRACE_MS = 2000;
/**
 * Terminates the process immediately, bypassing Electron's Node-environment
 * teardown.
 *
 * Why not app.exit()/process.exit(): both still run node::FreeEnvironment ->
 * Environment::CleanupHandles, which finalizes native-addon ThreadSafeFunctions.
 * A node-pty / fsevents TSFN whose underlying mutex is already gone deadlocks
 * there on uv_mutex_lock and hangs the process forever, forcing the user to kill
 * it from Activity Monitor (MAESTRO-3B). Confirmed via `sample`: on quit the main
 * thread parks in napi_release_threadsafe_function -> uv_mutex_lock ->
 * __psynch_mutexwait and never returns, even after app.exit(0) is called.
 *
 * SIGKILL to self is kernel-enforced, uncatchable, and runs no finalizers, so it
 * cannot deadlock. On Windows, Node maps 'SIGKILL' to TerminateProcess on the
 * target, which is the equivalent hard kill. All durable state (stats DB,
 * unflushed telemetry rows in SQLite) was already persisted synchronously in
 * performCleanup before the grace window, so nothing is lost.
 */
function hardExit() {
    try {
        process.kill(process.pid, 'SIGKILL');
    }
    catch (err) {
        // process.kill should never throw when signalling self, but if it does
        // fall back to app.exit() so we still attempt to terminate rather than
        // linger in the background.
        logger_1.logger.error(`Hard exit via SIGKILL failed, falling back to app.exit: ${err}`, 'Shutdown');
        electron_1.app.exit(0);
    }
}
/**
 * Creates a quit handler that manages application quit flow.
 *
 * The quit flow:
 * 1. User attempts to quit (Cmd+Q, menu, etc.)
 * 2. before-quit is intercepted if not confirmed
 * 3. Renderer is asked to check for busy agents
 * 4. User confirms or cancels via IPC
 * 5. On confirm, cleanup runs and app quits
 *
 * @param deps - Dependencies for quit handling
 * @returns QuitHandler instance
 */
function createQuitHandler(deps) {
    const { getMainWindow, getProcessManager, getWebServer, getHistoryManager, tunnelManager, closeStatsDB, stopCliWatcher, stopSettingsWatcher, powerManager, stopSessionCleanup, getPersistedSessions, windowStateStore, getWindowRegistry, } = deps;
    const state = {
        quitConfirmed: false,
        isRequestingConfirmation: false,
        confirmationTimeout: null,
        installingUpdate: false,
        cleanupStarted: false,
    };
    return {
        setup: () => {
            // Handle quit confirmation from renderer
            electron_1.ipcMain.on('app:quitConfirmed', () => {
                logger_1.logger.info('Quit confirmed by renderer', 'Window');
                clearConfirmationTimeout();
                state.isRequestingConfirmation = false;
                state.quitConfirmed = true;
                electron_1.app.quit();
            });
            // Handle quit cancellation (user declined)
            electron_1.ipcMain.on('app:quitCancelled', () => {
                logger_1.logger.info('Quit cancelled by renderer', 'Window');
                clearConfirmationTimeout();
                state.isRequestingConfirmation = false;
                // Nothing to do - app stays running
            });
            // Renderer is showing the quit-confirmation modal and is waiting on the
            // user. Disarm the dead-renderer safety timeout so we don't force-quit
            // out from under an open dialog. We keep isRequestingConfirmation set so
            // repeat quit attempts stay suppressed; the eventual confirm/cancel from
            // the modal clears it.
            electron_1.ipcMain.on('app:quitConfirmationPending', () => {
                logger_1.logger.info('Quit confirmation pending - user deciding, disarming timeout', 'Window');
                clearConfirmationTimeout();
            });
            // IMPORTANT: This handler must be synchronous for event.preventDefault() to work!
            // Async handlers return a Promise immediately, which breaks preventDefault in Electron.
            electron_1.app.on('before-quit', (event) => {
                const mainWindow = getMainWindow();
                // If quit not yet confirmed, intercept and ask renderer
                if (!state.quitConfirmed) {
                    event.preventDefault();
                    // Prevent multiple confirmation requests (race condition protection)
                    if (state.isRequestingConfirmation) {
                        logger_1.logger.debug('Quit confirmation already in progress, ignoring duplicate request', 'Window');
                        return;
                    }
                    // Ask renderer to check for busy agents
                    if ((0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                        state.isRequestingConfirmation = true;
                        // Arm safety timeout BEFORE send() so it's always active even if
                        // send() throws (e.g., renderer disposed between the availability
                        // check and the actual IPC call). Prevents the app from lingering
                        // in the background with no window (issue #623).
                        state.confirmationTimeout = setTimeout(() => {
                            if (state.isRequestingConfirmation) {
                                logger_1.logger.warn('Quit confirmation timed out - renderer did not respond, forcing quit', 'Window');
                                state.isRequestingConfirmation = false;
                                state.quitConfirmed = true;
                                electron_1.app.quit();
                            }
                        }, QUIT_CONFIRMATION_TIMEOUT_MS);
                        logger_1.logger.info('Requesting quit confirmation from renderer', 'Window');
                        mainWindow.webContents.send('app:requestQuitConfirmation');
                    }
                    else {
                        // No window, just quit
                        state.quitConfirmed = true;
                        electron_1.app.quit();
                    }
                    return;
                }
                // Quit confirmed. Guard against a re-entrant before-quit (e.g. another
                // path calling app.quit() during the grace window) running cleanup or
                // arming the timer twice.
                if (state.cleanupStarted) {
                    return;
                }
                state.cleanupStarted = true;
                // Proceed with cleanup (async operations are fire-and-forget).
                performCleanup();
                // Take control of the exit on every path that can deadlock: hold the
                // event loop open (preventDefault) and hardExit() after a grace window.
                // This dodges the native Node-environment teardown that can hang the
                // process forever on node-pty / fsevents ThreadSafeFunction finalizers
                // (see hardExit() and FORCE_EXIT_GRACE_MS).
                //
                // The update-install path used to opt out of this and let Electron's
                // graceful teardown run "so electron-updater can apply the update". On
                // macOS that was wrong: Squirrel.Mac applies the update from an external
                // ShipIt helper that quitAndInstall already spawned before this handler
                // fires - it only needs our PID to die, not a graceful exit. Routing it
                // through the graceful path instead reintroduced the very deadlock the
                // hardExit() change was made to avoid, leaving "Maestro (not responding)"
                // after "Restart to Update" until the user force-quit. So on macOS we
                // hard-exit here too (after a longer settle window). Windows/Linux keep
                // the graceful teardown their updater handoffs are written against.
                const forceExitOnInstall = state.installingUpdate && (0, platformDetection_1.isMacOS)();
                if (!state.installingUpdate || forceExitOnInstall) {
                    event.preventDefault();
                    const graceMs = state.installingUpdate ? UPDATE_EXIT_GRACE_MS : FORCE_EXIT_GRACE_MS;
                    setTimeout(() => {
                        logger_1.logger.info(forceExitOnInstall
                            ? 'Hard-exiting after update-install grace window (ShipIt armed; dodging teardown deadlock)'
                            : 'Hard-exiting after cleanup grace window', 'Shutdown');
                        hardExit();
                    }, graceMs);
                }
            });
        },
        isQuitConfirmed: () => state.quitConfirmed,
        confirmQuit: () => {
            clearConfirmationTimeout();
            state.quitConfirmed = true;
            // confirmQuit() is only invoked from the auto-updater's
            // onBeforeQuitAndInstall hook (the renderer's user-quit path goes through
            // the 'app:quitConfirmed' IPC handler instead). Mark this so the
            // before-quit handler skips the force-exit and lets the updater apply the
            // update via the graceful will-quit/quit teardown.
            state.installingUpdate = true;
        },
    };
    /** Clears the quit confirmation safety timeout if active. */
    function clearConfirmationTimeout() {
        if (state.confirmationTimeout) {
            clearTimeout(state.confirmationTimeout);
            state.confirmationTimeout = null;
        }
    }
    /**
     * Performs cleanup operations before app quits.
     * Called synchronously from before-quit, so async operations are fire-and-forget.
     */
    function performCleanup() {
        logger_1.logger.info('Application shutting down', 'Shutdown');
        // Land the last sessions write before anything else. Session persistence is
        // normally deferred behind a short coalescing timer so it can't block the
        // UI thread (see stores/deferred-writes.ts), but this path force-exits the
        // process a moment from now, so that timer will never fire. Runs first so a
        // throw further down cleanup can't cost the user their agent list.
        try {
            (0, stores_1.flushPendingSessionWritesSync)();
        }
        catch (err) {
            logger_1.logger.error(`Error flushing sessions on quit: ${err}`, 'Shutdown');
        }
        // Snapshot the multi-window layout while every window is still open and its
        // bounds are valid (windows are destroyed after before-quit). This is
        // additive to the legacy per-window 'close' save in window-manager.ts and
        // never throws, so it can't disrupt the rest of cleanup. Skipped when the
        // window-state store / registry weren't injected (phased rollout, tests).
        const windowRegistry = getWindowRegistry?.();
        if (windowStateStore && windowRegistry) {
            (0, window_state_persistence_1.saveAllWindowStates)(windowStateStore, windowRegistry);
        }
        // Stop history manager watcher
        getHistoryManager().stopWatching();
        // Flush every open starred tab's transcript to Maestro's own mirror. Done
        // synchronously (not fire-and-forget) because the process is SIGKILLed
        // shortly after cleanup - async copies could be cut off. Each copy is
        // mtime-gated, so unchanged transcripts cost only a stat.
        if (getPersistedSessions) {
            try {
                (0, starred_transcript_mirror_1.flushTranscriptMirrorsSync)(getPersistedSessions());
            }
            catch (err) {
                logger_1.logger.error(`Error flushing starred transcripts on quit: ${err}`, 'Shutdown');
            }
        }
        // Stop CLI activity watcher
        if (stopCliWatcher) {
            stopCliWatcher();
        }
        // Stop settings file watcher
        if (stopSettingsWatcher) {
            stopSettingsWatcher();
        }
        // Stop group chat moderator cleanup interval
        if (stopSessionCleanup) {
            stopSessionCleanup();
        }
        // Kill all active Cue processes (tracked separately from ProcessManager)
        logger_1.logger.info('Killing active Cue processes', 'Shutdown');
        (0, cue_executor_1.stopAllCueRuns)();
        // Flush Cue telemetry outbox before quit so events captured between the
        // last autorun and shutdown aren't deferred to the next launch (or lost
        // if the user uninstalls). Fire-and-forget - performCleanup is sync and
        // the network call may not finish before quit, but unflushed rows
        // survive in SQLite for the next session.
        (0, cue_telemetry_1.flushTelemetry)({ reason: 'app-quit' }).catch((error) => {
            // Errors already logged inside flushTelemetry; report unexpected
            // failures to Sentry so we can spot regressions, but don't rethrow
            // - a network failure during shutdown shouldn't crash cleanup.
            (0, sentry_1.captureException)(error, {
                context: 'quit-handler.performCleanup.flushTelemetry',
            });
        });
        // Clean up all running processes. shutdown:true makes PTYs SIGKILL
        // immediately (no SIGTERM grace, no escalation timer, no onExit
        // listener) so node-pty's worker threads exit and release their
        // N-API ThreadSafeFunctions before Electron tears down the Node
        // environment. Otherwise CleanupHandles can finalize a TSFN whose
        // underlying mutex is already gone, aborting the main process
        // (Sentry MAESTRO-3B).
        logger_1.logger.info('Killing all running processes', 'Shutdown');
        const processManager = getProcessManager();
        try {
            recordModeratorInterruptions(processManager);
        }
        catch (error) {
            logger_1.logger.warn('Could not inspect active moderator turns on quit', 'Shutdown', { error: String(error) });
        }
        processManager?.killAll({ shutdown: true });
        // Clear power save blocker AFTER killAll() to prevent late process output
        // from re-arming the blocker via addBlockReason()
        powerManager.clearAllReasons();
        // Stop tunnel and web server (fire and forget)
        logger_1.logger.info('Stopping tunnel', 'Shutdown');
        tunnelManager.stop().catch((err) => {
            logger_1.logger.error(`Error stopping tunnel: ${err}`, 'Shutdown');
        });
        const webServer = getWebServer();
        logger_1.logger.info('Stopping web server', 'Shutdown');
        webServer?.stop().catch((err) => {
            logger_1.logger.error(`Error stopping web server: ${err}`, 'Shutdown');
        });
        // Delete CLI server discovery file so CLI knows we're gone
        logger_1.logger.info('Deleting CLI server discovery file', 'Shutdown');
        (0, cli_server_discovery_1.deleteCliServerInfo)();
        // Close stats database
        logger_1.logger.info('Closing stats database', 'Shutdown');
        closeStatsDB();
        logger_1.logger.info('Shutdown complete', 'Shutdown');
    }
}
