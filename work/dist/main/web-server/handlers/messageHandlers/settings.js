"use strict";
/**
 * Settings domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: get_settings, set_setting.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleGetSettings = handleGetSettings;
exports.handleSetSetting = handleSetSetting;
/**
 * Allowlist of setting keys modifiable from the web interface.
 */
const ALLOWED_SETTING_KEYS = new Set([
    'activeThemeId',
    'themeFollowSystem',
    'lightThemeId',
    'darkThemeId',
    'customThemeColors',
    'customThemeBaseId',
    'themeGloss',
    'fontSize',
    'enterToSendAI',
    'defaultSaveToHistory',
    'defaultShowThinking',
    'notificationsEnabled',
    'audioFeedbackEnabled',
    'colorBlindMode',
    'conductorProfile',
    'maxOutputLines',
    'encoreFeatures',
]);
/**
 * Handle get_settings message - return current settings
 */
function handleGetSettings(ctx, client, message) {
    if (!ctx.callbacks.getSettings) {
        ctx.sendError(client, 'Settings not configured');
        return;
    }
    const settings = ctx.callbacks.getSettings();
    ctx.send(client, {
        type: 'settings',
        settings,
        requestId: message.requestId,
    });
}
/**
 * Handle set_setting message - modify a single setting
 */
function handleSetSetting(ctx, client, message) {
    const key = message.key;
    const value = message.value;
    if (!key || typeof key !== 'string') {
        ctx.sendError(client, 'Missing or invalid setting key');
        return;
    }
    if (!ALLOWED_SETTING_KEYS.has(key)) {
        ctx.sendError(client, `Setting key '${key}' is not modifiable from the web interface`);
        return;
    }
    if (value === undefined) {
        ctx.sendError(client, 'Missing setting value');
        return;
    }
    if (!ctx.callbacks.setSetting) {
        ctx.sendError(client, 'Setting modification not configured');
        return;
    }
    ctx.callbacks
        .setSetting(key, value)
        .then((success) => {
        ctx.send(client, {
            type: 'set_setting_result',
            success,
            key,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to set setting: ${error.message}`);
    });
}
