"use strict";
/**
 * Preload API for system operations
 *
 * Provides the window.maestro.dialog, fonts, shells, shell, tunnel, sync, devtools, power, updates, app namespaces
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDialogApi = createDialogApi;
exports.createFontsApi = createFontsApi;
exports.createShellsApi = createShellsApi;
exports.createShellApi = createShellApi;
exports.createTunnelApi = createTunnelApi;
exports.createSyncApi = createSyncApi;
exports.createDevtoolsApi = createDevtoolsApi;
exports.createPowerApi = createPowerApi;
exports.createUpdatesApi = createUpdatesApi;
exports.createAppApi = createAppApi;
const electron_1 = require("electron");
/**
 * Creates the dialog API object for preload exposure
 */
function createDialogApi() {
    return {
        selectFolder: () => electron_1.ipcRenderer.invoke('dialog:selectFolder'),
        saveFile: (options) => electron_1.ipcRenderer.invoke('dialog:saveFile', options),
    };
}
/**
 * Creates the fonts API object for preload exposure
 */
function createFontsApi() {
    return {
        detect: () => electron_1.ipcRenderer.invoke('fonts:detect'),
    };
}
/**
 * Creates the shells API object for preload exposure
 */
function createShellsApi() {
    return {
        detect: () => electron_1.ipcRenderer.invoke('shells:detect'),
    };
}
/**
 * Creates the shell API object for preload exposure
 */
function createShellApi() {
    return {
        openExternal: (url) => electron_1.ipcRenderer.invoke('shell:openExternal', url),
        openPath: (itemPath) => electron_1.ipcRenderer.invoke('shell:openPath', itemPath),
        trashItem: (itemPath) => electron_1.ipcRenderer.invoke('shell:trashItem', itemPath),
        showItemInFolder: (itemPath) => electron_1.ipcRenderer.invoke('shell:showItemInFolder', itemPath),
        copyTextToClipboard: (text) => electron_1.ipcRenderer.invoke('clipboard:writeText', text),
        copyImageToClipboard: (dataUrl) => electron_1.ipcRenderer.invoke('clipboard:writeImage', dataUrl),
        readImageFromClipboard: () => electron_1.ipcRenderer.invoke('clipboard:readImage'),
        /**
         * Screenshot this window as a PNG data URL. `rect` (CSS pixels, relative
         * to the viewport) limits the shot to one region. Resolves to null when
         * there is nothing to capture.
         */
        capturePage: (rect) => electron_1.ipcRenderer.invoke('window:capturePage', rect),
    };
}
/**
 * Creates the tunnel API object for preload exposure
 */
function createTunnelApi() {
    return {
        isCloudflaredInstalled: () => electron_1.ipcRenderer.invoke('tunnel:isCloudflaredInstalled'),
        start: () => electron_1.ipcRenderer.invoke('tunnel:start'),
        stop: () => electron_1.ipcRenderer.invoke('tunnel:stop'),
        getStatus: () => electron_1.ipcRenderer.invoke('tunnel:getStatus'),
    };
}
/**
 * Creates the sync API object for preload exposure
 */
function createSyncApi() {
    return {
        getDefaultPath: () => electron_1.ipcRenderer.invoke('sync:getDefaultPath'),
        getSettings: () => electron_1.ipcRenderer.invoke('sync:getSettings'),
        getCurrentStoragePath: () => electron_1.ipcRenderer.invoke('sync:getCurrentStoragePath'),
        selectSyncFolder: () => electron_1.ipcRenderer.invoke('sync:selectSyncFolder'),
        setCustomPath: (customPath) => electron_1.ipcRenderer.invoke('sync:setCustomPath', customPath),
    };
}
/**
 * Creates the devtools API object for preload exposure
 */
function createDevtoolsApi() {
    return {
        open: () => electron_1.ipcRenderer.invoke('devtools:open'),
        close: () => electron_1.ipcRenderer.invoke('devtools:close'),
        toggle: () => electron_1.ipcRenderer.invoke('devtools:toggle'),
    };
}
/**
 * Creates the power API object for preload exposure
 */
function createPowerApi() {
    return {
        setEnabled: (enabled) => electron_1.ipcRenderer.invoke('power:setEnabled', enabled),
        isEnabled: () => electron_1.ipcRenderer.invoke('power:isEnabled'),
        setKeepDisplayAwake: (keepAwake) => electron_1.ipcRenderer.invoke('power:setKeepDisplayAwake', keepAwake),
        getStatus: () => electron_1.ipcRenderer.invoke('power:getStatus'),
        addReason: (reason) => electron_1.ipcRenderer.invoke('power:addReason', reason),
        removeReason: (reason) => electron_1.ipcRenderer.invoke('power:removeReason', reason),
    };
}
/**
 * Creates the updates API object for preload exposure
 */
function createUpdatesApi() {
    return {
        check: (includePrerelease) => electron_1.ipcRenderer.invoke('updates:check', includePrerelease),
        checkin: () => electron_1.ipcRenderer.invoke('updates:checkin'),
        download: (targetTag) => electron_1.ipcRenderer.invoke('updates:download', targetTag),
        install: () => electron_1.ipcRenderer.invoke('updates:install'),
        getStatus: () => electron_1.ipcRenderer.invoke('updates:getStatus'),
        onStatus: (callback) => {
            const handler = (_, status) => callback(status);
            electron_1.ipcRenderer.on('updates:status', handler);
            return () => electron_1.ipcRenderer.removeListener('updates:status', handler);
        },
        setAllowPrerelease: (allow) => electron_1.ipcRenderer.invoke('updates:setAllowPrerelease', allow),
    };
}
/**
 * Creates the app lifecycle API object for preload exposure
 */
function createAppApi() {
    return {
        onQuitConfirmationRequest: (callback) => {
            const handler = () => callback();
            electron_1.ipcRenderer.on('app:requestQuitConfirmation', handler);
            return () => electron_1.ipcRenderer.removeListener('app:requestQuitConfirmation', handler);
        },
        confirmQuit: () => {
            electron_1.ipcRenderer.send('app:quitConfirmed');
        },
        cancelQuit: () => {
            electron_1.ipcRenderer.send('app:quitCancelled');
        },
        /**
         * Tell the main process the quit-confirmation modal is now showing and the
         * user is deciding. Disarms the dead-renderer safety timeout so the app
         * doesn't force-quit while the dialog is open.
         */
        quitConfirmationPending: () => {
            electron_1.ipcRenderer.send('app:quitConfirmationPending');
        },
        /**
         * Listen for system resume event (after sleep/suspend)
         * Used to refresh settings that may have been reset during sleep, and to
         * subtract the measured sleep gap from Auto Run durations. `sleptMs` is the
         * gap the main process measured between suspend and resume.
         */
        onSystemResume: (callback) => {
            const handler = (_event, info) => callback({ sleptMs: info?.sleptMs ?? 0 });
            electron_1.ipcRenderer.on('app:systemResume', handler);
            return () => electron_1.ipcRenderer.removeListener('app:systemResume', handler);
        },
        /**
         * Listen for deep link navigation events (maestro:// URLs)
         * Fired when the app is activated via a deep link from OS notification clicks,
         * external apps, or CLI commands.
         */
        /**
         * Listen for keyboard shortcuts forwarded from browser tab webviews.
         * When a webview has focus, keystrokes don't reach the renderer's window
         * event listener, so the main process intercepts them and forwards here.
         */
        onBrowserTabShortcutKey: (callback) => {
            const handler = (_, input) => callback(input);
            electron_1.ipcRenderer.on('browser-tab:shortcutKey', handler);
            return () => electron_1.ipcRenderer.removeListener('browser-tab:shortcutKey', handler);
        },
        onDeepLink: (callback) => {
            const handler = (_, deepLink) => callback(deepLink);
            electron_1.ipcRenderer.on('app:deepLink', handler);
            return () => electron_1.ipcRenderer.removeListener('app:deepLink', handler);
        },
        /**
         * Listen for global hotkey registration failures (e.g. another app already
         * owns the combo). Renderer should surface this to the user so they pick a
         * different key.
         */
        onGlobalHotkeyRegistrationFailed: (callback) => {
            const handler = (_, keys) => callback(keys);
            electron_1.ipcRenderer.on('globalHotkey:registrationFailed', handler);
            return () => electron_1.ipcRenderer.removeListener('globalHotkey:registrationFailed', handler);
        },
        /**
         * Publish the renderer's merged shortcut bindings (bundled defaults plus
         * the user's remaps) so the native application menu can display accurate
         * accelerators next to each item.
         */
        setMenuShortcutKeys: (keys) => {
            electron_1.ipcRenderer.send('menu:setShortcutKeys', keys);
        },
        /**
         * Listen for native application menu clicks. The payload is the shortcut
         * id behind the clicked item; the renderer replays it as a keystroke so
         * menu and keyboard share one dispatch path (see useAppMenuBridge).
         */
        onMenuCommand: (callback) => {
            const handler = (_, shortcutId) => callback(shortcutId);
            electron_1.ipcRenderer.on('menu:command', handler);
            return () => electron_1.ipcRenderer.removeListener('menu:command', handler);
        },
    };
}
