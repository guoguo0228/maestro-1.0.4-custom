"use strict";
/**
 * Tests for window-state-persistence - the bridge between the live
 * WindowRegistry and the persisted MultiWindowState in the window-state store.
 *
 * The real WindowRegistry is used (it is a pure module) with minimal fake
 * BrowserWindow objects exposing only the getters the conversion reads. The
 * store is a `{ set }` spy; the logger is mocked so a save failure logs rather
 * than throwing through cleanup.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const window_registry_1 = require("../window-registry");
const window_state_persistence_1 = require("../window-state-persistence");
// Hoisted so the mock factory can reference it: the static import of the module
// under test is hoisted above the test body, so a plain `const` would still be
// in its TDZ when the factory runs.
const mockLogger = vitest_1.vi.hoisted(() => ({
    info: vitest_1.vi.fn(),
    warn: vitest_1.vi.fn(),
    error: vitest_1.vi.fn(),
    debug: vitest_1.vi.fn(),
}));
vitest_1.vi.mock('../utils/logger', () => ({ logger: mockLogger }));
/** A fake BrowserWindow exposing only what the persistence helpers touch. */
function makeWindow(opts = {}) {
    const { bounds = { x: 0, y: 0, width: 800, height: 600 }, isMaximized = false, isFullScreen = false, destroyed = false, } = opts;
    return {
        getBounds: vitest_1.vi.fn(() => bounds),
        isMaximized: vitest_1.vi.fn(() => isMaximized),
        isFullScreen: vitest_1.vi.fn(() => isFullScreen),
        isDestroyed: vitest_1.vi.fn(() => destroyed),
    };
}
/** A fake window-state store whose `set` is a spy. */
function makeStore() {
    return { set: vitest_1.vi.fn() };
}
/** Build a persisted (shared) WindowState with sane defaults for restore tests. */
function makePersistedWindow(overrides = {}) {
    return {
        id: 'w',
        x: 0,
        y: 0,
        width: 1000,
        height: 700,
        isMaximized: false,
        isFullScreen: false,
        sessionIds: [],
        activeSessionId: null,
        leftPanelCollapsed: false,
        rightPanelCollapsed: false,
        ...overrides,
    };
}
(0, vitest_1.describe)('window-state-persistence', () => {
    let registry;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        registry = new window_registry_1.WindowRegistry();
    });
    (0, vitest_1.describe)('registeredWindowToWindowState', () => {
        (0, vitest_1.it)('maps bounds, display mode, sessions, and panel state', () => {
            registry.create({
                windowId: 'w1',
                browserWindow: makeWindow({
                    bounds: { x: 10, y: 20, width: 1200, height: 800 },
                    isMaximized: true,
                }),
                sessionIds: ['a', 'b'],
                isMain: true,
            });
            registry.setPanelState('w1', { leftPanelCollapsed: true, rightPanelCollapsed: false });
            const state = (0, window_state_persistence_1.registeredWindowToWindowState)(registry.get('w1'));
            (0, vitest_1.expect)(state).toEqual({
                id: 'w1',
                x: 10,
                y: 20,
                width: 1200,
                height: 800,
                isMaximized: true,
                isFullScreen: false,
                sessionIds: ['a', 'b'],
                activeSessionId: null,
                leftPanelCollapsed: true,
                rightPanelCollapsed: false,
            });
        });
        (0, vitest_1.it)('copies sessionIds so the persisted snapshot does not alias the registry', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow(), sessionIds: ['a'] });
            const state = (0, window_state_persistence_1.registeredWindowToWindowState)(registry.get('w1'));
            registry.setSessionsForWindow('w1', ['a', 'b']);
            (0, vitest_1.expect)(state.sessionIds).toEqual(['a']);
        });
        (0, vitest_1.it)('persists a user-assigned window name', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.setName('w1', 'Deploy Watch');
            (0, vitest_1.expect)((0, window_state_persistence_1.registeredWindowToWindowState)(registry.get('w1')).name).toBe('Deploy Watch');
        });
    });
    (0, vitest_1.describe)('buildMultiWindowState', () => {
        (0, vitest_1.it)('snapshots every live window and points primaryWindowId at the main window', () => {
            registry.create({
                windowId: 'secondary',
                browserWindow: makeWindow({ bounds: { x: 5, y: 5, width: 600, height: 400 } }),
                sessionIds: ['s1'],
                isMain: false,
            });
            registry.create({
                windowId: 'primary',
                browserWindow: makeWindow({ bounds: { x: 0, y: 0, width: 1000, height: 700 } }),
                sessionIds: ['s2', 's3'],
                isMain: true,
            });
            const result = (0, window_state_persistence_1.buildMultiWindowState)(registry);
            (0, vitest_1.expect)(result.primaryWindowId).toBe('primary');
            (0, vitest_1.expect)(result.windows.map((w) => w.id)).toEqual(['secondary', 'primary']);
            (0, vitest_1.expect)(result.windows.find((w) => w.id === 'primary')?.sessionIds).toEqual(['s2', 's3']);
        });
        (0, vitest_1.it)('skips destroyed windows', () => {
            registry.create({
                windowId: 'dead',
                browserWindow: makeWindow({ destroyed: true }),
                isMain: false,
            });
            registry.create({ windowId: 'live', browserWindow: makeWindow(), isMain: true });
            const result = (0, window_state_persistence_1.buildMultiWindowState)(registry);
            (0, vitest_1.expect)(result.windows.map((w) => w.id)).toEqual(['live']);
            (0, vitest_1.expect)(result.primaryWindowId).toBe('live');
        });
        (0, vitest_1.it)('falls back to the first window when none is flagged primary', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow(), isMain: false });
            registry.create({ windowId: 'w2', browserWindow: makeWindow(), isMain: false });
            const result = (0, window_state_persistence_1.buildMultiWindowState)(registry);
            (0, vitest_1.expect)(result.primaryWindowId).toBe('w1');
        });
        (0, vitest_1.it)('returns an empty layout with no live windows', () => {
            const result = (0, window_state_persistence_1.buildMultiWindowState)(registry);
            (0, vitest_1.expect)(result).toEqual({ windows: [], primaryWindowId: '' });
        });
    });
    (0, vitest_1.describe)('saveAllWindowStates', () => {
        (0, vitest_1.it)('writes the multi-window layout to the store under the multiWindow key', () => {
            const store = makeStore();
            registry.create({
                windowId: 'primary',
                browserWindow: makeWindow({ bounds: { x: 1, y: 2, width: 1000, height: 700 } }),
                sessionIds: ['s1'],
                isMain: true,
            });
            (0, window_state_persistence_1.saveAllWindowStates)(store, registry);
            (0, vitest_1.expect)(store.set).toHaveBeenCalledTimes(1);
            const [key, value] = store.set.mock.calls[0];
            (0, vitest_1.expect)(key).toBe('multiWindow');
            (0, vitest_1.expect)(value).toMatchObject({
                primaryWindowId: 'primary',
                windows: [vitest_1.expect.objectContaining({ id: 'primary', x: 1, y: 2, sessionIds: ['s1'] })],
            });
        });
        (0, vitest_1.it)('does not overwrite the persisted layout when no live windows remain', () => {
            const store = makeStore();
            // All windows closed (e.g. macOS app idling) - keep the last good layout.
            (0, window_state_persistence_1.saveAllWindowStates)(store, registry);
            (0, vitest_1.expect)(store.set).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('never throws when the store write fails - logs instead', () => {
            const store = makeStore();
            store.set.mockImplementation(() => {
                throw new Error('ENOSPC');
            });
            registry.create({ windowId: 'w1', browserWindow: makeWindow(), isMain: true });
            (0, vitest_1.expect)(() => (0, window_state_persistence_1.saveAllWindowStates)(store, registry)).not.toThrow();
            (0, vitest_1.expect)(mockLogger.error).toHaveBeenCalledWith(vitest_1.expect.stringContaining('Failed to save multi-window state'), vitest_1.expect.any(String), vitest_1.expect.any(Error));
        });
    });
    (0, vitest_1.describe)('saveWindowState', () => {
        (0, vitest_1.it)('snapshots the full live layout when the triggering window exists', () => {
            const store = makeStore();
            registry.create({
                windowId: 'primary',
                browserWindow: makeWindow({ bounds: { x: 0, y: 0, width: 1000, height: 700 } }),
                sessionIds: ['s1'],
                isMain: true,
            });
            registry.create({
                windowId: 'secondary',
                browserWindow: makeWindow({ bounds: { x: 50, y: 60, width: 600, height: 400 } }),
                sessionIds: ['s2'],
                isMain: false,
            });
            // A move on the secondary persists the whole layout, not just that window.
            (0, window_state_persistence_1.saveWindowState)(store, registry, 'secondary');
            (0, vitest_1.expect)(store.set).toHaveBeenCalledTimes(1);
            const [key, value] = store.set.mock.calls[0];
            (0, vitest_1.expect)(key).toBe('multiWindow');
            (0, vitest_1.expect)(value.primaryWindowId).toBe('primary');
            (0, vitest_1.expect)(value.windows.map((w) => w.id)).toEqual(['primary', 'secondary']);
        });
        (0, vitest_1.it)('no-ops when the triggering window is unknown', () => {
            const store = makeStore();
            registry.create({ windowId: 'live', browserWindow: makeWindow(), isMain: true });
            (0, window_state_persistence_1.saveWindowState)(store, registry, 'ghost');
            (0, vitest_1.expect)(store.set).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('no-ops when the triggering window has been destroyed', () => {
            const store = makeStore();
            registry.create({
                windowId: 'dead',
                browserWindow: makeWindow({ destroyed: true }),
                isMain: true,
            });
            (0, window_state_persistence_1.saveWindowState)(store, registry, 'dead');
            (0, vitest_1.expect)(store.set).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('never throws when the store write fails - logs instead', () => {
            const store = makeStore();
            store.set.mockImplementation(() => {
                throw new Error('ENOSPC');
            });
            registry.create({ windowId: 'w1', browserWindow: makeWindow(), isMain: true });
            (0, vitest_1.expect)(() => (0, window_state_persistence_1.saveWindowState)(store, registry, 'w1')).not.toThrow();
            (0, vitest_1.expect)(mockLogger.error).toHaveBeenCalledWith(vitest_1.expect.stringContaining('Failed to save multi-window state'), vitest_1.expect.any(String), vitest_1.expect.any(Error));
        });
    });
    (0, vitest_1.describe)('planWindowRestore', () => {
        (0, vitest_1.it)('returns no specs for undefined state (fall back to a single primary)', () => {
            (0, vitest_1.expect)((0, window_state_persistence_1.planWindowRestore)(undefined, new Set())).toEqual([]);
        });
        (0, vitest_1.it)('returns no specs when the state tracks zero windows', () => {
            const state = { windows: [], primaryWindowId: '' };
            (0, vitest_1.expect)((0, window_state_persistence_1.planWindowRestore)(state, new Set())).toEqual([]);
        });
        (0, vitest_1.it)('plans the primary first, then secondaries in saved order, carrying bounds', () => {
            const state = {
                primaryWindowId: 'primary',
                windows: [
                    makePersistedWindow({ id: 'secondary-a', x: 10, y: 20, sessionIds: ['a'] }),
                    makePersistedWindow({ id: 'primary', x: 0, y: 0, sessionIds: ['p'] }),
                    makePersistedWindow({ id: 'secondary-b', x: 30, y: 40, sessionIds: ['b'] }),
                ],
            };
            const specs = (0, window_state_persistence_1.planWindowRestore)(state, new Set(['a', 'b', 'p']));
            (0, vitest_1.expect)(specs.map((s) => s.isPrimary)).toEqual([true, false, false]);
            (0, vitest_1.expect)(specs.map((s) => s.bounds.id)).toEqual(['primary', 'secondary-a', 'secondary-b']);
            (0, vitest_1.expect)(specs.map((s) => s.sessionIds)).toEqual([['p'], ['a'], ['b']]);
            // Bounds ride through untouched so each window restores where it was.
            (0, vitest_1.expect)(specs[1].bounds).toMatchObject({ x: 10, y: 20 });
        });
        (0, vitest_1.it)('carries a saved window name through the restore spec bounds (id + name reconnect)', () => {
            const state = {
                primaryWindowId: 'primary',
                windows: [
                    makePersistedWindow({ id: 'primary', sessionIds: ['p'] }),
                    makePersistedWindow({ id: 'secondary', sessionIds: ['a'], name: 'Deploy Watch' }),
                ],
            };
            const specs = (0, window_state_persistence_1.planWindowRestore)(state, new Set(['a', 'p']));
            const secondary = specs.find((s) => !s.isPrimary);
            // The window manager reads bounds.id + bounds.name to re-adopt the id and
            // reconnect the custom name on restore.
            (0, vitest_1.expect)(secondary?.bounds.id).toBe('secondary');
            (0, vitest_1.expect)(secondary?.bounds.name).toBe('Deploy Watch');
        });
        (0, vitest_1.it)('drops agents that no longer exist from each window', () => {
            const state = {
                primaryWindowId: 'primary',
                windows: [
                    makePersistedWindow({ id: 'primary', sessionIds: ['alive', 'deleted'] }),
                    makePersistedWindow({ id: 'secondary', sessionIds: ['gone', 'kept'] }),
                ],
            };
            const specs = (0, window_state_persistence_1.planWindowRestore)(state, new Set(['alive', 'kept']));
            (0, vitest_1.expect)(specs[0].sessionIds).toEqual(['alive']);
            (0, vitest_1.expect)(specs[1].sessionIds).toEqual(['kept']);
        });
        (0, vitest_1.it)('falls back to the first window as primary when primaryWindowId is dangling', () => {
            const state = {
                primaryWindowId: 'missing',
                windows: [
                    makePersistedWindow({ id: 'first', sessionIds: ['x'] }),
                    makePersistedWindow({ id: 'second', sessionIds: ['y'] }),
                ],
            };
            const specs = (0, window_state_persistence_1.planWindowRestore)(state, new Set(['x', 'y']));
            (0, vitest_1.expect)(specs[0]).toMatchObject({ isPrimary: true, bounds: { id: 'first' } });
            (0, vitest_1.expect)(specs[1]).toMatchObject({ isPrimary: false, bounds: { id: 'second' } });
        });
    });
    (0, vitest_1.describe)('pickFocusWindowSpec', () => {
        const spec = (isPrimary, sessionIds) => ({
            isPrimary,
            sessionIds,
            bounds: makePersistedWindow({ id: isPrimary ? 'primary' : sessionIds.join('-'), sessionIds }),
        });
        (0, vitest_1.it)('returns undefined for an empty spec list', () => {
            (0, vitest_1.expect)((0, window_state_persistence_1.pickFocusWindowSpec)([], 'a')).toBeUndefined();
        });
        (0, vitest_1.it)('focuses the primary when there is no active agent', () => {
            const specs = [spec(true, ['p']), spec(false, ['a'])];
            (0, vitest_1.expect)((0, window_state_persistence_1.pickFocusWindowSpec)(specs, undefined)).toBe(specs[0]);
            (0, vitest_1.expect)((0, window_state_persistence_1.pickFocusWindowSpec)(specs, null)).toBe(specs[0]);
        });
        (0, vitest_1.it)('focuses the secondary window that owns the active agent', () => {
            const specs = [spec(true, ['p']), spec(false, ['a']), spec(false, ['b'])];
            (0, vitest_1.expect)((0, window_state_persistence_1.pickFocusWindowSpec)(specs, 'b')).toBe(specs[2]);
        });
        (0, vitest_1.it)('focuses the primary (catch-all owner) when no secondary owns the active agent', () => {
            // The active agent is not in any secondary's owned set, so it lives in the
            // primary's catch-all - focus the primary. This is the stacked-restore case
            // that made startup open onto an empty secondary window.
            const specs = [spec(true, []), spec(false, ['other'])];
            (0, vitest_1.expect)((0, window_state_persistence_1.pickFocusWindowSpec)(specs, 'active')).toBe(specs[0]);
        });
    });
    (0, vitest_1.describe)('readExistingAgentIds', () => {
        /** A fake sessions store whose `get('sessions', [])` returns the given rows. */
        function makeSessionsStore(sessions) {
            return {
                get: vitest_1.vi.fn((_key, fallback) => sessions === undefined ? fallback : sessions),
            };
        }
        (0, vitest_1.it)('returns the id of every existing agent in order', () => {
            const store = makeSessionsStore([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
            (0, vitest_1.expect)((0, window_state_persistence_1.readExistingAgentIds)(store)).toEqual(['a', 'b', 'c']);
        });
        (0, vitest_1.it)('returns an empty array when there are no agents', () => {
            (0, vitest_1.expect)((0, window_state_persistence_1.readExistingAgentIds)(makeSessionsStore([]))).toEqual([]);
        });
        (0, vitest_1.it)('skips non-string ids defensively in a corrupt store', () => {
            const store = makeSessionsStore([{ id: 'a' }, { id: 42 }, {}, null, { id: 'b' }]);
            (0, vitest_1.expect)((0, window_state_persistence_1.readExistingAgentIds)(store)).toEqual(['a', 'b']);
        });
        (0, vitest_1.it)('returns an empty array (never throws) when get ignores the fallback', () => {
            // A stub/corrupt store whose `get` returns undefined regardless of the
            // fallback. This runs at startup outside any try/catch, so it must not
            // throw "sessions is not iterable".
            const store = {
                get: vitest_1.vi.fn(() => undefined),
            };
            (0, vitest_1.expect)(() => (0, window_state_persistence_1.readExistingAgentIds)(store)).not.toThrow();
            (0, vitest_1.expect)((0, window_state_persistence_1.readExistingAgentIds)(store)).toEqual([]);
        });
    });
});
