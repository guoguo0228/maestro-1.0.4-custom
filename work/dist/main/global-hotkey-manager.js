"use strict";
/**
 * Global Hotkey Manager
 *
 * Owns the single system-wide "show Maestro" hotkey registered via Electron's
 * globalShortcut API. The setting is stored as a key array (same format as the
 * in-app shortcuts) and translated to an Electron Accelerator at registration
 * time so users can record the hotkey using the same capture UI they already
 * know.
 *
 * Registration failures (OS already bound the combo, accelerator invalid, etc.)
 * are surfaced to the renderer via `globalHotkey:registrationFailed` so the
 * Settings UI can show a toast and the user can pick a different combo.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.keysToAccelerator = keysToAccelerator;
exports.setGlobalShowHotkey = setGlobalShowHotkey;
exports.disposeGlobalHotkey = disposeGlobalHotkey;
exports.initGlobalHotkey = initGlobalHotkey;
const electron_1 = require("electron");
const logger_1 = require("./utils/logger");
const platformDetection_1 = require("../shared/platformDetection");
/**
 * Translate a key array (e.g. ['Meta','Shift','M']) into an Electron
 * Accelerator string (e.g. 'Command+Shift+M').
 *
 * - `Meta` -> `Command` on macOS, `Super` on Windows/Linux (Electron treats
 *   `Command` as Cmd on macOS and ignores it elsewhere, so we branch).
 * - Single letters are upper-cased; named keys (`ArrowLeft`, `F5`, ...) are
 *   passed through.
 *
 * Returns `null` if the array has no non-modifier key - those aren't valid
 * global shortcuts.
 */
function keysToAccelerator(keys) {
    if (!keys.length)
        return null;
    const modifiers = [];
    let mainKey = null;
    for (const raw of keys) {
        switch (raw) {
            case 'Meta':
                modifiers.push((0, platformDetection_1.isMacOS)() ? 'Command' : 'Super');
                break;
            case 'Ctrl':
            case 'Control':
                modifiers.push('Control');
                break;
            case 'Alt':
                modifiers.push('Alt');
                break;
            case 'Shift':
                modifiers.push('Shift');
                break;
            default:
                mainKey = raw.length === 1 ? raw.toUpperCase() : raw;
        }
    }
    if (!mainKey)
        return null;
    return [...modifiers, mainKey].join('+');
}
/** Bring the Maestro window to the foreground from any app. */
function summonMainWindow(window) {
    if (window.isDestroyed())
        return;
    if (window.isMinimized())
        window.restore();
    if (!window.isVisible())
        window.show();
    // On macOS the app process can be hidden (Cmd+H) even when the window has
    // state - `app.show()` brings it back to the foreground.
    if ((0, platformDetection_1.isMacOS)())
        electron_1.app.show();
    window.focus();
}
let currentAccelerator = null;
let getWindowFn = null;
/**
 * Register (or re-register) the global "show Maestro" hotkey.
 * Pass an empty array to clear the binding.
 *
 * @returns `true` on success, `false` if registration failed.
 */
function setGlobalShowHotkey(keys) {
    // Always clear the previous binding first so a typo doesn't leave a stale
    // shortcut registered.
    if (currentAccelerator) {
        try {
            electron_1.globalShortcut.unregister(currentAccelerator);
        }
        catch (err) {
            logger_1.logger.warn(`Failed to unregister previous global hotkey '${currentAccelerator}': ${err}`, 'GlobalHotkey');
        }
        currentAccelerator = null;
    }
    const accelerator = keysToAccelerator(keys);
    if (!accelerator) {
        logger_1.logger.info('Global show hotkey cleared', 'GlobalHotkey');
        return true;
    }
    try {
        const ok = electron_1.globalShortcut.register(accelerator, () => {
            const win = getWindowFn?.();
            if (win)
                summonMainWindow(win);
        });
        if (!ok) {
            logger_1.logger.warn(`Failed to register global hotkey '${accelerator}' - likely already in use by another app`, 'GlobalHotkey');
            return false;
        }
        currentAccelerator = accelerator;
        logger_1.logger.info(`Registered global show hotkey: ${accelerator}`, 'GlobalHotkey');
        return true;
    }
    catch (err) {
        logger_1.logger.warn(`Error registering global hotkey '${accelerator}': ${err.message}`, 'GlobalHotkey');
        return false;
    }
}
/** Tear down any registered shortcut. Safe to call multiple times. */
function disposeGlobalHotkey() {
    if (currentAccelerator) {
        try {
            electron_1.globalShortcut.unregister(currentAccelerator);
        }
        catch {
            // Ignore - app is shutting down or shortcut wasn't registered.
        }
        currentAccelerator = null;
    }
}
/**
 * Wire the manager to the main window getter. Called once during startup.
 */
function initGlobalHotkey(getWindow) {
    getWindowFn = getWindow;
}
