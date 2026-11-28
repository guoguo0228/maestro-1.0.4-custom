"use strict";
/**
 * Helpers for the curated WebSettings payload that the desktop broadcasts
 * to connected web/mobile clients. Single source of truth so both the
 * web-server-factory (web→desktop write path) and the persistence handler
 * (desktop→web write path) can build an identical snapshot.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WEB_SETTINGS_BROADCAST_KEYS = void 0;
exports.buildWebSettingsSnapshot = buildWebSettingsSnapshot;
/**
 * Settings keys whose changes should be broadcast to web clients so they
 * see desktop-originated edits live (instead of only on reconnect/reload).
 *
 * Keep in sync with the keys read by buildWebSettingsSnapshot - adding a
 * field there means adding its underlying key here.
 */
exports.WEB_SETTINGS_BROADCAST_KEYS = new Set([
    'activeThemeId',
    'fontSize',
    'enterToSendAI',
    'defaultSaveToHistory',
    'defaultShowThinking',
    'osNotificationsEnabled',
    'audioFeedbackEnabled',
    'colorBlindMode',
    'conductorProfile',
    'maxOutputLines',
    'shortcuts',
]);
/**
 * Read the curated WebSettings shape from the settings store. Defaults
 * mirror metadata defaults so a missing/unset value reaches the client
 * with the same fallback the desktop UI uses.
 */
function buildWebSettingsSnapshot(settingsStore) {
    return {
        theme: settingsStore.get('activeThemeId', 'dracula'),
        fontSize: settingsStore.get('fontSize', 14),
        enterToSendAI: settingsStore.get('enterToSendAI', false),
        defaultSaveToHistory: settingsStore.get('defaultSaveToHistory', true),
        defaultShowThinking: settingsStore.get('defaultShowThinking', 'off'),
        autoScroll: true,
        notificationsEnabled: settingsStore.get('osNotificationsEnabled', true),
        audioFeedbackEnabled: settingsStore.get('audioFeedbackEnabled', false),
        colorBlindMode: settingsStore.get('colorBlindMode', 'none'),
        conductorProfile: settingsStore.get('conductorProfile', ''),
        maxOutputLines: settingsStore.get('maxOutputLines', null),
        shortcuts: settingsStore.get('shortcuts', {}),
    };
}
