"use strict";
/**
 * Type definitions for the multi-window system.
 *
 * These types are shared between the main process (window registry, window
 * manager, window-state store) and the renderer (which self-identifies its
 * window and reflects per-window panel/session state).
 *
 * Throughout these types, `sessionIds` are agent IDs - what Maestro surfaces
 * to users as "sessions" (the entries in the Left Bar). Exactly one window in
 * a `MultiWindowState` is the primary window (`isMain` / `primaryWindowId`);
 * closing it quits the app, secondary windows do not.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.APP_WINDOW_TITLE_BASE = void 0;
exports.isPointInWindowBounds = isPointInWindowBounds;
exports.isPointOutsideWindowBounds = isPointOutsideWindowBounds;
exports.formatWindowTitle = formatWindowTitle;
/**
 * Whether a screen point lies within a window's bounds. The left/top edges are
 * inclusive and the right/bottom edges are exclusive, so two adjacent (touching)
 * windows never both claim a shared border pixel.
 *
 * This is the single containment rule shared by the main-process window
 * hit-test ({@link WindowBounds} via `WindowRegistry.findWindowAtPoint`) and the
 * renderer's tab drag-exit detection, guaranteeing both agree on edge cases.
 */
function isPointInWindowBounds(point, bounds) {
    return (point.x >= bounds.x &&
        point.x < bounds.x + bounds.width &&
        point.y >= bounds.y &&
        point.y < bounds.y + bounds.height);
}
/** Convenience negation of {@link isPointInWindowBounds}. */
function isPointOutsideWindowBounds(point, bounds) {
    return !isPointInWindowBounds(point, bounds);
}
/** The product name shown as the base of every window's OS title. */
exports.APP_WINDOW_TITLE_BASE = 'Maestro';
/**
 * The OS-level window title for a window given its 1-based number (primary = 1,
 * registry order, matching the Left Bar's WindowBadge numbering). Secondary
 * windows (number >= 2) get a "Maestro [N]" badge so users can tell windows
 * apart in Cmd+Tab / Mission Control; the primary window keeps the bare product
 * name. A defensive fall-through for `1` (or anything lower) returns the bare
 * name so a primary never accidentally renders "[1]".
 */
function formatWindowTitle(windowNumber) {
    return windowNumber > 1 ? `${exports.APP_WINDOW_TITLE_BASE} [${windowNumber}]` : exports.APP_WINDOW_TITLE_BASE;
}
