"use strict";
/**
 * Shared theme type definitions for Maestro
 *
 * This file contains theme types used across:
 * - Main process (Electron)
 * - Renderer process (Desktop React app)
 * - Web interface (Mobile and Desktop web builds)
 *
 * Keep this file dependency-free to ensure it can be imported anywhere.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RETIRED_THEME_IDS = void 0;
exports.isValidThemeId = isValidThemeId;
exports.resolveThemeId = resolveThemeId;
/**
 * Type guard to check if a string is a valid ThemeId
 */
function isValidThemeId(id) {
    const validIds = [
        'dracula',
        'monokai',
        'github-light',
        'solarized-light',
        'solarized-dark',
        'nord',
        'tokyo-night',
        'one-light',
        'gruvbox-light',
        'catppuccin-mocha',
        'gruvbox-dark',
        'olive-nights',
        'indigo-blue',
        'catppuccin-latte',
        'ayu-light',
        'pedurple',
        'maestros-choice',
        'dre-synth',
        'winamp',
        'custom',
    ];
    return validIds.includes(id);
}
/**
 * Themes that shipped once and no longer exist, mapped to what replaces them.
 *
 * A theme id outlives the theme: it is on disk in `activeThemeId` and
 * `customThemeBaseId` for every user who picked it, and it comes back into the
 * app on the next launch. Nothing downstream is defensive about that - the
 * renderer does a bare `THEMES[activeThemeId]` lookup - so a retired id that is
 * merely deleted resolves to `undefined` and the whole UI renders unstyled.
 * Keep the entry here forever; the mapping is what makes the removal safe.
 */
exports.RETIRED_THEME_IDS = {
    // Removed 2026-09-07. An homage to a company that no longer exists.
    inquest: 'dracula',
};
/**
 * Normalize a stored theme id to one that exists right now.
 *
 * Use this at every point a theme id enters the app from disk or the wire.
 * Retired ids resolve to their replacement, anything else unrecognized falls
 * back rather than propagating a broken lookup.
 */
function resolveThemeId(id, fallback = 'dracula') {
    if (typeof id !== 'string')
        return fallback;
    if (isValidThemeId(id))
        return id;
    return exports.RETIRED_THEME_IDS[id] ?? fallback;
}
