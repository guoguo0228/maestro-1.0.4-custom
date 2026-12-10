"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseNotificationCommand = parseNotificationCommand;
exports.buildNotificationEnv = buildNotificationEnv;
exports.resolveNotificationClickWindow = resolveNotificationClickWindow;
exports.registerNotificationsHandlers = registerNotificationsHandlers;
exports.getNotificationQueueLength = getNotificationQueueLength;
exports.getActiveNotificationCount = getActiveNotificationCount;
exports.clearNotificationQueue = clearNotificationQueue;
exports.resetNotificationState = resetNotificationState;
exports.getNotificationMaxQueueSize = getNotificationMaxQueueSize;
const toastClickAction_1 = require("../../../shared/toastClickAction");
const remoteRequest_1 = require("../../web-server/callbacks/remoteRequest");
/**
 * Notification IPC Handlers
 *
 * Handles all notification-related IPC operations:
 * - Showing OS notifications
 * - Custom notification commands with queueing
 * - Stopping active notification processes
 *
 * Note: Custom notification commands are user-configured and can be any command
 * that accepts text via stdin. The user has full control over what command is executed.
 */
const electron_1 = require("electron");
const child_process_1 = require("child_process");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const deep_links_1 = require("../../deep-links");
const deep_link_urls_1 = require("../../../shared/deep-link-urls");
const sentry_1 = require("../../utils/sentry");
// ==========================================================================
// Constants
// ==========================================================================
/**
 * Minimum delay between notification command calls to prevent audio overlap.
 *
 * 15 seconds was chosen to:
 * 1. Allow sufficient time for most messages to complete naturally
 * 2. Prevent rapid-fire notifications from overwhelming the user
 * 3. Give users time to process each notification before the next one
 *
 * This value balances responsiveness with preventing notification chaos when
 * multiple notifications trigger in quick succession.
 */
const NOTIFICATION_MIN_DELAY_MS = 15000;
/**
 * Maximum number of items allowed in the notification queue.
 * Prevents memory issues if requests accumulate faster than they can be processed.
 */
const NOTIFICATION_MAX_QUEUE_SIZE = 10;
/**
 * Default notification command (macOS TTS)
 */
const DEFAULT_NOTIFICATION_COMMAND = 'say';
// ==========================================================================
// Module State
// ==========================================================================
/** Track active notification command processes by ID for stopping */
const activeNotificationProcesses = new Map();
/**
 * Keep OS Notification objects alive until clicked or closed.
 * Without this, GC can collect the notification before the user
 * interacts with it, silently dropping the click handler.
 */
const activeNotifications = new Set();
// Duplicate broadcasts or provider exits should never ring twice for one reply.
const deliveredMessages = new Set();
function showNativeNotification(title, body, silent, onClick) {
    const notification = new electron_1.Notification({ title, body, silent });
    activeNotifications.add(notification);
    const release = () => { activeNotifications.delete(notification); };
    notification.on('close', release);
    notification.on('failed', release);
    if (onClick)
        notification.on('click', () => { release(); onClick(); });
    try {
        notification.show();
    }
    catch (error) {
        release();
        throw error;
    }
}
/** Counter for generating unique notification process IDs */
let notificationProcessIdCounter = 0;
/** Timestamp when the last notification command completed */
let lastNotificationEndTime = 0;
/** Queue of pending notification command requests */
const notificationQueue = [];
/** Flag indicating if notification command is currently being processed */
let isNotificationProcessing = false;
/**
 * safeSend used to push `notification:commandCompleted` to the renderer.
 *
 * The command-completion sends fire from the module-level queue helpers, which
 * run outside `registerNotificationsHandlers`' closure, so the window getter is
 * captured here and reassigned during registration. safeSend always fans out to
 * web-desktop bridge clients (and to the desktop renderer when it is alive), so
 * web/mobile users see the Stop button clear even with no desktop window. The
 * default is a bridge-only sender for the pre-registration window.
 */
let commandCompletedSafeSend = (0, safe_send_1.createSafeSend)(() => null);
// ==========================================================================
// Helper Functions
// ==========================================================================
/**
 * Parse the notification command configuration.
 *
 * The user can configure any command they want - this is intentional.
 * The command is executed with shell: true to support pipes and command chains.
 *
 * @param command - The user-configured notification command
 * @returns The command to execute (or default if empty)
 */
function parseNotificationCommand(command) {
    // Use default if no command provided
    if (!command || command.trim() === '') {
        return DEFAULT_NOTIFICATION_COMMAND;
    }
    return command.trim();
}
/**
 * Build the child-process environment for a notification command.
 *
 * Always inherits the parent environment (so PATH etc. stay intact) and layers
 * on MAESTRO_NOTIFY_* variables for any context the caller provided. Empty or
 * missing fields are omitted so commands can test for their presence.
 */
function buildNotificationEnv(vars) {
    const env = { ...process.env };
    if (vars?.agent)
        env.MAESTRO_NOTIFY_AGENT = vars.agent;
    if (vars?.tab)
        env.MAESTRO_NOTIFY_TAB = vars.tab;
    if (vars?.group)
        env.MAESTRO_NOTIFY_GROUP = vars.group;
    if (vars?.task)
        env.MAESTRO_NOTIFY_TASK = vars.task;
    return env;
}
/**
 * Execute notification command - the actual implementation.
 * Returns immediately after spawning with the notificationId so the renderer
 * can show a Stop button. The `completed` promise resolves when the process
 * exits, allowing the queue to enforce spacing between notifications.
 */
function executeNotificationCommand(text, command, vars) {
    const fullCommand = parseNotificationCommand(command);
    const textLength = text?.length || 0;
    const textPreview = text
        ? text.length > 200
            ? text.substring(0, 200) + '...'
            : text
        : '(no text)';
    // Log the incoming request with full details for debugging
    logger_1.logger.info('Notification command request received', 'Notification', {
        command: fullCommand,
        textLength,
        textPreview,
    });
    try {
        // Log the full command being executed
        logger_1.logger.debug('Notification executing command', 'Notification', {
            command: fullCommand,
            textLength,
        });
        // Spawn the process with shell mode to support pipes and command chains
        // The text is passed via stdin, not as command arguments. Maestro context
        // (agent/tab/group/task) rides along as MAESTRO_NOTIFY_* env vars so the
        // command can reference it without any shell-injection risk.
        const child = (0, child_process_1.spawn)(fullCommand, [], {
            stdio: ['pipe', 'ignore', 'pipe'], // stdin: pipe, stdout: ignore, stderr: pipe for errors
            shell: true, // Enable shell mode to support pipes (e.g., "cmd1 | cmd2")
            env: buildNotificationEnv(vars),
        });
        // Generate a unique ID for this notification process
        const notificationId = ++notificationProcessIdCounter;
        activeNotificationProcesses.set(notificationId, { process: child, command: fullCommand });
        // Write the text to stdin and close it
        if (child.stdin) {
            // Handle stdin errors (EPIPE if process terminates before write completes)
            child.stdin.on('error', (err) => {
                const errorCode = err && typeof err === 'object' && 'code' in err
                    ? err.code
                    : undefined;
                if (errorCode === 'EPIPE') {
                    logger_1.logger.debug('Notification stdin EPIPE - process closed before write completed', 'Notification');
                }
                else {
                    logger_1.logger.error('Notification stdin error', 'Notification', {
                        error: String(err),
                        code: errorCode,
                    });
                }
            });
            logger_1.logger.debug('Notification writing to stdin', 'Notification', { textLength });
            child.stdin.write(text, 'utf8', (err) => {
                if (err) {
                    logger_1.logger.error('Notification stdin write error', 'Notification', { error: String(err) });
                }
                else {
                    logger_1.logger.debug('Notification stdin write completed', 'Notification');
                }
                child.stdin.end();
            });
        }
        else {
            logger_1.logger.error('Notification no stdin available on child process', 'Notification');
        }
        // Track process completion for queue spacing
        const completed = new Promise((resolveCompleted) => {
            let stderrOutput = '';
            child.on('error', (err) => {
                logger_1.logger.error('Notification spawn error', 'Notification', {
                    error: String(err),
                    command: fullCommand,
                    textPreview: text
                        ? text.length > 100
                            ? text.substring(0, 100) + '...'
                            : text
                        : '(no text)',
                });
                activeNotificationProcesses.delete(notificationId);
                // Notify renderer of completion even on error
                commandCompletedSafeSend('notification:commandCompleted', notificationId);
                resolveCompleted();
            });
            // Capture stderr for debugging
            if (child.stderr) {
                child.stderr.on('data', (data) => {
                    stderrOutput += data.toString();
                });
            }
            child.on('close', (code, signal) => {
                // Always log close event for debugging production issues
                logger_1.logger.info('Notification process closed', 'Notification', {
                    notificationId,
                    exitCode: code,
                    signal,
                    stderr: stderrOutput || '(none)',
                    command: fullCommand,
                });
                if (code !== 0 && stderrOutput) {
                    logger_1.logger.error('Notification process error output', 'Notification', {
                        exitCode: code,
                        stderr: stderrOutput,
                        command: fullCommand,
                    });
                }
                activeNotificationProcesses.delete(notificationId);
                // Notify renderer that notification command has completed
                commandCompletedSafeSend('notification:commandCompleted', notificationId);
                resolveCompleted();
            });
        });
        logger_1.logger.info('Notification process spawned successfully', 'Notification', {
            notificationId,
            command: fullCommand,
            textLength,
        });
        // Return immediately with notificationId; completed resolves when process exits
        return {
            response: { success: true, notificationId },
            completed,
        };
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error('Notification error starting command', 'Notification', {
            error: String(error),
            command: fullCommand,
            textPreview,
        });
        return {
            response: { success: false, error: String(error) },
            completed: Promise.resolve(),
        };
    }
}
/**
 * Process the next item in the notification queue.
 *
 * Uses a flag-first approach to prevent race conditions:
 * 1. Check and set the processing flag atomically
 * 2. Then check the queue
 * This ensures only one processNextNotification call can proceed at a time.
 */
async function processNextNotification() {
    // Check queue first - if empty, nothing to do
    if (notificationQueue.length === 0)
        return;
    // Set flag BEFORE processing to prevent race condition
    // where multiple calls could pass the isNotificationProcessing check simultaneously
    if (isNotificationProcessing)
        return;
    isNotificationProcessing = true;
    // Double-check queue after setting flag (another call might have emptied it)
    if (notificationQueue.length === 0) {
        isNotificationProcessing = false;
        return;
    }
    const item = notificationQueue.shift();
    // Calculate delay needed to maintain minimum gap
    const now = Date.now();
    const timeSinceLastNotification = now - lastNotificationEndTime;
    const delayNeeded = Math.max(0, NOTIFICATION_MIN_DELAY_MS - timeSinceLastNotification);
    if (delayNeeded > 0) {
        logger_1.logger.debug(`Notification queue waiting ${delayNeeded}ms before next command`, 'Notification');
        await new Promise((resolve) => setTimeout(resolve, delayNeeded));
    }
    // Execute the notification command - resolve the IPC call immediately
    // with the notificationId, then await completion for queue spacing
    const { response, completed } = executeNotificationCommand(item.text, item.command, item.vars);
    item.resolve(response);
    await completed;
    // Record when this notification ended
    lastNotificationEndTime = Date.now();
    isNotificationProcessing = false;
    // Process next item in queue
    processNextNotification();
}
/**
 * Resolve the window a notification click should focus.
 *
 * When a session (agent) id is present and the multi-window registry is wired,
 * look up the window that currently owns that agent and return its
 * `BrowserWindow`, so clicking the notification focuses the right window in a
 * multi-window layout instead of always the primary. Resolution happens at
 * click-time (not when the notification is shown) so an agent that was moved to
 * another window after the notification fired still lands in the correct place.
 *
 * Falls back to the primary/main window when there is no session context, the
 * registry is not wired (single-window build, web), the agent is untracked, or
 * the owning window was destroyed.
 */
function resolveNotificationClickWindow(sessionId, deps) {
    const registry = deps?.getWindowRegistry?.();
    if (sessionId && registry) {
        const windowId = registry.getWindowForSession(sessionId);
        if (windowId) {
            const entry = registry.get(windowId);
            if (entry && !entry.browserWindow.isDestroyed()) {
                return entry.browserWindow;
            }
        }
    }
    return deps?.getMainWindow?.() ?? null;
}
/**
 * Register all notification-related IPC handlers
 */
function registerNotificationsHandlers(deps) {
    require("../../taskbar-unread/service").register();
    // Capture the window getter for the module-level queue helpers so completion
    // events reach both the desktop renderer and web-desktop bridge clients.
    commandCompletedSafeSend = (0, safe_send_1.createSafeSend)(deps?.getMainWindow ?? (() => null));
    electron_1.ipcMain.handle('notification:navigateToSource', async (_event, sessionId, tabId, rawAction) => {
        if (typeof sessionId !== 'string' || (tabId !== undefined && typeof tabId !== 'string'))
            return { success: false };
        const { action, error } = (0, toastClickAction_1.parseToastClickAction)(rawAction);
        if (error || (action && (!('sessionId' in action) || action.sessionId !== sessionId)))
            return { success: false };
        const parsed = (0, deep_links_1.parseDeepLink)((0, deep_link_urls_1.buildSessionDeepLink)(sessionId, tabId));
        const win = resolveNotificationClickWindow(sessionId, deps);
        if (!parsed || !(0, safe_send_1.isWebContentsAvailable)(win))
            return { success: false };
        (0, deep_links_1.dispatchDeepLink)({ action: 'focus' }, () => win);
        const success = await (0, remoteRequest_1.requestFromRenderer)(win, 'notification:activateAction', {
            fallback: false,
            parse: (raw) => raw === true,
            args: [action ?? { kind: 'jump-session', sessionId, tabId }],
        });
        return { success };
    });
    // Only the renderer delivering this reply plays the bundled chime, including when minimized.
    electron_1.ipcMain.handle('notification:incomingMessage', (event, alert) => {
        if (!event.sender || !alert || typeof alert.id !== 'string' || !alert.id ||
            typeof alert.title !== 'string' || typeof alert.body !== 'string' || !alert.body.trim())
            return false;
        const win = electron_1.BrowserWindow.fromWebContents(event.sender);
        if (!win || win.isDestroyed() || deliveredMessages.has(alert.id))
            return false;
        deliveredMessages.add(alert.id);
        if (deliveredMessages.size > 512)
            deliveredMessages.delete(deliveredMessages.values().next().value);
        if (alert.sound)
            event.sender.send('notification:playMessageSound');
        const inForeground = win.isVisible() && !win.isMinimized() && win.isFocused();
        if (alert.popup && alert.osPopup && !inForeground && electron_1.Notification.isSupported()) {
            try {
                showNativeNotification(alert.title, alert.body, true, () => {
                    const target = alert.sessionId ? resolveNotificationClickWindow(alert.sessionId, deps) : win;
                    if (!target || target.isDestroyed())
                        return;
                    if (alert.groupChatId) {
                        (0, deep_links_1.dispatchDeepLink)({ action: 'focus' }, () => target);
                        target.webContents.send('notification:openMessageGroup', alert.groupChatId);
                    }
                    else {
                        const link = alert.sessionId ? (0, deep_links_1.parseDeepLink)((0, deep_link_urls_1.buildSessionDeepLink)(alert.sessionId, alert.tabId)) : null;
                        (0, deep_links_1.dispatchDeepLink)(link ?? { action: 'focus' }, () => target);
                    }
                });
                return false;
            }
            catch (error) {
                logger_1.logger.warn('Native message notification unavailable', 'Notification', { error: String(error) });
            }
        }
        return alert.popup;
    });
    // Show OS notification (with optional click-to-navigate support)
    electron_1.ipcMain.handle('notification:show', async (_event, title, body, sessionId, tabId) => {
        try {
            if (electron_1.Notification.isSupported()) {
                showNativeNotification(title, body, true, sessionId && deps?.getMainWindow ? () => {
                    const parsed = (0, deep_links_1.parseDeepLink)((0, deep_link_urls_1.buildSessionDeepLink)(sessionId, tabId));
                    if (parsed)
                        (0, deep_links_1.dispatchDeepLink)(parsed, () => resolveNotificationClickWindow(sessionId, deps));
                } : undefined);
                logger_1.logger.debug('Showed OS notification', 'Notification', { title, body, sessionId, tabId });
                return { success: true };
            }
            else {
                logger_1.logger.warn('OS notifications not supported on this platform', 'Notification');
                return { success: false, error: 'Notifications not supported' };
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error showing notification', 'Notification', error);
            return { success: false, error: String(error) };
        }
    });
    // Custom notification command - queued to prevent overlap
    electron_1.ipcMain.handle('notification:speak', async (_event, text, command, vars) => {
        // Skip if there's no content to send
        if (!text || text.trim().length === 0) {
            logger_1.logger.info('Notification skipped - empty or whitespace-only content', 'Notification', {
                textLength: text?.length ?? 0,
                hasText: !!text,
            });
            return { success: true }; // Return success since there's nothing to do
        }
        // Check queue size limit to prevent memory issues
        if (notificationQueue.length >= NOTIFICATION_MAX_QUEUE_SIZE) {
            logger_1.logger.warn('Notification queue is full, rejecting request', 'Notification', {
                queueLength: notificationQueue.length,
                maxSize: NOTIFICATION_MAX_QUEUE_SIZE,
            });
            return {
                success: false,
                error: `Notification queue is full (max ${NOTIFICATION_MAX_QUEUE_SIZE} items). Please wait for current items to complete.`,
            };
        }
        // Add to queue and return a promise that resolves when this notification completes
        return new Promise((resolve) => {
            notificationQueue.push({ text, command, vars, resolve });
            logger_1.logger.debug(`Notification queued, queue length: ${notificationQueue.length}`, 'Notification');
            processNextNotification();
        });
    });
    // Stop a running notification command process
    electron_1.ipcMain.handle('notification:stopSpeak', async (_event, notificationId) => {
        logger_1.logger.debug('Notification stop requested', 'Notification', { notificationId });
        const notificationProcess = activeNotificationProcesses.get(notificationId);
        if (!notificationProcess) {
            logger_1.logger.debug('Notification no active process found', 'Notification', { notificationId });
            return { success: false, error: 'No active notification process with that ID' };
        }
        try {
            // Kill the process and all its children
            notificationProcess.process.kill('SIGTERM');
            activeNotificationProcesses.delete(notificationId);
            logger_1.logger.info('Notification process stopped', 'Notification', {
                notificationId,
                command: notificationProcess.command,
            });
            return { success: true };
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Notification error stopping process', 'Notification', {
                notificationId,
                error: String(error),
            });
            return { success: false, error: String(error) };
        }
    });
}
// ==========================================================================
// Exports for Testing
// ==========================================================================
/**
 * Get the current notification queue length (for testing)
 */
function getNotificationQueueLength() {
    return notificationQueue.length;
}
/**
 * Get the count of active notification processes (for testing)
 */
function getActiveNotificationCount() {
    return activeNotificationProcesses.size;
}
/**
 * Clear the notification queue (for testing)
 */
function clearNotificationQueue() {
    notificationQueue.length = 0;
}
/**
 * Reset notification state (for testing)
 */
function resetNotificationState() {
    notificationQueue.length = 0;
    activeNotificationProcesses.clear();
    activeNotifications.clear();
    deliveredMessages.clear();
    notificationProcessIdCounter = 0;
    lastNotificationEndTime = 0;
    isNotificationProcessing = false;
}
/**
 * Get the maximum notification queue size (for testing)
 */
function getNotificationMaxQueueSize() {
    return NOTIFICATION_MAX_QUEUE_SIZE;
}
