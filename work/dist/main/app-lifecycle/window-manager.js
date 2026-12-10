"use strict";
/**
 * Window manager for creating and managing BrowserWindows.
 * Handles window state persistence, DevTools, crash detection, and auto-updater initialization.
 *
 * Every window (the primary and any secondary windows) is built by the shared
 * `createBrowserWindow` factory so the navigation guards, webview security
 * hardening, permission handling, crash detection, and off-screen placement
 * guarding are identical for all of them. Registry registration and the
 * auto-updater (primary-only) are wired by the `createWindow` /
 * `createSecondaryWindow` callers around that factory.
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
exports.createWindowManager = createWindowManager;
const electron_1 = require("electron");
const defaults_1 = require("../stores/defaults");
const logger_1 = require("../utils/logger");
const auto_updater_1 = require("../auto-updater");
const uuid_1 = require("../../shared/uuid");
const window_state_persistence_1 = require("../window-state-persistence");
const debounce_1 = require("../utils/debounce");
const safe_send_1 = require("../utils/safe-send");
const guest_webview_security_1 = require("./guest-webview-security");
const main_window_navigation_1 = require("./main-window-navigation");
const spell_check_menu_1 = require("./spell-check-menu");
const window_crash_handlers_1 = require("./window-crash-handlers");
const dev_auto_updater_stubs_1 = require("./dev-auto-updater-stubs");
const window_position_1 = require("./window-position");
const app_icon_1 = require("./app-icon");
const maestro_cli_manager_1 = require("../maestro-cli-manager");
const maestro_cli_1 = require("../../shared/maestro-cli");
/**
 * Creates a window manager for handling BrowserWindows.
 *
 * @param deps - Dependencies for window creation
 * @returns WindowManager instance
 */
function createWindowManager(deps) {
    const { windowStateStore, isDevelopment, preloadPath, rendererProductionUrl, devServerUrl, useNativeTitleBar, autoHideMenuBar, getConfirmQuit, windowRegistry, getIsQuitting, } = deps;
    const maestroCliPath = (0, maestro_cli_manager_1.resolveBundledCliPathSync)();
    const preloadAdditionalArguments = maestroCliPath
        ? [`${maestro_cli_1.MAESTRO_CLI_PATH_ARG_PREFIX}${maestroCliPath}`]
        : [];
    /**
     * Builds the renderer URL for a window. Secondary windows get a
     * `?windowId=<id>` query so the renderer can self-identify; the primary
     * loads the bare URL unchanged.
     */
    const buildEntryUrl = (windowId, isMain) => {
        const base = isDevelopment ? devServerUrl : rendererProductionUrl;
        if (isMain)
            return base;
        const separator = base.includes('?') ? '&' : '?';
        return `${base}${separator}windowId=${encodeURIComponent(windowId)}`;
    };
    /**
     * Shared factory that builds and fully hardens a BrowserWindow. EVERY window
     * (primary and secondary) goes through here so the security hardening,
     * navigation guards, permission handling, crash detection, and off-screen
     * placement guarding are identical. Registry registration and the
     * auto-updater (primary-only) are wired by the callers below.
     */
    const createBrowserWindow = (options) => {
        const { windowId, bounds, isMain } = options;
        // Restore saved window state, discarding off-screen coordinates so the
        // window can never spawn invisible (saved while minimized -> -32000 on
        // Windows, or on an unplugged monitor); fall back to a centered window.
        const rawWidth = bounds?.width ?? defaults_1.WINDOW_STATE_DEFAULTS.width;
        const rawHeight = bounds?.height ?? defaults_1.WINDOW_STATE_DEFAULTS.height;
        // Clamp the size and the minimum size to the target display's work area so
        // the window fits (and can be maximized) on small or heavily-scaled
        // screens, where a fixed 1000x600 minimum can exceed the work area and make
        // native maximize silently no-op. See resolveWindowSizeConstraints.
        const { width, height, minWidth, minHeight } = (0, window_position_1.resolveWindowSizeConstraints)({
            x: bounds?.x,
            y: bounds?.y,
            width: rawWidth,
            height: rawHeight,
        });
        const position = (0, window_position_1.resolveVisibleWindowPosition)({ x: bounds?.x, y: bounds?.y, width, height });
        const linuxWindowIcon = (0, app_icon_1.resolveLinuxWindowIconPath)();
        const browserWindow = new electron_1.BrowserWindow({
            x: position.x,
            y: position.y,
            width,
            height,
            minWidth,
            minHeight,
            backgroundColor: '#0b0b0d',
            // Linux binaries carry no icon; without this the window and taskbar
            // entry draw the generic Electron icon (always for an AppImage).
            ...(linuxWindowIcon ? { icon: linuxWindowIcon } : {}),
            ...(useNativeTitleBar ? {} : { titleBarStyle: 'hiddenInset' }),
            ...(autoHideMenuBar ? { autoHideMenuBar: true } : {}),
            webPreferences: {
                preload: preloadPath,
                additionalArguments: preloadAdditionalArguments,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                spellcheck: true,
                // Embedded browser tabs use Electron's guest webview surface in the renderer.
                webviewTag: true,
            },
        });
        require("../taskbar-unread/service").attach(browserWindow);
        // Restore maximized/fullscreen state after window is created
        if (bounds?.isFullScreen) {
            browserWindow.setFullScreen(true);
        }
        else if (bounds?.isMaximized) {
            browserWindow.maximize();
        }
        // Electron caches the minimum size set at creation, so a display change
        // while the app runs (the user rescales their display, or drags the window
        // to a smaller monitor) would leave a stale minimum that can again exceed
        // the new work area and block maximize. Re-clamp against the window's
        // current display, read from getBounds() which is authoritative once the
        // window exists, so the fix survives live changes.
        //
        // Track the last-applied minimum and only re-assert it when it actually
        // changes. On GTK the `moved` event fires repeatedly through a single drag,
        // so calling setMinimumSize with the same values every tick would be pure
        // churn; the guard collapses it to one call per real change.
        let lastAppliedMinWidth;
        let lastAppliedMinHeight;
        const reclampMinimumSize = () => {
            if (browserWindow.isDestroyed())
                return;
            const { minWidth: nextMinWidth, minHeight: nextMinHeight } = (0, window_position_1.resolveWindowSizeConstraints)(browserWindow.getBounds());
            if (nextMinWidth === lastAppliedMinWidth && nextMinHeight === lastAppliedMinHeight)
                return;
            lastAppliedMinWidth = nextMinWidth;
            lastAppliedMinHeight = nextMinHeight;
            browserWindow.setMinimumSize(nextMinWidth, nextMinHeight);
        };
        // display-metrics-changed fires only when a display's OWN geometry or scale
        // changes, NOT when the window is dragged from a large monitor onto an
        // already-connected smaller one - in that case the stale (larger) minimum
        // would linger and keep blocking maximize on the destination display. So
        // re-clamp on the window's own `moved` event too. The change-guard above
        // absorbs the flood of `moved` events a live drag produces.
        //
        // createBrowserWindow is shared by createSecondaryWindow, so each window
        // registers its own per-window `display-metrics-changed` listener here
        // (removed on 'closed' below). This is intentional: past ~10 concurrent
        // windows Node emits a MaxListenersExceededWarning, which is acceptable.
        electron_1.screen.on('display-metrics-changed', reclampMinimumSize);
        browserWindow.on('moved', reclampMinimumSize);
        browserWindow.on('closed', () => {
            electron_1.screen.removeListener('display-metrics-changed', reclampMinimumSize);
            browserWindow.removeListener('moved', reclampMinimumSize);
        });
        // Re-clamp once now that the window exists. The constraints computed above
        // come from the raw saved x/y, which can resolve against a different display
        // than the window actually opens on (e.g. the Windows -32000 minimized
        // sentinel matches the leftmost display); getBounds() is the truth once the
        // window is real, so this corrects the minimum for the true opening display.
        reclampMinimumSize();
        logger_1.logger.info('Browser window created', 'Window', {
            size: `${width}x${height}`,
            maximized: bounds?.isMaximized ?? false,
            fullScreen: bounds?.isFullScreen ?? false,
            mode: isDevelopment ? 'development' : 'production',
            isMain,
        });
        // Save window state before closing. Only the primary window backs the
        // legacy single-window store; secondary-window persistence rides on the
        // multi-window state wired below.
        if (isMain) {
            const saveLegacySingleWindowState = () => {
                try {
                    const isMaximized = browserWindow.isMaximized();
                    const isFullScreen = browserWindow.isFullScreen();
                    const isMinimized = browserWindow.isMinimized();
                    const savedBounds = browserWindow.getBounds();
                    // Only save bounds when the window is in its normal state. While
                    // minimized, Windows reports bounds of (-32000, -32000), which would
                    // otherwise persist and make the window spawn off-screen next launch.
                    if (!isMaximized && !isFullScreen && !isMinimized) {
                        windowStateStore.set('x', savedBounds.x);
                        windowStateStore.set('y', savedBounds.y);
                        windowStateStore.set('width', savedBounds.width);
                        windowStateStore.set('height', savedBounds.height);
                    }
                    windowStateStore.set('isMaximized', isMaximized);
                    windowStateStore.set('isFullScreen', isFullScreen);
                }
                catch {
                    // Ignore ENFILE/ENOSPC errors during window close - non-critical
                }
            };
            browserWindow.on('close', saveLegacySingleWindowState);
        }
        // Multi-window persistence: keep this window's entry in the persisted
        // MultiWindowState current as the user drags, resizes, or toggles
        // maximize/fullscreen. Debounced so a live drag/resize (which fires a
        // flood of move/resize events) collapses into one store write once the
        // user settles. Each window gets its own debounced closure, so one
        // window's activity never delays another's save. Only wired when a
        // registry is present (the window-state blob is keyed off registered
        // windows); the quit handler still takes the authoritative final snapshot.
        if (windowRegistry) {
            const persistWindowState = (0, debounce_1.debounce)(() => {
                (0, window_state_persistence_1.saveWindowState)(windowStateStore, windowRegistry, windowId);
            }, window_state_persistence_1.WINDOW_STATE_SAVE_DEBOUNCE_MS);
            const PERSIST_EVENTS = [
                'move',
                'resize',
                'maximize',
                'unmaximize',
                'enter-full-screen',
                'leave-full-screen',
            ];
            // Electron types `.on` with a distinct overload per event name, so a
            // union loop variable matches none of them. The cast is safe: every
            // listed event delivers a listener compatible with our `() => void`.
            for (const eventName of PERSIST_EVENTS) {
                browserWindow.on(eventName, persistWindowState);
            }
            // Drop any queued save when the window goes away. The quit handler and
            // later removal-driven saves own the post-close layout; a debounced
            // callback firing after the window left the registry would just no-op.
            browserWindow.on('closed', () => persistWindowState.cancel());
        }
        // Load the app
        const entryUrl = buildEntryUrl(windowId, isMain);
        if (isDevelopment) {
            // Install React DevTools extension in development mode. The extension
            // installs into the shared session, so doing it once for the primary
            // window covers every window.
            if (isMain) {
                Promise.resolve().then(() => __importStar(require('electron-devtools-installer'))).then(({ default: installExtension, REACT_DEVELOPER_TOOLS }) => {
                    installExtension(REACT_DEVELOPER_TOOLS)
                        .then(() => logger_1.logger.info('React DevTools extension installed', 'Window'))
                        .catch((err) => logger_1.logger.warn(`Failed to install React DevTools: ${err.message}`, 'Window'));
                })
                    .catch((err) => logger_1.logger.warn(`Failed to load electron-devtools-installer: ${err.message}`, 'Window'));
            }
            browserWindow.loadURL(entryUrl);
            // DevTools can be opened via Command-K menu instead of automatically on startup
            logger_1.logger.info('Loading development server', 'Window');
        }
        else {
            browserWindow.loadURL(entryUrl);
            logger_1.logger.info('Loading production build', 'Window');
            // Open DevTools in production if DEBUG env var is set
            if (process.env.DEBUG === 'true') {
                browserWindow.webContents.openDevTools();
            }
        }
        // ================================================================
        // Navigation & Window Security Hardening
        // ================================================================
        (0, guest_webview_security_1.attachGuestWebviewSecurity)(browserWindow, preloadPath);
        (0, main_window_navigation_1.attachMainWindowNavigationGuards)(browserWindow, {
            isDevelopment,
            devServerUrl,
            rendererProductionUrl,
            entryUrl,
        });
        (0, spell_check_menu_1.attachSpellCheckContextMenu)(browserWindow);
        browserWindow.on('closed', () => {
            logger_1.logger.info('Browser window closed', 'Window');
        });
        // ================================================================
        // Renderer Process Crash Detection
        // ================================================================
        // These handlers capture crashes that Sentry in the renderer cannot
        // report (because the renderer process is dead or broken).
        (0, window_crash_handlers_1.attachWindowCrashHandlers)(browserWindow, getIsQuitting);
        // Initialize auto-updater (only in production, and only for the primary
        // window - update checks/installs are a single app-wide concern).
        if (isMain) {
            if (!isDevelopment) {
                (0, auto_updater_1.initAutoUpdater)(browserWindow, {
                    onBeforeQuitAndInstall: () => {
                        const confirmQuit = getConfirmQuit?.();
                        confirmQuit?.();
                    },
                });
                logger_1.logger.info('Auto-updater initialized', 'Window');
            }
            else {
                // Register stub handlers in development mode so users get a helpful error
                (0, dev_auto_updater_stubs_1.registerDevAutoUpdaterStubs)();
                logger_1.logger.info('Auto-updater disabled in development mode (stub handlers registered)', 'Window');
            }
        }
        return browserWindow;
    };
    return {
        createWindow: (options) => {
            const sessionIds = options?.sessionIds ?? [];
            // Restore from the saved multi-window primary bounds when restoring a
            // layout; otherwise fall back to the legacy single-window store.
            const bounds = options?.bounds ?? windowStateStore.store;
            // Adopt the saved window id (multi-window restore) so ids stay STABLE
            // across restart and id-keyed state (e.g. a custom window name) reconnects;
            // mint a fresh one for a first-ever launch with no saved layout.
            const windowId = options?.bounds?.id ?? (0, uuid_1.generateUUID)();
            const browserWindow = createBrowserWindow({
                windowId,
                sessionIds,
                bounds,
                isMain: true,
            });
            if (windowRegistry) {
                windowRegistry.create({
                    windowId,
                    browserWindow,
                    sessionIds,
                    isMain: true,
                    name: options?.bounds?.name,
                    // Restore the saved per-window panel-collapse state (undefined on a
                    // fresh launch -> registry defaults to expanded).
                    leftPanelCollapsed: options?.bounds?.leftPanelCollapsed,
                    rightPanelCollapsed: options?.bounds?.rightPanelCollapsed,
                });
                // Keep the registry consistent if the primary closes. On macOS the
                // app stays alive after all windows close and a later `activate`
                // rebuilds a fresh primary, so the stale entry must not linger.
                browserWindow.on('closed', () => {
                    windowRegistry.remove(windowId);
                });
            }
            return browserWindow;
        },
        createSecondaryWindow: (sessionIds, bounds) => {
            // Adopt the saved id on restore so ids stay stable across restart and a
            // custom window name (keyed by id) reconnects; mint fresh otherwise.
            const windowId = bounds?.id ?? (0, uuid_1.generateUUID)();
            const browserWindow = createBrowserWindow({
                windowId,
                sessionIds,
                bounds,
                isMain: false,
            });
            windowRegistry?.create({
                windowId,
                browserWindow,
                sessionIds,
                isMain: false,
                name: bounds?.name,
                // Restore the saved per-window panel-collapse state on layout restore.
                leftPanelCollapsed: bounds?.leftPanelCollapsed,
                rightPanelCollapsed: bounds?.rightPanelCollapsed,
            });
            browserWindow.on('closed', () => {
                // Skip registry work while the app is quitting - the registry is
                // discarded with the process, so reclaiming ownership or emitting a
                // change then is pointless.
                if (getIsQuitting?.() || !windowRegistry)
                    return;
                // Reclaim any agents still owned by this window into the primary so
                // none are ever orphaned, THEN drop the closed window. The reclaim
                // moves broadcast `session-moved` to every live renderer (Phase 5),
                // so the primary's tab strip picks the agents up; a brief toast tells
                // the user where they went.
                const reclaimed = windowRegistry.reclaimSessionsToPrimary(windowId);
                windowRegistry.remove(windowId);
                if (reclaimed && reclaimed.movedSessionIds.length > 0) {
                    notifySessionsReclaimedToPrimary(windowRegistry, reclaimed.movedSessionIds.length);
                }
            });
            return browserWindow;
        },
    };
}
/**
 * Toast the primary window's renderer that agents from a just-closed secondary
 * window were reclaimed into it. Reuses the existing `remote:notifyToast`
 * pipeline (preload `onRemoteNotifyToast` -> renderer `notifyToast`) rather than
 * a bespoke channel. Advisory only: a missing or destroyed primary renderer is
 * a silent no-op.
 */
function notifySessionsReclaimedToPrimary(registry, count) {
    const primary = registry.getPrimary();
    if (!primary || !(0, safe_send_1.isWebContentsAvailable)(primary.browserWindow))
        return;
    const noun = count === 1 ? 'agent' : 'agents';
    primary.browserWindow.webContents.send('remote:notifyToast', {
        title: 'Window closed',
        message: `${count} ${noun} moved to main window`,
        color: 'theme',
    });
}
