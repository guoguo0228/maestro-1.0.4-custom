"use strict";
/**
 * Settings file watcher.
 * Watches for external changes to maestro-settings.json and maestro-agent-configs.json
 * so the running app picks up CLI-driven settings changes immediately.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSettingsWatcher = createSettingsWatcher;
const fs_1 = __importDefault(require("fs"));
const logger_1 = require("../utils/logger");
const safe_send_1 = require("../utils/safe-send");
const write_tracker_1 = require("../stores/write-tracker");
/**
 * Creates a settings file watcher that monitors maestro-settings.json and
 * maestro-agent-configs.json for external changes (e.g., from maestro-cli).
 *
 * When a change is detected, sends IPC events to the renderer so it can reload.
 * Uses debouncing to avoid excessive reloads from rapid writes.
 */
function createSettingsWatcher(deps) {
    const { getBroadcastWindows, getSettingsPath, getAgentConfigsPath, onSettingsChangedExternally } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getBroadcastWindows);
    const watchers = [];
    // Debounce to coalesce rapid writes. Self-caused events are dropped up front
    // via hadRecentInternalWrite() - see the comment in watchFile().
    let settingsDebounceTimer = null;
    let agentConfigsDebounceTimer = null;
    function watchFile(dirPath, filename, channel, getDebounce, setDebounce, onExternalChange) {
        if (!fs_1.default.existsSync(dirPath)) {
            fs_1.default.mkdirSync(dirPath, { recursive: true });
        }
        try {
            const watcher = fs_1.default.watch(dirPath, (_eventType, changedFile) => {
                if (changedFile === filename) {
                    // Our own writes land here too. Telling the renderer to reload
                    // because of a write it just made is not merely wasteful: the
                    // reload is async, so it can overwrite whatever the user typed
                    // while it was in flight (the Conductor Profile textarea saves
                    // on every keystroke, and the caret jumped to the end of the
                    // field every time this fired). Checked at event time rather
                    // than after the debounce so continuous typing stays suppressed.
                    if ((0, write_tracker_1.hadRecentInternalWrite)(filename)) {
                        return;
                    }
                    // Debounce to coalesce rapid writes
                    const existing = getDebounce();
                    if (existing)
                        clearTimeout(existing);
                    setDebounce(setTimeout(() => {
                        setDebounce(null);
                        logger_1.logger.debug(`External change detected in ${filename}, notifying renderer`, 'SettingsWatcher');
                        safeSend(channel);
                        // Main-process consumers re-read too. A listener that
                        // throws must not take down the watcher for everyone
                        // else, so failures are logged and swallowed.
                        try {
                            onExternalChange?.();
                        }
                        catch (error) {
                            const message = error instanceof Error ? error.message : String(error);
                            logger_1.logger.error(`External-change listener failed for ${filename}: ${message}`, 'SettingsWatcher');
                        }
                    }, 300));
                }
            });
            watcher.on('error', (error) => {
                logger_1.logger.error(`Settings watcher error for ${filename}: ${error.message}`, 'SettingsWatcher');
            });
            watchers.push(watcher);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger_1.logger.error(`Failed to watch ${filename}: ${message}`, 'SettingsWatcher');
        }
    }
    return {
        start: () => {
            const settingsDir = getSettingsPath();
            const agentConfigsDir = getAgentConfigsPath();
            watchFile(settingsDir, 'maestro-settings.json', 'settings:externalChange', () => settingsDebounceTimer, (t) => {
                settingsDebounceTimer = t;
            }, onSettingsChangedExternally);
            // Only watch agent configs dir separately if it differs from settings dir
            if (agentConfigsDir !== settingsDir) {
                watchFile(agentConfigsDir, 'maestro-agent-configs.json', 'settings:externalChange', () => agentConfigsDebounceTimer, (t) => {
                    agentConfigsDebounceTimer = t;
                });
            }
            else {
                // Same dir - extend the existing watcher to also look for agent configs
                // The first watcher already watches the directory, but we need to
                // also react to agent config file changes. We'll add a second watcher.
                watchFile(agentConfigsDir, 'maestro-agent-configs.json', 'settings:externalChange', () => agentConfigsDebounceTimer, (t) => {
                    agentConfigsDebounceTimer = t;
                });
            }
            logger_1.logger.info('Settings file watcher started', 'Startup');
        },
        stop: () => {
            for (const watcher of watchers) {
                watcher.close();
            }
            watchers.length = 0;
            if (settingsDebounceTimer)
                clearTimeout(settingsDebounceTimer);
            if (agentConfigsDebounceTimer)
                clearTimeout(agentConfigsDebounceTimer);
        },
    };
}
