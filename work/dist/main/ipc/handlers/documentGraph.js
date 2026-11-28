"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDocumentGraphHandlers = registerDocumentGraphHandlers;
const electron_1 = require("electron");
const chokidar_1 = __importDefault(require("chokidar"));
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const safe_send_1 = require("../../utils/safe-send");
const watcher_ignore_1 = require("../../utils/watcher-ignore");
const LOG_CONTEXT = '[DocumentGraph]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
// State managed by this module
const documentGraphWatchers = new Map();
// Debounce state per root path to prevent rapid event flooding
const debounceTimers = new Map();
const pendingEvents = new Map();
/** Debounce delay for markdown file changes (ms) */
const DEBOUNCE_DELAY = 500;
/**
 * Register Document Graph-related IPC handlers.
 *
 * These handlers provide file watching for the document graph:
 * - Watch a directory for markdown file changes
 * - Stop watching a directory
 * - Debounced notifications to prevent UI thrashing
 *
 * ## File Rename Handling
 *
 * Chokidar does not emit native "rename" events. File renames are reported as
 * two separate events: 'unlink' (old path) + 'add' (new path).
 * See: https://github.com/paulmillr/chokidar/issues/303
 *
 * This is handled gracefully by the debouncing mechanism:
 * 1. Both 'unlink' and 'add' events are queued within the 500ms debounce window
 * 2. After debounce, a single batched event is sent to the renderer
 * 3. The renderer triggers a graph rebuild which re-scans the directory
 * 4. The graph's diff-based animation removes the old node and adds the new node
 * 5. Position preservation ensures unchanged nodes keep their positions
 *
 * This approach works correctly for:
 * - Simple renames (file.md -> renamed.md)
 * - Move operations (docs/file.md -> archive/file.md)
 * - Case-only renames on case-insensitive filesystems (readme.md -> README.md)
 * - Multiple concurrent renames
 */
function registerDocumentGraphHandlers(deps) {
    const { getMainWindow, app } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    /**
     * Process pending events for a root path and send to renderer
     */
    const processPendingEvents = (rootPath) => {
        const events = pendingEvents.get(rootPath);
        if (!events || events.size === 0)
            return;
        // Convert Map to array of file change events
        const changes = [];
        for (const [filePath, eventType] of events) {
            changes.push({ filePath, eventType });
        }
        // Send batched changes to the renderer and web-desktop bridge clients
        safeSend('documentGraph:filesChanged', {
            rootPath,
            changes,
        });
        logger_1.logger.info(`Document graph files changed: ${changes.length} file(s) in ${rootPath}`, LOG_CONTEXT);
        events.clear();
    };
    /**
     * Queue an event for debounced processing
     */
    const queueEvent = (rootPath, filePath, eventType) => {
        // Initialize pending events map for this root if needed
        if (!pendingEvents.has(rootPath)) {
            pendingEvents.set(rootPath, new Map());
        }
        const events = pendingEvents.get(rootPath);
        // For the same file, update the event type (e.g., add->change becomes change)
        events.set(filePath, eventType);
        // Clear existing debounce timer
        const existingTimer = debounceTimers.get(rootPath);
        if (existingTimer) {
            clearTimeout(existingTimer);
        }
        // Set new debounce timer
        const timer = setTimeout(() => {
            debounceTimers.delete(rootPath);
            processPendingEvents(rootPath);
        }, DEBOUNCE_DELAY);
        debounceTimers.set(rootPath, timer);
    };
    // Start watching a directory for markdown file changes
    electron_1.ipcMain.handle('documentGraph:watchFolder', (0, ipcHandler_1.createIpcHandler)(handlerOpts('watchFolder'), async (rootPath) => {
        // Stop any existing watcher for this path
        if (documentGraphWatchers.has(rootPath)) {
            const existingWatcher = documentGraphWatchers.get(rootPath);
            await existingWatcher?.close();
            documentGraphWatchers.delete(rootPath);
            logger_1.logger.info(`Closed existing document graph watcher for: ${rootPath}`, LOG_CONTEXT);
        }
        // Clear any pending debounce timers
        const existingTimer = debounceTimers.get(rootPath);
        if (existingTimer) {
            clearTimeout(existingTimer);
            debounceTimers.delete(rootPath);
        }
        pendingEvents.delete(rootPath);
        // Create file watcher using chokidar (cross-platform)
        const watcher = chokidar_1.default.watch(rootPath, {
            ignored: [
                (0, watcher_ignore_1.ignoreDotfilesUnder)(rootPath), // Ignore dotfiles below the root, not above it
                /node_modules/,
                /dist/,
                /build/,
                /\.git/,
                watcher_ignore_1.WINDOWS_LOCKED_SYSTEM_FILES,
            ],
            persistent: true,
            ignoreInitial: true, // Don't emit events for existing files on startup
            depth: 99, // Recursive watching
        });
        // Handler for file changes - only care about .md files
        const handleFileChange = (eventType) => (filePath) => {
            // Only care about markdown files
            if (!filePath.toLowerCase().endsWith('.md')) {
                return;
            }
            queueEvent(rootPath, filePath, eventType);
        };
        watcher.on('add', handleFileChange('add'));
        watcher.on('change', handleFileChange('change'));
        watcher.on('unlink', handleFileChange('unlink'));
        watcher.on('error', (error) => {
            logger_1.logger.error(`Document graph watcher error for ${rootPath}`, LOG_CONTEXT, error);
        });
        documentGraphWatchers.set(rootPath, watcher);
        logger_1.logger.info(`Started watching document graph folder: ${rootPath}`, LOG_CONTEXT);
        return {};
    }));
    // Stop watching a directory
    electron_1.ipcMain.handle('documentGraph:unwatchFolder', (0, ipcHandler_1.createIpcHandler)(handlerOpts('unwatchFolder', false), async (rootPath) => {
        if (documentGraphWatchers.has(rootPath)) {
            const watcher = documentGraphWatchers.get(rootPath);
            await watcher?.close();
            documentGraphWatchers.delete(rootPath);
            // Clear any pending debounce timers
            const existingTimer = debounceTimers.get(rootPath);
            if (existingTimer) {
                clearTimeout(existingTimer);
                debounceTimers.delete(rootPath);
            }
            pendingEvents.delete(rootPath);
            logger_1.logger.info(`Stopped watching document graph folder: ${rootPath}`, LOG_CONTEXT);
        }
        return {};
    }));
    // Clean up all watchers on app quit
    app.on('before-quit', () => {
        for (const [rootPath, watcher] of documentGraphWatchers) {
            watcher.close();
            logger_1.logger.info(`Cleaned up document graph watcher for: ${rootPath}`, LOG_CONTEXT);
        }
        documentGraphWatchers.clear();
        // Clear all debounce timers
        for (const timer of debounceTimers.values()) {
            clearTimeout(timer);
        }
        debounceTimers.clear();
        pendingEvents.clear();
    });
    logger_1.logger.debug(`${LOG_CONTEXT} Document Graph IPC handlers registered`);
}
