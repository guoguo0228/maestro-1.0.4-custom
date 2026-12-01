"use strict";
/**
 * System IPC Handlers
 *
 * This module handles IPC calls for system-level operations:
 * - Dialog: folder selection
 * - Fonts: system font detection
 * - Shells: available shell detection, open external URLs
 * - Tunnel: Cloudflare tunnel management
 * - DevTools: developer tools control
 * - Updates: update checking
 * - Logger: logging operations
 * - Sync: iCloud/custom sync path management
 *
 * Extracted from main/index.ts to improve code organization.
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
exports.registerSystemHandlers = registerSystemHandlers;
exports.setupLoggerEventForwarding = setupLoggerEventForwarding;
const electron_1 = require("electron");
const path = __importStar(require("path"));
const fsSync = __importStar(require("fs"));
const execFile_1 = require("../../utils/execFile");
const getShellPath_1 = require("../../runtime/getShellPath");
const fontDetection_1 = require("../../../shared/fontDetection");
const logger_1 = require("../../utils/logger");
const shellDetector_1 = require("../../utils/shellDetector");
const solidworks_1 = require("./solidworks");
const keil_1 = require("./keil");
const os = __importStar(require("os"));
const solidworks_setup_1 = require("../../engineering/solidworks-setup");
const python_env_1 = require("../../engineering/python-env");
const cliDetection_1 = require("../../utils/cliDetection");
const update_checker_1 = require("../../update-checker");
const checkin_1 = require("../../checkin");
const auto_updater_1 = require("../../auto-updater");
const live_mode_1 = require("../../web-server/live-mode");
const power_manager_1 = require("../../power-manager");
const app_menu_1 = require("../../app-menu");
const sentry_1 = require("../../utils/sentry");
const safe_send_1 = require("../../utils/safe-send");
const syncPath_1 = require("../../../shared/syncPath");
const platformDetection_1 = require("../../../shared/platformDetection");
/**
 * `shell.openPath` that always settles.
 *
 * On Linux, Electron's `platform_util::OpenPath` launches `xdg-open` with
 * `wait_for_exit = false` and never runs its completion callback, so the promise
 * `shell.openPath` returns there never resolves (Electron 41,
 * `shell/common/platform_util_linux.cc`). An IPC handler that awaits it never
 * replies; once the pending invoke is garbage-collected the renderer gets
 * "Error invoking remote method 'shell:openPath': reply was never sent"
 * (MAESTRO-QH, Linux only). Linux reports nothing either way, so there it is
 * fired and reported as launched; macOS and Windows still return the real
 * error message.
 */
function openPathSettled(target) {
    if ((0, platformDetection_1.isLinux)()) {
        void electron_1.shell.openPath(target);
        return Promise.resolve('');
    }
    return electron_1.shell.openPath(target);
}
/**
 * The directory an update replaces: the folder holding the executable, or on
 * macOS the `.app` bundle around it (the updater swaps the whole bundle).
 */
function getInstallDir(app) {
    const exeDir = path.dirname(app.getPath('exe'));
    if ((0, platformDetection_1.isMacOS)()) {
        const bundle = /^(.*?\.app)(?:\/|$)/.exec(exeDir);
        if (bundle)
            return bundle[1];
    }
    return exeDir;
}
/**
 * Decode a data URL into a NativeImage for the clipboard.
 *
 * `nativeImage.createFromDataURL()` trusts the DECLARED media type and accepts
 * only `image/png` and `image/jpeg`, so a JPEG announced as `image/jpg` decodes
 * to an empty image and the copy silently degrades to pasting the data URL as
 * text. Every producer here should emit a canonical type (see
 * `getImageMimeType`), but the clipboard follows the BYTES rather than the
 * label: on an empty decode the base64 payload is handed to
 * `createFromBuffer`, which sniffs the PNG/JPEG magic itself.
 *
 * Formats Chromium's image decoder does not expose to nativeImage (webp, gif)
 * still come back empty - the renderer rasterizes those to PNG before it gets
 * here.
 */
function decodeClipboardImage(dataUrl) {
    const direct = electron_1.nativeImage.createFromDataURL(dataUrl);
    if (!direct.isEmpty())
        return direct;
    const comma = dataUrl.indexOf(',');
    if (comma < 0 || !/^data:[^,]*;base64$/i.test(dataUrl.slice(0, comma))) {
        return direct;
    }
    return electron_1.nativeImage.createFromBuffer(Buffer.from(dataUrl.slice(comma + 1), 'base64'));
}
/**
 * Register all system-related IPC handlers.
 */
function registerSystemHandlers(deps) {
    const { getMainWindow, app, settingsStore, tunnelManager, getWebServer } = deps;
    electron_1.ipcMain.handle('engineering:status', () => (0, solidworks_1.inspectSolidWorks)());
    electron_1.ipcMain.handle('engineering:launch', () => (0, solidworks_1.inspectSolidWorks)(true));
    (0, keil_1.registerKeilHandlers)();
    const sendEngineeringProgress = (payload) => {
        const win = getMainWindow();
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            win.webContents.send('engineering:setupProgress', payload);
        }
    };
    const solidworksSetup = (0, solidworks_setup_1.createSolidWorksSetup)({
        inspectSolidWorks: solidworks_1.inspectSolidWorks,
        homeDir: os.homedir(),
        resourcesPath: process.resourcesPath,
        settingsStore,
        logger: logger_1.logger,
        knownPythons: [
            process.env.SOLIDWORKS_MCP_PYTHON,
            process.env.LOCALAPPDATA
                ? path.join(process.env.LOCALAPPDATA, 'Maestro', 'solidworks-mcp-venv', 'Scripts', 'python.exe')
                : null,
            'D:\\Codex\\tools\\solidworks-mcp-venv\\Scripts\\python.exe',
        ].filter(Boolean),
        serverCandidates: [
            'D:\\Codex\\tools\\solidworks-automation-v2.2.0\\mcp-server\\server.py',
        ],
        onProgress: sendEngineeringProgress,
    });
    electron_1.ipcMain.handle('engineering:setupStatus', async (_event, options) => {
        const status = await solidworksSetup.getStatus({ force: Boolean(options && options.force) });
        let claimed = false;
        if (options && options.claimPrompt && status.prompt.shouldPrompt) {
            claimed = solidworksSetup.claimPrompt();
        }
        return {
            ...status,
            prompt: { ...status.prompt, claimed, year: status.solidworks.year },
        };
    });
    electron_1.ipcMain.handle('engineering:setupConfigure', (_event, clientIds) => solidworksSetup.configure({ clientIds }));
    electron_1.ipcMain.handle('engineering:setupRemove', (_event, clientIds) => solidworksSetup.remove({ clientIds }));
    electron_1.ipcMain.handle('engineering:setupPrompt', (_event, action) => solidworksSetup.notePrompt(action));
    electron_1.ipcMain.handle('engineering:setupInstallPython', () => (0, python_env_1.installPythonWithWinget)({ onProgress: sendEngineeringProgress }));
    // Startup detection can race a slow renderer: bind to did-finish-load and
    // wait a beat, and ALSO let the renderer query + claim on mount. claimPrompt()
    // makes the two paths mutually exclusive, so the dialog is never shown twice.
    const scheduleEngineeringStartupCheck = () => {
        const run = (win) => {
            setTimeout(async () => {
                try {
                    const status = await solidworksSetup.getStatus();
                    if (!status.prompt.shouldPrompt) return;
                    if (!solidworksSetup.claimPrompt()) return;
                    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
                    win.webContents.send('engineering:setupPromptRequest', {
                        ...status.prompt,
                        year: status.solidworks.year,
                    });
                }
                catch (error) {
                    logger_1.logger.warn(`[SolidWorks] 启动检测失败: ${error.message}`, 'Engineering');
                }
            }, 1200).unref?.();
        };
        const tryBind = () => {
            const win = getMainWindow();
            if (!win || win.isDestroyed()) return false;
            if (win.webContents.isLoadingMainFrame()) {
                win.webContents.once('did-finish-load', () => run(win));
            }
            else {
                run(win);
            }
            return true;
        };
        if (tryBind()) return;
        const timer = setInterval(() => {
            if (tryBind()) clearInterval(timer);
        }, 500);
        timer.unref?.();
        setTimeout(() => clearInterval(timer), 60000).unref?.();
    };
    scheduleEngineeringStartupCheck();
    // ============ Dialog Handlers ============
    // Folder selection dialog
    // Wrapped in try-catch to ensure a reply is always sent, even if the window
    // is closed while the dialog is open or other unexpected errors occur.
    // Fixes MAESTRO-58: "reply was never sent"
    electron_1.ipcMain.handle('dialog:selectFolder', async () => {
        try {
            const mainWindow = getMainWindow();
            if (!mainWindow || mainWindow.isDestroyed())
                return null;
            const result = await electron_1.dialog.showOpenDialog(mainWindow, {
                properties: ['openDirectory', 'createDirectory'],
                title: 'Select Working Directory',
            });
            if (result.canceled || result.filePaths.length === 0) {
                return null;
            }
            return result.filePaths[0];
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            // Log the error but return null to ensure IPC reply is sent
            logger_1.logger.error('dialog:selectFolder failed', 'Dialog', { error });
            return null;
        }
    });
    // File save dialog
    electron_1.ipcMain.handle('dialog:saveFile', async (_event, options) => {
        const mainWindow = getMainWindow();
        if (!mainWindow)
            return null;
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
            defaultPath: options.defaultPath,
            filters: options.filters,
            title: options.title ?? 'Save File',
        });
        if (result.canceled || !result.filePath) {
            return null;
        }
        return result.filePath;
    });
    // ============ Font Detection Handlers ============
    // Font detection
    electron_1.ipcMain.handle('fonts:detect', async () => {
        // fc-list is fontconfig, which ships with essentially no macOS or Windows
        // install - it is present on a dev Mac only because Homebrew pulled it in
        // as a dependency. It was also being executed with the GUI process PATH,
        // which does not include /opt/homebrew/bin, so even a machine that HAS it
        // failed once the app was packaged. Both failures returned the hard-coded
        // list silently, and the picker then annotated genuinely-installed fonts
        // "(Not Found)".
        //
        // The renderer now tries Chromium's Local Font Access API first (native,
        // cross-platform, no external binary) and only falls back to here. This
        // handler keeps fc-list for Linux, where fontconfig IS the system font
        // database, and now runs it with the login-shell PATH.
        try {
            const shellPath = (0, getShellPath_1.peekShellPath)();
            const env = shellPath ? { ...process.env, PATH: shellPath } : undefined;
            const result = await (0, execFile_1.execFileNoThrow)('fc-list', [':', 'family'], undefined, { env });
            if (result.exitCode === 0 && result.stdout) {
                // fc-list prints comma-separated aliases per family ("DejaVu Sans,
                // DejaVu Sans Book"). Splitting on the comma recovers each real name;
                // the previous parse kept the whole line, so a family with aliases
                // never matched a picker entry by name.
                const fonts = new Set();
                for (const line of result.stdout.split('\n')) {
                    for (const alias of line.split(',')) {
                        const name = alias.trim();
                        if (name)
                            fonts.add(name);
                    }
                }
                if (fonts.size > 0) {
                    return { fonts: [...fonts], source: 'fc-list', reliable: true };
                }
            }
            logger_1.logger.info('Font detection: fc-list unavailable, availability unknown', 'Fonts', {
                exitCode: result.exitCode,
                hadShellPath: Boolean(shellPath),
            });
            return (0, fontDetection_1.fallbackFontResult)('fontconfig (fc-list) is not installed on this system');
        }
        catch (error) {
            // Not reported to Sentry: on macOS and Windows a missing fc-list is the
            // EXPECTED path, not an anomaly, and the renderer has already tried the
            // native API by the time it asks us.
            logger_1.logger.info('Font detection: fc-list threw, availability unknown', 'Fonts', {
                reason: error instanceof Error ? error.message : String(error),
            });
            return (0, fontDetection_1.fallbackFontResult)('the system font list could not be read');
        }
    });
    // ============ Shell Detection Handlers ============
    // Shell detection
    electron_1.ipcMain.handle('shells:detect', async () => {
        try {
            logger_1.logger.info('Detecting available shells', 'ShellDetector');
            const shells = await (0, shellDetector_1.detectShells)();
            logger_1.logger.info(`Detected ${shells.filter((s) => s.available).length} available shells`, 'ShellDetector', {
                shells: shells.filter((s) => s.available).map((s) => s.id),
            });
            return shells;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Shell detection error', 'ShellDetector', error);
            // Return default shell list with all marked as unavailable
            return [
                { id: 'zsh', name: 'Zsh', available: false },
                { id: 'bash', name: 'Bash', available: false },
                { id: 'sh', name: 'Bourne Shell (sh)', available: false },
                { id: 'fish', name: 'Fish', available: false },
                { id: 'tcsh', name: 'Tcsh', available: false },
            ];
        }
    });
    // Shell operations - open external URLs
    //
    // `clickup:` lets a ClickUp task link open the native desktop app instead of a browser tab. ClickUp
    // registers the scheme (CFBundleURLSchemes) but declares no associated-domains, so macOS universal links
    // never redirect app.clickup.com on their own - the scheme is the only route to the app, and this
    // allowlist was the one thing standing in the way.
    //
    // Safe on the same grounds that already admit `mailto:`: the OS hands the URL to whichever app claims the
    // scheme, with no code execution here, and unlike `file:` (handled above) it cannot reach the filesystem.
    // The vectors this list exists to stop, `javascript:` and `data:`, remain blocked.
    const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:', 'clickup:'];
    electron_1.ipcMain.handle('shell:openExternal', async (_event, url) => {
        // Validate URL before opening - Fixes MAESTRO-1S
        if (!url || typeof url !== 'string') {
            throw new Error('Invalid URL: URL must be a non-empty string');
        }
        let parsed;
        try {
            parsed = new URL(url);
        }
        catch {
            // Detect absolute file paths and redirect to openPath - Fixes MAESTRO-FN/FA/F4
            if (path.isAbsolute(url)) {
                if (fsSync.existsSync(url)) {
                    const errorMessage = await openPathSettled(url);
                    if (errorMessage) {
                        throw new Error(errorMessage);
                    }
                    return;
                }
                throw new Error(`Path does not exist: ${url}`);
            }
            // Relative paths (LICENSE, ./README.md, vscode/**) are not actionable - log and return
            logger_1.logger.warn(`Ignored non-URL string passed to openExternal: "${url}"`, 'Shell');
            return;
        }
        // Redirect file:// URLs to shell.openPath instead of rejecting - Fixes MAESTRO-9M
        if (parsed.protocol === 'file:') {
            const filePath = decodeURIComponent(parsed.pathname);
            if (!fsSync.existsSync(filePath)) {
                throw new Error(`Path does not exist: ${filePath}`);
            }
            const errorMessage = await openPathSettled(filePath);
            if (errorMessage) {
                throw new Error(errorMessage);
            }
            return;
        }
        if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
            throw new Error(`Protocol not allowed: ${parsed.protocol}`);
        }
        try {
            await electron_1.shell.openExternal(url);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (message.includes('Launch Services') || message.includes('No application')) {
                // Fixes MAESTRO-3Q: macOS has no handler for this URL scheme/file type.
                logger_1.logger.warn(`No application found to open "${url}"`, 'Shell', { error: message });
                return;
            }
            throw err;
        }
    });
    // Shell operations - move item to system trash
    electron_1.ipcMain.handle('shell:trashItem', async (_event, itemPath) => {
        if (!itemPath || typeof itemPath !== 'string') {
            throw new Error('Invalid path: path must be a non-empty string');
        }
        // Resolve to absolute path and verify it exists
        const absolutePath = path.resolve(itemPath);
        // Path missing → user's intent (delete) is already satisfied; no-op gracefully
        // rather than rejecting the IPC promise, which surfaces as an unhandled
        // rejection in the renderer. Fixes MAESTRO-JD/JC.
        if (!fsSync.existsSync(absolutePath)) {
            logger_1.logger.warn(`shell:trashItem - path does not exist: ${absolutePath}`, 'Shell');
            return;
        }
        try {
            await electron_1.shell.trashItem(absolutePath);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // User or system cancelled the trash operation - not a real error
            // Fixes MAESTRO-A4
            if (message.includes('aborted') ||
                message.includes('cancelled') ||
                message.includes('canceled')) {
                logger_1.logger.debug(`Trash operation cancelled for ${absolutePath}`, 'Shell');
                return;
            }
            throw error;
        }
    });
    // Shell operations - reveal item in system file manager (Finder on macOS, Explorer on Windows)
    electron_1.ipcMain.handle('shell:showItemInFolder', async (_event, itemPath) => {
        if (!itemPath || typeof itemPath !== 'string') {
            throw new Error('Invalid path: path must be a non-empty string');
        }
        // Resolve to absolute path and verify it exists
        const absolutePath = path.resolve(itemPath);
        // Stale path → log + return rather than rejecting the IPC, which produces
        // noisy unhandled rejections from fire-and-forget callers in the renderer.
        // Mirrors the shell:openPath fix (MAESTRO-B3). Fixes MAESTRO-K1/HN/HS.
        if (!fsSync.existsSync(absolutePath)) {
            logger_1.logger.warn(`shell:showItemInFolder - path does not exist: ${absolutePath}`, 'Shell');
            return;
        }
        electron_1.shell.showItemInFolder(absolutePath);
    });
    // Shell operations - open file/folder in default application
    electron_1.ipcMain.handle('shell:openPath', async (_event, itemPath) => {
        if (!itemPath || typeof itemPath !== 'string') {
            throw new Error('Invalid path: path must be a non-empty string');
        }
        const absolutePath = path.resolve(itemPath);
        if (!fsSync.existsSync(absolutePath)) {
            // Path doesn't exist - log and return gracefully since many callers
            // fire-and-forget without catching. Fixes MAESTRO-B3
            logger_1.logger.warn(`shell:openPath - path does not exist: ${absolutePath}`, 'Shell');
            return;
        }
        const errorMessage = await openPathSettled(absolutePath);
        if (errorMessage) {
            logger_1.logger.warn(`shell:openPath failed for ${absolutePath}: ${errorMessage}`, 'Shell');
        }
    });
    // Clipboard operations - copy text/image to system clipboard via Electron native API
    electron_1.ipcMain.handle('clipboard:writeText', async (_event, text) => {
        if (typeof text !== 'string') {
            throw new Error('Invalid clipboard text: must be a string');
        }
        electron_1.clipboard.writeText(text);
    });
    electron_1.ipcMain.handle('clipboard:writeImage', async (_event, dataUrl) => {
        if (!dataUrl || typeof dataUrl !== 'string') {
            throw new Error('Invalid data URL: must be a non-empty string');
        }
        const img = decodeClipboardImage(dataUrl);
        if (img.isEmpty()) {
            throw new Error('Failed to create image from data URL');
        }
        electron_1.clipboard.writeImage(img);
    });
    // Read image from system clipboard. Returns a PNG data URL, or null when
    // the clipboard does not currently hold an image.
    electron_1.ipcMain.handle('clipboard:readImage', async () => {
        const img = electron_1.clipboard.readImage();
        if (img.isEmpty())
            return null;
        return img.toDataURL();
    });
    // ============ Page Capture ============
    // Screenshot the calling window exactly as it is painted, as a PNG data URL.
    // `rect` (CSS pixels, viewport-relative) narrows the shot to one region;
    // omit it for the whole page. Captures from the SENDER rather than the main
    // window so a graph opened in a second window shoots itself, not window one.
    electron_1.ipcMain.handle('window:capturePage', async (event, rect) => {
        const contents = event.sender;
        if (!contents || contents.isDestroyed())
            return null;
        // getBoundingClientRect() hands back floats; Chromium wants whole
        // DIPs and answers an out-of-range rect with an empty image, so the
        // region is rounded and clamped before it goes over.
        let area;
        if (rect) {
            const x = Math.max(0, Math.floor(rect.x));
            const y = Math.max(0, Math.floor(rect.y));
            area = {
                x,
                y,
                width: Math.floor(rect.x + rect.width) - x,
                height: Math.floor(rect.y + rect.height) - y,
            };
            if (area.width <= 0 || area.height <= 0)
                return null;
        }
        const image = area ? await contents.capturePage(area) : await contents.capturePage();
        if (image.isEmpty())
            return null;
        return image.toDataURL();
    });
    // ============ Tunnel Handlers (Cloudflare) ============
    electron_1.ipcMain.handle('tunnel:isCloudflaredInstalled', async () => {
        return await (0, cliDetection_1.isCloudflaredInstalled)();
    });
    // Start/stop/status share one implementation with `maestro-cli live tunnel`
    // through the Live Mode service.
    electron_1.ipcMain.handle('tunnel:start', async () => (0, live_mode_1.startTunnel)(getWebServer(), tunnelManager));
    electron_1.ipcMain.handle('tunnel:stop', async () => (0, live_mode_1.stopTunnel)(getWebServer(), tunnelManager));
    electron_1.ipcMain.handle('tunnel:getStatus', async () => (0, live_mode_1.getTunnelState)(getWebServer(), tunnelManager));
    // ============ DevTools Handlers ============
    electron_1.ipcMain.handle('devtools:open', async () => {
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.openDevTools();
        }
    });
    electron_1.ipcMain.handle('devtools:close', async () => {
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.closeDevTools();
        }
    });
    electron_1.ipcMain.handle('devtools:toggle', async () => {
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.webContents.isDevToolsOpened()) {
                mainWindow.webContents.closeDevTools();
            }
            else {
                mainWindow.webContents.openDevTools();
            }
        }
    });
    // ============ Application Menu Handlers ============
    // The renderer owns the shortcut map (bundled defaults merged with the
    // user's remaps), so it pushes the merged bindings here on mount and on
    // every change. The menu is rebuilt so the accelerators it displays match
    // what is actually bound. Display only - see src/main/app-menu.ts.
    electron_1.ipcMain.on('menu:setShortcutKeys', (_event, keys) => {
        (0, app_menu_1.setMenuShortcutKeys)(keys);
    });
    // ============ Update Check Handler ============
    electron_1.ipcMain.handle('updates:check', async (_event, includePrerelease = false) => {
        const currentVersion = app.getVersion();
        return (0, update_checker_1.checkForUpdates)(currentVersion, includePrerelease);
    });
    // Anonymous DAU/MAU check-in ping. Fired by the renderer alongside the update
    // check, gated by the same "check for updates" preference. Fire-and-forget:
    // we kick it off and return immediately so it never blocks the update check,
    // and sendCheckin swallows all failures internally.
    electron_1.ipcMain.handle('updates:checkin', async () => {
        // Resolve the active theme id best-effort so we can measure theme
        // popularity. The store is seeded with the default ('dracula'), so this
        // returns a value for every user. Never let it block or throw the ping.
        let theme;
        try {
            const value = settingsStore.get('activeThemeId');
            if (typeof value === 'string')
                theme = value;
        }
        catch {
            theme = undefined;
        }
        void (0, checkin_1.sendCheckin)(app, theme);
    });
    // Set whether to allow prerelease updates (for electron-updater)
    electron_1.ipcMain.handle('updates:setAllowPrerelease', async (_event, allow) => {
        (0, auto_updater_1.setAllowPrerelease)(allow);
    });
    // ============ Logger Handlers ============
    electron_1.ipcMain.handle('logger:log', async (_event, level, message, context, data) => {
        const logLevel = level;
        switch (logLevel) {
            case 'debug':
                logger_1.logger.debug(message, context, data);
                break;
            case 'info':
                logger_1.logger.info(message, context, data);
                break;
            case 'warn':
                logger_1.logger.warn(message, context, data);
                break;
            case 'error':
                logger_1.logger.error(message, context, data);
                break;
            case 'toast':
                logger_1.logger.toast(message, context, data);
                break;
            case 'autorun':
                logger_1.logger.autorun(message, context, data);
                break;
            default:
                // Log unknown levels as info to prevent silent failures
                logger_1.logger.info(`[${level}] ${message}`, context, data);
                break;
        }
    });
    electron_1.ipcMain.handle('logger:getLogs', async (_event, filter) => {
        const typedFilter = filter
            ? {
                level: filter.level,
                context: filter.context,
                limit: filter.limit,
            }
            : undefined;
        return logger_1.logger.getLogs(typedFilter);
    });
    electron_1.ipcMain.handle('logger:clearLogs', async () => {
        logger_1.logger.clearLogs();
    });
    electron_1.ipcMain.handle('logger:setLogLevel', async (_event, level) => {
        const logLevel = level;
        logger_1.logger.setLogLevel(logLevel);
        settingsStore.set('logLevel', logLevel);
    });
    electron_1.ipcMain.handle('logger:getLogLevel', async () => {
        return logger_1.logger.getLogLevel();
    });
    electron_1.ipcMain.handle('logger:setMaxLogBuffer', async (_event, max) => {
        logger_1.logger.setMaxLogBuffer(max);
        settingsStore.set('maxLogBuffer', max);
    });
    electron_1.ipcMain.handle('logger:getMaxLogBuffer', async () => {
        return logger_1.logger.getMaxLogBuffer();
    });
    // Get the path to the debug log file (useful for Windows debugging)
    electron_1.ipcMain.handle('logger:getLogFilePath', async () => {
        return logger_1.logger.getLogFilePath();
    });
    // Check if file logging is enabled
    electron_1.ipcMain.handle('logger:isFileLoggingEnabled', async () => {
        return logger_1.logger.isFileLoggingEnabled();
    });
    // Enable file logging (automatically enabled on Windows)
    electron_1.ipcMain.handle('logger:enableFileLogging', async () => {
        logger_1.logger.enableFileLogging();
    });
    // ============ Sync (Custom Storage Location) Handlers ============
    // List of settings files that should be migrated
    const SETTINGS_FILES = [
        'maestro-settings.json',
        'maestro-sessions.json',
        'maestro-groups.json',
        'maestro-agent-configs.json',
        'maestro-claude-session-origins.json',
    ];
    // Get the default storage path
    electron_1.ipcMain.handle('sync:getDefaultPath', async () => {
        return app.getPath('userData');
    });
    // Get current sync settings
    electron_1.ipcMain.handle('sync:getSettings', async () => {
        if (!deps.bootstrapStore) {
            return { customSyncPath: undefined };
        }
        return {
            customSyncPath: deps.bootstrapStore.get('customSyncPath') || undefined,
        };
    });
    // Get current storage location (either custom or default)
    electron_1.ipcMain.handle('sync:getCurrentStoragePath', async () => {
        if (!deps.bootstrapStore) {
            return app.getPath('userData');
        }
        const customPath = deps.bootstrapStore.get('customSyncPath');
        return customPath || app.getPath('userData');
    });
    // Select custom sync folder via dialog
    electron_1.ipcMain.handle('sync:selectSyncFolder', async () => {
        const mainWindow = getMainWindow();
        if (!mainWindow)
            return null;
        const result = await electron_1.dialog.showOpenDialog(mainWindow, {
            properties: ['openDirectory', 'createDirectory'],
            title: 'Select Settings Folder',
            message: 'Choose a folder for Maestro settings. Use a synced folder (iCloud Drive, Dropbox, OneDrive) to share settings across devices.',
        });
        if (result.canceled || result.filePaths.length === 0) {
            return null;
        }
        return result.filePaths[0];
    });
    // Set custom sync path and migrate settings
    electron_1.ipcMain.handle('sync:setCustomPath', async (_event, newPath) => {
        if (!deps.bootstrapStore) {
            return { success: false, error: 'Bootstrap store not available' };
        }
        const defaultPath = app.getPath('userData');
        const installDir = getInstallDir(app);
        const validate = value => (0, syncPath_1.validateSyncPathGuarded)(value, installDir, { verifyWritable: false });
        const reset = newPath == null || newPath === '';
        const target = reset ? { valid: true, resolvedPath: defaultPath } : validate(newPath);
        if (!target.valid) {
            return { success: false, error: target.reason };
        }
        const targetPath = target.resolvedPath;
        const currentCustomPath = deps.bootstrapStore.get('customSyncPath');
        const current = currentCustomPath && validate(currentCustomPath);
        const currentPath = current?.valid ? current.resolvedPath : defaultPath;
        if (path.relative(currentPath, targetPath) === '') {
            if (reset && currentCustomPath) deps.bootstrapStore.delete('customSyncPath');
            return { success: true, migrated: 0 };
        }
        // Ensure target directory exists
        if (!fsSync.existsSync(targetPath)) {
            try {
                fsSync.mkdirSync(targetPath, { recursive: true });
            }
            catch {
                return { success: false, error: `Cannot create directory: ${targetPath}` };
            }
        }
        try {
            fsSync.accessSync(targetPath, fsSync.constants.W_OK);
        }
        catch {
            return { success: false, error: 'Storage directory is not writable' };
        }
        // Migrate settings files
        let migratedCount = 0;
        const errors = [];
        for (const file of SETTINGS_FILES) {
            const sourcePath = path.join(currentPath, file);
            const destPath = path.join(targetPath, file);
            try {
                const source = fsSync.lstatSync(sourcePath, { throwIfNoEntry: false });
                if (source) {
                    const dest = fsSync.lstatSync(destPath, { throwIfNoEntry: false });
                    // Migrate only the store files themselves, including in an existing destination.
                    if (!source.isFile() || source.nlink !== 1 || (dest && (!dest.isFile() || dest.nlink !== 1))) {
                        throw new Error('Storage migration requires individual regular files');
                    }
                    if (dest) {
                        // Read both files to compare
                        const sourceContent = fsSync.readFileSync(sourcePath, 'utf-8');
                        const destContent = fsSync.readFileSync(destPath, 'utf-8');
                        if (sourceContent !== destContent) {
                            // Backup existing destination file
                            const backupPath = destPath + '.backup.' + Date.now();
                            fsSync.copyFileSync(destPath, backupPath, fsSync.constants.COPYFILE_EXCL);
                            logger_1.logger.info(`Backed up existing ${file} to ${backupPath}`, 'Sync');
                        }
                    }
                    // Copy file to new location
                    fsSync.copyFileSync(sourcePath, destPath);
                    migratedCount++;
                    logger_1.logger.info(`Migrated ${file} to ${targetPath}`, 'Sync');
                }
            }
            catch (error) {
                const errMsg = error instanceof Error ? error.message : String(error);
                errors.push(`Failed to migrate ${file}: ${errMsg}`);
                logger_1.logger.error(`Failed to migrate ${file}`, 'Sync', error);
            }
        }
        if (errors.length) {
            return { success: false, migrated: migratedCount, errors };
        }
        // Record the same physical path that received the settings.
        if (!reset) {
            deps.bootstrapStore.set('customSyncPath', targetPath);
        }
        else {
            deps.bootstrapStore.delete('customSyncPath');
        }
        // Clear the old iCloudSyncEnabled flag if it exists (legacy cleanup)
        if (deps.bootstrapStore.get('iCloudSyncEnabled')) {
            deps.bootstrapStore.delete('iCloudSyncEnabled');
        }
        logger_1.logger.info(`Storage location changed to ${targetPath}, migrated ${migratedCount} files`, 'Sync');
        return {
            success: true,
            migrated: migratedCount,
            requiresRestart: true,
        };
    });
    // ============ Power Management Handlers ============
    // Load saved preference and enable power manager if it was enabled
    const savedPreventSleep = settingsStore.get('preventSleepEnabled');
    if (savedPreventSleep === true) {
        power_manager_1.powerManager.setEnabled(true);
        logger_1.logger.info('Sleep prevention restored from settings', 'PowerManager');
    }
    const savedKeepDisplayAwake = settingsStore.get('preventDisplaySleepEnabled');
    if (savedKeepDisplayAwake === true) {
        power_manager_1.powerManager.setKeepDisplayAwake(true);
        logger_1.logger.info('Display sleep prevention restored from settings', 'PowerManager');
    }
    // Set whether sleep prevention is enabled
    electron_1.ipcMain.handle('power:setEnabled', async (_event, enabled) => {
        power_manager_1.powerManager.setEnabled(enabled);
        settingsStore.set('preventSleepEnabled', enabled);
    });
    // Check if sleep prevention is enabled
    electron_1.ipcMain.handle('power:isEnabled', async () => {
        return power_manager_1.powerManager.isEnabled();
    });
    // Lift blockers to prevent-display-sleep (screen saver / lock / idle logout)
    electron_1.ipcMain.handle('power:setKeepDisplayAwake', async (_event, keepAwake) => {
        power_manager_1.powerManager.setKeepDisplayAwake(keepAwake);
        settingsStore.set('preventDisplaySleepEnabled', keepAwake);
    });
    // Get current power management status
    electron_1.ipcMain.handle('power:getStatus', async () => {
        return power_manager_1.powerManager.getStatus();
    });
    // Add a reason to block sleep (for renderer to signal auto-run, etc.)
    electron_1.ipcMain.handle('power:addReason', async (_event, reason) => {
        power_manager_1.powerManager.addBlockReason(reason);
    });
    // Remove a reason for blocking sleep
    electron_1.ipcMain.handle('power:removeReason', async (_event, reason) => {
        power_manager_1.powerManager.removeBlockReason(reason);
    });
}
/**
 * How long to coalesce log entries before forwarding them to the renderer.
 * Each `webContents.send` carries fixed serialization overhead, so buffering
 * burst output (debug mode, noisy components) materially reduces IPC pressure.
 */
const LOGGER_FORWARD_FLUSH_INTERVAL_MS = 50;
/** Hard cap on buffered entries - flush early if we exceed this size. */
const LOGGER_FORWARD_FLUSH_SIZE = 100;
/**
 * Setup logger event forwarding to renderer.
 * This should be called after the main window is created.
 *
 * Entries are buffered and dispatched in batches via `logger:newLogBatch`
 * to amortize IPC serialization overhead. The preload layer fans batches
 * out to per-entry consumers so the public API stays single-entry.
 */
function setupLoggerEventForwarding(getMainWindow) {
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    let buffer = [];
    let flushTimer = null;
    const flush = () => {
        if (flushTimer) {
            clearTimeout(flushTimer);
            flushTimer = null;
        }
        if (buffer.length === 0)
            return;
        const batch = buffer;
        buffer = [];
        // safeSend handles null/destroyed windows and fans the batch out to
        // web-desktop bridge clients so remote log viewers stay in sync.
        safeSend('logger:newLogBatch', batch);
    };
    logger_1.logger.on('newLog', (entry) => {
        buffer.push(entry);
        if (buffer.length >= LOGGER_FORWARD_FLUSH_SIZE) {
            flush();
            return;
        }
        if (!flushTimer) {
            flushTimer = setTimeout(flush, LOGGER_FORWARD_FLUSH_INTERVAL_MS);
        }
    });
}
