"use strict";
/**
 * Deep Link Handler for maestro:// URL scheme
 *
 * Provides OS-level protocol registration and URL parsing for deep links.
 * Enables clickable OS notifications and external app integrations.
 *
 * URL scheme:
 *   maestro://focus                            - bring window to foreground
 *   maestro://session/{sessionId}              - navigate to agent
 *   maestro://session/{sessionId}/tab/{tabId}  - navigate to agent + tab
 *   maestro://group/{groupId}                  - expand group, focus first session
 *   maestro://run/{token}                      - fire a Prompt Link (main-only, see prompt-links/)
 *
 * Platform behavior:
 *   macOS:         app.on('open-url') delivers the URL
 *   Windows/Linux: app.on('second-instance') delivers argv with URL;
 *                  cold start delivers via process.argv
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseDeepLink = parseDeepLink;
exports.setupDeepLinkHandling = setupDeepLinkHandling;
exports.flushPendingDeepLink = flushPendingDeepLink;
exports.dispatchDeepLink = dispatchDeepLink;
const path_1 = __importDefault(require("path"));
const electron_1 = require("electron");
const logger_1 = require("./utils/logger");
const safe_send_1 = require("./utils/safe-send");
const deep_link_urls_1 = require("../shared/deep-link-urls");
const prompt_links_1 = require("./prompt-links");
const sentry_1 = require("./utils/sentry");
// ============================================================================
// Constants
// ============================================================================
const PROTOCOL = 'maestro';
const IPC_CHANNEL = 'app:deepLink';
// ============================================================================
// State
// ============================================================================
/** URL received before the window was ready - flushed after createWindow() */
let pendingDeepLinkUrl = null;
// ============================================================================
// URL Parsing
// ============================================================================
/**
 * Parse a maestro:// URL into a structured deep link object.
 * Returns null for malformed or unrecognized URLs.
 *
 * Wraps the pure shared parser with Sentry/log instrumentation so we keep
 * visibility into malformed URLs reaching the main process.
 */
function parseDeepLink(url) {
    try {
        const parsed = (0, deep_link_urls_1.parseMaestroDeepLink)(url);
        if (!parsed) {
            logger_1.logger.warn(`Unrecognized deep link URL: ${(0, deep_link_urls_1.redactDeepLinkUrl)(url)}`, 'DeepLink');
        }
        return parsed;
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error('Failed to parse deep link URL', 'DeepLink', {
            url: (0, deep_link_urls_1.redactDeepLinkUrl)(url),
            error: String(error),
        });
        return null;
    }
}
// ============================================================================
// Deep Link Dispatch
// ============================================================================
/**
 * Process a deep link URL: parse it, bring window to foreground, and send to renderer.
 */
function processDeepLink(url, getMainWindow) {
    logger_1.logger.info('Processing deep link', 'DeepLink', { url: (0, deep_link_urls_1.redactDeepLinkUrl)(url) });
    const parsed = parseDeepLink(url);
    if (!parsed)
        return;
    // A Prompt Link is decided here, in main, and never reaches the renderer: the
    // token is checked and spent against the store before anything runs. It also
    // does not raise the window by itself - the link's own `open` setting says
    // whether this click is allowed to take the user's view. It waits for the
    // renderer on a cold start, so it is not buffered like a navigation link.
    if (parsed.action === 'run') {
        if (parsed.token) {
            void (0, prompt_links_1.firePromptLink)(parsed.token, getMainWindow).catch((error) => {
                void (0, sentry_1.captureException)(error);
                logger_1.logger.error('Prompt link failed', 'DeepLink', { error: String(error) });
            });
        }
        return;
    }
    const win = getMainWindow();
    if (!win) {
        // Window not ready yet - buffer for later
        pendingDeepLinkUrl = url;
        logger_1.logger.debug('Window not ready, buffering deep link', 'DeepLink');
        return;
    }
    // Bring window to foreground
    if (win.isMinimized())
        win.restore();
    win.show();
    win.focus();
    // For 'focus' action, bringing window to front is all we need
    if (parsed.action === 'focus')
        return;
    // Send parsed payload to renderer for navigation
    if ((0, safe_send_1.isWebContentsAvailable)(win)) {
        win.webContents.send(IPC_CHANNEL, parsed);
    }
}
// ============================================================================
// Lifecycle Setup
// ============================================================================
/**
 * Set up deep link protocol handling.
 *
 * MUST be called synchronously before app.whenReady() because
 * requestSingleInstanceLock() only works before the app is ready.
 *
 * @returns false if another instance is already running (caller should app.quit())
 */
function setupDeepLinkHandling(getMainWindow) {
    // Register as handler for maestro:// URLs
    // In dev mode, skip registration to avoid clobbering the production app's registration
    const isDev = !electron_1.app.isPackaged;
    const shouldUseSingleInstanceLock = !isDev ||
        process.env.REGISTER_DEEP_LINKS_IN_DEV === '1' ||
        process.env.ENFORCE_SINGLE_INSTANCE_IN_DEV === '1';
    if (!isDev) {
        electron_1.app.setAsDefaultProtocolClient(PROTOCOL);
        logger_1.logger.info('Registered as default protocol client for maestro://', 'DeepLink');
    }
    else {
        // In dev, register only if explicitly opted in
        if (process.env.REGISTER_DEEP_LINKS_IN_DEV === '1') {
            // In dev mode, the bare Electron binary is used. We must pass the app
            // entry point as an argument so macOS launches Maestro, not the default
            // Electron splash screen.
            const appPath = path_1.default.resolve(process.argv[1]);
            electron_1.app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [appPath]);
            logger_1.logger.info(`Registered protocol client in dev mode (REGISTER_DEEP_LINKS_IN_DEV=1, entry=${appPath})`, 'DeepLink');
        }
        else {
            logger_1.logger.debug('Skipping protocol registration in dev mode', 'DeepLink');
        }
    }
    if (!shouldUseSingleInstanceLock) {
        logger_1.logger.debug('Skipping single-instance lock in dev mode', 'DeepLink');
        return true;
    }
    // Single-instance lock (Windows/Linux deep link support)
    // On macOS, open-url handles this; on Windows/Linux, the OS launches a new instance
    // with the URL in argv, and second-instance event fires in the primary instance
    const gotTheLock = electron_1.app.requestSingleInstanceLock();
    if (!gotTheLock) {
        // Another instance is running - it will receive our argv via second-instance
        logger_1.logger.info('Another instance is running, quitting', 'DeepLink');
        return false;
    }
    // Handle second-instance event (Windows/Linux: new instance launched with deep link URL)
    electron_1.app.on('second-instance', (_event, argv) => {
        const deepLinkUrl = argv.find((arg) => arg.startsWith(`${PROTOCOL}://`) || arg.startsWith(`${PROTOCOL}:`));
        if (deepLinkUrl) {
            processDeepLink(deepLinkUrl, getMainWindow);
        }
        else {
            // No deep link, but user tried to open a second instance - bring existing window to front
            const win = getMainWindow();
            if (win) {
                if (win.isMinimized())
                    win.restore();
                win.focus();
            }
        }
    });
    // Handle open-url event (macOS: OS delivers URL to running app)
    electron_1.app.on('open-url', (event, url) => {
        event.preventDefault();
        processDeepLink(url, getMainWindow);
    });
    // Check process.argv for cold-start deep link (Windows/Linux: app launched with URL as arg)
    const deepLinkArg = process.argv.find((arg) => arg.startsWith(`${PROTOCOL}://`) || arg.startsWith(`${PROTOCOL}:`));
    if (deepLinkArg) {
        pendingDeepLinkUrl = deepLinkArg;
        logger_1.logger.info('Found deep link in process argv (cold start)', 'DeepLink', {
            url: (0, deep_link_urls_1.redactDeepLinkUrl)(deepLinkArg),
        });
    }
    return true;
}
/**
 * Flush any pending deep link URL that arrived before the window was ready.
 * Call this after createWindow() inside app.whenReady().
 */
function flushPendingDeepLink(getMainWindow) {
    if (!pendingDeepLinkUrl)
        return;
    const url = pendingDeepLinkUrl;
    pendingDeepLinkUrl = null;
    logger_1.logger.info('Flushing pending deep link', 'DeepLink', { url: (0, deep_link_urls_1.redactDeepLinkUrl)(url) });
    processDeepLink(url, getMainWindow);
}
/**
 * Directly dispatch a parsed deep link to the renderer.
 * Used by notification click handlers to avoid an OS protocol round-trip.
 */
function dispatchDeepLink(parsed, getMainWindow) {
    const win = getMainWindow();
    if (!win)
        return;
    // Bring window to foreground
    if (win.isMinimized())
        win.restore();
    win.show();
    win.focus();
    if (parsed.action === 'focus')
        return;
    if ((0, safe_send_1.isWebContentsAvailable)(win)) {
        win.webContents.send(IPC_CHANNEL, parsed);
    }
}
