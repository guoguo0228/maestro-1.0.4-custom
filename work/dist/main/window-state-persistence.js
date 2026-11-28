"use strict";
// src/main/window-state-persistence.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.WINDOW_STATE_SAVE_DEBOUNCE_MS = void 0;
exports.registeredWindowToWindowState = registeredWindowToWindowState;
exports.buildMultiWindowState = buildMultiWindowState;
exports.saveAllWindowStates = saveAllWindowStates;
exports.saveWindowState = saveWindowState;
exports.readExistingAgentIds = readExistingAgentIds;
exports.planWindowRestore = planWindowRestore;
exports.pickFocusWindowSpec = pickFocusWindowSpec;
const logger_1 = require("./utils/logger");
const LOG_CONTEXT = 'WindowState';
/**
 * Debounce window for per-window state saves driven by `move`/`resize`/maximize/
 * fullscreen events. Held in the 300-500ms band so a drag or live-resize that
 * fires dozens of events collapses into a single store write once the user
 * settles, rather than a write storm.
 */
exports.WINDOW_STATE_SAVE_DEBOUNCE_MS = 400;
/**
 * Build the persisted {@link WindowState} for one registered window from its
 * live `BrowserWindow` bounds plus the registry's session ownership and
 * per-window panel-collapse state.
 *
 * `activeSessionId` is renderer-driven state the registry does not track yet, so
 * it is reported as `null`; later phases thread the active agent through. Bounds
 * come from `getBounds()` (the on-screen rectangle), matching what the renderer
 * reads via `windows:getState`.
 */
function registeredWindowToWindowState(entry) {
    const { browserWindow } = entry;
    const bounds = browserWindow.getBounds();
    return {
        id: entry.id,
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        isMaximized: browserWindow.isMaximized(),
        isFullScreen: browserWindow.isFullScreen(),
        sessionIds: [...entry.sessionIds],
        activeSessionId: null,
        leftPanelCollapsed: entry.leftPanelCollapsed,
        rightPanelCollapsed: entry.rightPanelCollapsed,
        name: entry.name,
    };
}
/**
 * Snapshot every live registered window into a {@link MultiWindowState}.
 *
 * Destroyed windows are skipped (their `BrowserWindow` getters throw). The
 * primary window's id becomes `primaryWindowId`; if no window is flagged primary
 * (should not happen) the first window stands in so restoration always has a
 * resolvable primary pointer.
 */
function buildMultiWindowState(registry) {
    const windows = [];
    let primaryWindowId = '';
    // Only persist session-owning app windows; feature windows like the cadenza
    // HUD must not be snapshotted and replayed as a normal window on restart.
    for (const entry of registry.getAppWindows()) {
        if (entry.browserWindow.isDestroyed())
            continue;
        windows.push(registeredWindowToWindowState(entry));
        if (entry.isMain)
            primaryWindowId = entry.id;
    }
    if (!primaryWindowId && windows.length > 0) {
        primaryWindowId = windows[0].id;
    }
    return { windows, primaryWindowId };
}
/**
 * Persist the current multi-window layout (every window's bounds, display mode,
 * owned agents, and panel-collapse state) to the window-state store under the
 * `multiWindow` key.
 *
 * Called from the quit handler's cleanup so a relaunch can restore the exact
 * layout. NEVER throws: persistence must not block or break shutdown. When no
 * live windows are registered (e.g. the app idled with every window closed on
 * macOS) the last-known layout is left untouched rather than wiped.
 */
function saveAllWindowStates(store, registry) {
    try {
        const state = buildMultiWindowState(registry);
        if (state.windows.length === 0) {
            // Nothing live to snapshot - keep the previously persisted layout.
            return;
        }
        store.set('multiWindow', state);
        logger_1.logger.info(`Saved multi-window state - ${state.windows.length} window(s)`, LOG_CONTEXT);
    }
    catch (error) {
        logger_1.logger.error('Failed to save multi-window state', LOG_CONTEXT, error);
    }
}
/**
 * Persist the layout after one window changed (moved, resized, or toggled
 * maximize/fullscreen). `windowId` identifies the window that triggered the save
 * so a stale event from an already-removed or destroyed window is ignored.
 *
 * Snapshots the whole live registry rather than merging the one window into the
 * previously persisted blob: a merge would leave last session's dead windows in
 * the saved list, whereas a full snapshot captures every currently-open window's
 * state and drops the rest. (Restored windows now keep their saved id - see the
 * restore path - so id-keyed state like a custom name reconnects; a full snapshot
 * stays correct either way.) Like {@link saveAllWindowStates}, this never throws.
 */
function saveWindowState(store, registry, windowId) {
    const entry = registry.get(windowId);
    if (!entry || entry.browserWindow.isDestroyed())
        return;
    saveAllWindowStates(store, registry);
}
/**
 * Read the agent (session) IDs that currently exist from the sessions store.
 *
 * Both the startup restore (which prunes each saved window's owned agents
 * against this set) and the legacy single-window migration (which seeds the
 * migrated primary window with every previously-open agent) need the same
 * "agents that still exist" list, so they share one reader rather than each
 * re-deriving it. A non-array value (corrupt store, or a stub that ignores the
 * fallback) yields an empty list, and non-string ids are skipped defensively -
 * this runs at startup outside any try/catch, so it must never throw.
 */
function readExistingAgentIds(sessionsStore) {
    const sessions = sessionsStore.get('sessions', []);
    if (!Array.isArray(sessions))
        return [];
    const ids = [];
    for (const session of sessions) {
        if (typeof session?.id === 'string')
            ids.push(session.id);
    }
    return ids;
}
/**
 * Plan the windows to recreate from a persisted {@link MultiWindowState},
 * dropping any owned agents that no longer exist.
 *
 * This is the read-side inverse of {@link buildMultiWindowState}: it turns the
 * persisted blob back into an ordered list of window-creation specs the window
 * manager can replay. Each saved window contributes one spec carrying its
 * surviving agents (pruned against `existingAgentIds`) and its bounds. The
 * primary window (the one whose id matches `primaryWindowId`, or the first
 * window when that pointer is dangling) is flagged `isPrimary` and placed first
 * so callers create it before any secondary.
 *
 * Returns an empty array when there is nothing to restore - no state at all, or
 * a state that tracks zero windows (a fresh install seeds `{ windows: [] }`).
 * Callers treat that as "fall back to a single primary window".
 */
function planWindowRestore(state, existingAgentIds) {
    if (!state || state.windows.length === 0)
        return [];
    const primary = state.windows.find((window) => window.id === state.primaryWindowId) ?? state.windows[0];
    const pruneSessions = (sessionIds) => sessionIds.filter((id) => existingAgentIds.has(id));
    // Primary first so the caller can create it (and anchor `mainWindow`) before
    // any secondary window; the remaining windows keep their saved order.
    const specs = [
        { isPrimary: true, sessionIds: pruneSessions(primary.sessionIds), bounds: primary },
    ];
    for (const window of state.windows) {
        if (window.id === primary.id)
            continue;
        specs.push({ isPrimary: false, sessionIds: pruneSessions(window.sessionIds), bounds: window });
    }
    return specs;
}
/**
 * Pick which restored window should receive focus on startup: the one that owns
 * the globally-active agent (the Left Bar highlight), so the user lands on the
 * agent they were last using instead of whichever window happened to be created
 * last (a secondary stacked on the primary would otherwise steal focus and open
 * onto the wrong - or empty - view).
 *
 * A secondary window that explicitly owns the active agent wins; otherwise the
 * primary window is the catch-all owner. Falls back to the primary when there is
 * no active agent, or it no longer lives in any restored window. Returns
 * `undefined` only for an empty spec list (nothing to focus).
 */
function pickFocusWindowSpec(specs, activeSessionId) {
    if (specs.length === 0)
        return undefined;
    const primary = specs.find((spec) => spec.isPrimary) ?? specs[0];
    if (!activeSessionId)
        return primary;
    const owner = specs.find((spec) => !spec.isPrimary && spec.sessionIds.includes(activeSessionId));
    return owner ?? primary;
}
