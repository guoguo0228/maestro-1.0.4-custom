"use strict";
/**
 * Tests for WindowRegistry - the single source of truth for window<->session
 * ownership. The registry only tracks BrowserWindows it is handed, so these
 * tests pass minimal fake BrowserWindow objects (just the methods the registry
 * calls: getBounds / isDestroyed).
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const window_registry_1 = require("../window-registry");
/** A fake BrowserWindow exposing only what the registry touches. */
function makeWindow(bounds = {
    x: 0,
    y: 0,
    width: 800,
    height: 600,
}, destroyed = false) {
    return {
        getBounds: vitest_1.vi.fn(() => bounds),
        isDestroyed: vitest_1.vi.fn(() => destroyed),
    };
}
(0, vitest_1.describe)('WindowRegistry', () => {
    let registry;
    (0, vitest_1.beforeEach)(() => {
        registry = new window_registry_1.WindowRegistry();
    });
    (0, vitest_1.describe)('create / get / remove', () => {
        (0, vitest_1.it)('registers a window with the supplied ID and defaults', () => {
            const bw = makeWindow();
            const id = registry.create({ windowId: 'w1', browserWindow: bw });
            (0, vitest_1.expect)(id).toBe('w1');
            const entry = registry.get('w1');
            (0, vitest_1.expect)(entry).toBeDefined();
            (0, vitest_1.expect)(entry?.id).toBe('w1');
            (0, vitest_1.expect)(entry?.browserWindow).toBe(bw);
            (0, vitest_1.expect)(entry?.sessionIds).toEqual([]);
            (0, vitest_1.expect)(entry?.isMain).toBe(false);
            // Panels default to expanded for a fresh window.
            (0, vitest_1.expect)(entry?.leftPanelCollapsed).toBe(false);
            (0, vitest_1.expect)(entry?.rightPanelCollapsed).toBe(false);
        });
        (0, vitest_1.it)('carries the panel-collapse state supplied at create time (layout restore)', () => {
            registry.create({
                windowId: 'w1',
                browserWindow: makeWindow(),
                leftPanelCollapsed: true,
                rightPanelCollapsed: false,
            });
            const entry = registry.get('w1');
            (0, vitest_1.expect)(entry?.leftPanelCollapsed).toBe(true);
            (0, vitest_1.expect)(entry?.rightPanelCollapsed).toBe(false);
        });
        (0, vitest_1.it)('generates a UUID when no windowId is supplied', () => {
            const id = registry.create({ browserWindow: makeWindow() });
            (0, vitest_1.expect)(id).toMatch(/^[0-9a-f-]{36}$/);
            (0, vitest_1.expect)(registry.get(id)).toBeDefined();
        });
        (0, vitest_1.it)('copies sessionIds so external mutation does not leak in', () => {
            const sessions = ['a', 'b'];
            registry.create({ windowId: 'w1', sessionIds: sessions, browserWindow: makeWindow() });
            sessions.push('c');
            (0, vitest_1.expect)(registry.get('w1')?.sessionIds).toEqual(['a', 'b']);
        });
        (0, vitest_1.it)('getAll returns every registered window', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.getAll().map((w) => w.id)).toEqual(['w1', 'w2']);
        });
        (0, vitest_1.it)('remove deletes the window', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.remove('w1');
            (0, vitest_1.expect)(registry.get('w1')).toBeUndefined();
            (0, vitest_1.expect)(registry.getAll()).toHaveLength(0);
        });
        (0, vitest_1.it)('remove is a no-op for an unknown window', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.remove('nope');
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('getPrimary', () => {
        (0, vitest_1.it)('returns the isMain window', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.create({ windowId: 'main', isMain: true, browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.getPrimary()?.id).toBe('main');
        });
        (0, vitest_1.it)('returns undefined when no primary is registered', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.getPrimary()).toBeUndefined();
        });
    });
    (0, vitest_1.describe)('getWindowForSession', () => {
        (0, vitest_1.it)('returns the owning window ID', () => {
            registry.create({ windowId: 'w1', sessionIds: ['s1', 's2'], browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', sessionIds: ['s3'], browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.getWindowForSession('s2')).toBe('w1');
            (0, vitest_1.expect)(registry.getWindowForSession('s3')).toBe('w2');
        });
        (0, vitest_1.it)('returns null when no window owns the session', () => {
            registry.create({ windowId: 'w1', sessionIds: ['s1'], browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.getWindowForSession('ghost')).toBeNull();
        });
    });
    (0, vitest_1.describe)('setSessionsForWindow', () => {
        (0, vitest_1.it)('replaces the session list and emits a change', () => {
            const listener = vitest_1.vi.fn();
            registry.create({ windowId: 'w1', sessionIds: ['s1'], browserWindow: makeWindow() });
            registry.onChange(listener);
            registry.setSessionsForWindow('w1', ['s2', 's3']);
            (0, vitest_1.expect)(registry.get('w1')?.sessionIds).toEqual(['s2', 's3']);
            (0, vitest_1.expect)(listener).toHaveBeenCalledWith(vitest_1.expect.objectContaining({ type: 'sessions-changed', windowId: 'w1' }));
        });
        (0, vitest_1.it)('is a no-op for an unknown window', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.setSessionsForWindow('nope', ['s1']);
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('setName', () => {
        (0, vitest_1.it)('sets a trimmed name and emits name-changed', () => {
            const listener = vitest_1.vi.fn();
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.onChange(listener);
            registry.setName('w1', '  My Window  ');
            (0, vitest_1.expect)(registry.get('w1')?.name).toBe('My Window');
            (0, vitest_1.expect)(listener).toHaveBeenCalledWith(vitest_1.expect.objectContaining({ type: 'name-changed', windowId: 'w1' }));
        });
        (0, vitest_1.it)('clears the name back to undefined for an empty/whitespace value', () => {
            registry.create({ windowId: 'w1', name: 'Old', browserWindow: makeWindow() });
            registry.setName('w1', '   ');
            (0, vitest_1.expect)(registry.get('w1')?.name).toBeUndefined();
        });
        (0, vitest_1.it)('does not emit when the name is unchanged', () => {
            registry.create({ windowId: 'w1', name: 'Same', browserWindow: makeWindow() });
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.setName('w1', 'Same');
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('is a no-op for an unknown window', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.setName('nope', 'X');
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('carries the name supplied at create time', () => {
            registry.create({ windowId: 'w1', name: 'Preset', browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.get('w1')?.name).toBe('Preset');
        });
    });
    (0, vitest_1.describe)('setPanelState', () => {
        (0, vitest_1.it)('applies provided fields (partial merge) and emits panel-changed', () => {
            const listener = vitest_1.vi.fn();
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.onChange(listener);
            registry.setPanelState('w1', { leftPanelCollapsed: true });
            (0, vitest_1.expect)(registry.get('w1')?.leftPanelCollapsed).toBe(true);
            // Omitted field left untouched (still the create default).
            (0, vitest_1.expect)(registry.get('w1')?.rightPanelCollapsed).toBe(false);
            (0, vitest_1.expect)(listener).toHaveBeenCalledWith(vitest_1.expect.objectContaining({ type: 'panel-changed', windowId: 'w1' }));
        });
        (0, vitest_1.it)('does not emit when the value is unchanged (no redundant persist)', () => {
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            // leftPanelCollapsed already defaults to false.
            registry.setPanelState('w1', { leftPanelCollapsed: false });
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('is a no-op for an unknown window', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.setPanelState('nope', { leftPanelCollapsed: true });
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('moveSession', () => {
        (0, vitest_1.beforeEach)(() => {
            registry.create({ windowId: 'w1', sessionIds: ['s1', 's2'], browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', sessionIds: [], browserWindow: makeWindow() });
        });
        (0, vitest_1.it)('moves a session between windows', () => {
            registry.moveSession('s1', 'w1', 'w2');
            (0, vitest_1.expect)(registry.get('w1')?.sessionIds).toEqual(['s2']);
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['s1']);
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('w2');
        });
        (0, vitest_1.it)('does not duplicate a session already in the destination', () => {
            registry.setSessionsForWindow('w2', ['s1']);
            registry.moveSession('s1', 'w1', 'w2');
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['s1']);
        });
        (0, vitest_1.it)('emits a session-moved change', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.moveSession('s1', 'w1', 'w2');
            (0, vitest_1.expect)(listener).toHaveBeenCalledWith(vitest_1.expect.objectContaining({
                type: 'session-moved',
                sessionId: 's1',
                fromWindowId: 'w1',
                toWindowId: 'w2',
            }));
        });
        (0, vitest_1.it)('is a no-op when either window is unknown', () => {
            registry.moveSession('s1', 'w1', 'ghost');
            (0, vitest_1.expect)(registry.get('w1')?.sessionIds).toEqual(['s1', 's2']);
        });
        (0, vitest_1.it)('strips the session from every window, not just the named source', () => {
            // s1 has somehow ended up in both w1 and w2 (e.g. a prior stale move).
            registry.setSessionsForWindow('w2', ['s1']);
            registry.create({ windowId: 'w3', sessionIds: [], browserWindow: makeWindow() });
            registry.moveSession('s1', 'w1', 'w3');
            (0, vitest_1.expect)(registry.get('w1')?.sessionIds).toEqual(['s2']);
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual([]);
            (0, vitest_1.expect)(registry.get('w3')?.sessionIds).toEqual(['s1']);
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('w3');
        });
    });
    (0, vitest_1.describe)('moveSession race conditions', () => {
        (0, vitest_1.beforeEach)(() => {
            registry.create({ windowId: 'w1', sessionIds: ['s1'], browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', sessionIds: [], browserWindow: makeWindow() });
            registry.create({ windowId: 'w3', sessionIds: [], browserWindow: makeWindow() });
        });
        /** Assert every session is owned by exactly one window (no dups, no orphans). */
        function expectSingleOwnership(sessionIds) {
            for (const sessionId of sessionIds) {
                const owners = registry
                    .getAll()
                    .filter((w) => w.sessionIds.includes(sessionId))
                    .map((w) => w.id);
                (0, vitest_1.expect)(owners).toHaveLength(1);
            }
        }
        (0, vitest_1.it)('keeps a consistent ownership map when overlapping moves use a stale source', () => {
            // The first move relocates s1 to w2. The second move fires with the now-stale
            // fromWindowId 'w1' (the renderer captured it before the first move landed)
            // and aims at w3. A naive implementation would leave s1 owned by BOTH w2 and w3.
            registry.moveSession('s1', 'w1', 'w2');
            registry.moveSession('s1', 'w1', 'w3');
            expectSingleOwnership(['s1']);
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('w3');
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual([]);
        });
        (0, vitest_1.it)('converges to a single owner under many overlapping moves of the same agent', () => {
            const targets = ['w2', 'w3', 'w1', 'w3', 'w2', 'w1', 'w3'];
            // Every move claims 'w1' as the source - all but the first are stale.
            for (const target of targets) {
                registry.moveSession('s1', 'w1', target);
            }
            expectSingleOwnership(['s1']);
            // The last move wins.
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('w3');
        });
        (0, vitest_1.it)('serializes a re-entrant move triggered from a session-moved listener', () => {
            // A listener reacts to the first move by immediately moving s1 onward. The
            // queue must apply that nested move after the current one fully settles, so
            // the map never interleaves and the final ownership is consistent.
            let reentered = false;
            registry.onChange((change) => {
                if (change.type === 'session-moved' && change.toWindowId === 'w2' && !reentered) {
                    reentered = true;
                    registry.moveSession('s1', 'w2', 'w3');
                }
            });
            registry.moveSession('s1', 'w1', 'w2');
            expectSingleOwnership(['s1']);
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('w3');
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual([]);
        });
    });
    (0, vitest_1.describe)('registerSession', () => {
        (0, vitest_1.beforeEach)(() => {
            registry.create({
                windowId: 'main',
                isMain: true,
                sessionIds: ['m1'],
                browserWindow: makeWindow(),
            });
            registry.create({ windowId: 'w2', sessionIds: [], browserWindow: makeWindow() });
        });
        (0, vitest_1.it)('claims a new agent for the given window and emits sessions-changed', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.registerSession('w2', 'fresh');
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['fresh']);
            (0, vitest_1.expect)(registry.getWindowForSession('fresh')).toBe('w2');
            (0, vitest_1.expect)(listener).toHaveBeenCalledWith(vitest_1.expect.objectContaining({ type: 'sessions-changed', windowId: 'w2' }));
        });
        (0, vitest_1.it)('strips the agent from every other window (single ownership)', () => {
            // 'fresh' is somehow already owned by the primary (e.g. a stale claim).
            registry.setSessionsForWindow('main', ['m1', 'fresh']);
            registry.registerSession('w2', 'fresh');
            (0, vitest_1.expect)(registry.get('main')?.sessionIds).toEqual(['m1']);
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['fresh']);
            (0, vitest_1.expect)(registry.getWindowForSession('fresh')).toBe('w2');
        });
        (0, vitest_1.it)('is a no-op (no change) when the window already solely owns the agent', () => {
            registry.registerSession('w2', 'fresh');
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.registerSession('w2', 'fresh');
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['fresh']);
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('is a no-op for an unknown window', () => {
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.registerSession('ghost', 'fresh');
            (0, vitest_1.expect)(registry.getWindowForSession('fresh')).toBeNull();
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('reclaimSessionsToPrimary', () => {
        (0, vitest_1.it)('moves every session from a secondary window into the primary', () => {
            registry.create({
                windowId: 'main',
                isMain: true,
                sessionIds: ['m1'],
                browserWindow: makeWindow(),
            });
            registry.create({ windowId: 'w2', sessionIds: ['s1', 's2'], browserWindow: makeWindow() });
            const result = registry.reclaimSessionsToPrimary('w2');
            (0, vitest_1.expect)(result).toEqual({ movedSessionIds: ['s1', 's2'], primaryWindowId: 'main' });
            (0, vitest_1.expect)(registry.get('main')?.sessionIds).toEqual(['m1', 's1', 's2']);
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual([]);
            (0, vitest_1.expect)(registry.getWindowForSession('s1')).toBe('main');
            (0, vitest_1.expect)(registry.getWindowForSession('s2')).toBe('main');
        });
        (0, vitest_1.it)('emits a session-moved change per reclaimed session', () => {
            registry.create({ windowId: 'main', isMain: true, browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', sessionIds: ['s1', 's2'], browserWindow: makeWindow() });
            const listener = vitest_1.vi.fn();
            registry.onChange(listener);
            registry.reclaimSessionsToPrimary('w2');
            const moves = listener.mock.calls
                .map((c) => c[0])
                .filter((c) => c.type === 'session-moved');
            (0, vitest_1.expect)(moves).toEqual([
                vitest_1.expect.objectContaining({ sessionId: 's1', fromWindowId: 'w2', toWindowId: 'main' }),
                vitest_1.expect.objectContaining({ sessionId: 's2', fromWindowId: 'w2', toWindowId: 'main' }),
            ]);
        });
        (0, vitest_1.it)('returns an empty move list (with the primary id) when the window owns nothing', () => {
            registry.create({ windowId: 'main', isMain: true, browserWindow: makeWindow() });
            registry.create({ windowId: 'w2', sessionIds: [], browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.reclaimSessionsToPrimary('w2')).toEqual({
                movedSessionIds: [],
                primaryWindowId: 'main',
            });
        });
        (0, vitest_1.it)('returns null for an unknown window', () => {
            registry.create({ windowId: 'main', isMain: true, browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.reclaimSessionsToPrimary('ghost')).toBeNull();
        });
        (0, vitest_1.it)('returns null when asked to reclaim the primary itself', () => {
            registry.create({
                windowId: 'main',
                isMain: true,
                sessionIds: ['m1'],
                browserWindow: makeWindow(),
            });
            (0, vitest_1.expect)(registry.reclaimSessionsToPrimary('main')).toBeNull();
            (0, vitest_1.expect)(registry.get('main')?.sessionIds).toEqual(['m1']);
        });
        (0, vitest_1.it)('returns null when no primary is registered', () => {
            registry.create({ windowId: 'w2', sessionIds: ['s1'], browserWindow: makeWindow() });
            (0, vitest_1.expect)(registry.reclaimSessionsToPrimary('w2')).toBeNull();
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual(['s1']);
        });
        (0, vitest_1.it)('does not duplicate a session the primary already owns', () => {
            registry.create({
                windowId: 'main',
                isMain: true,
                sessionIds: ['s1'],
                browserWindow: makeWindow(),
            });
            registry.create({ windowId: 'w2', sessionIds: ['s1', 's2'], browserWindow: makeWindow() });
            registry.reclaimSessionsToPrimary('w2');
            (0, vitest_1.expect)(registry.get('main')?.sessionIds).toEqual(['s1', 's2']);
            (0, vitest_1.expect)(registry.get('w2')?.sessionIds).toEqual([]);
        });
    });
    (0, vitest_1.describe)('findWindowAtPoint', () => {
        (0, vitest_1.it)('returns the window whose bounds contain the point', () => {
            registry.create({
                windowId: 'left',
                browserWindow: makeWindow({ x: 0, y: 0, width: 500, height: 500 }),
            });
            registry.create({
                windowId: 'right',
                browserWindow: makeWindow({ x: 600, y: 0, width: 500, height: 500 }),
            });
            (0, vitest_1.expect)(registry.findWindowAtPoint(700, 250)).toBe('right');
            (0, vitest_1.expect)(registry.findWindowAtPoint(100, 100)).toBe('left');
        });
        (0, vitest_1.it)('returns null when the point is outside every window', () => {
            registry.create({
                windowId: 'w1',
                browserWindow: makeWindow({ x: 0, y: 0, width: 100, height: 100 }),
            });
            (0, vitest_1.expect)(registry.findWindowAtPoint(5000, 5000)).toBeNull();
        });
        (0, vitest_1.it)('treats the right/bottom edges as exclusive', () => {
            registry.create({
                windowId: 'w1',
                browserWindow: makeWindow({ x: 0, y: 0, width: 100, height: 100 }),
            });
            // Top-left corner is inside; the bottom-right corner is not.
            (0, vitest_1.expect)(registry.findWindowAtPoint(0, 0)).toBe('w1');
            (0, vitest_1.expect)(registry.findWindowAtPoint(100, 100)).toBeNull();
        });
        (0, vitest_1.it)('skips destroyed windows', () => {
            registry.create({
                windowId: 'dead',
                browserWindow: makeWindow({ x: 0, y: 0, width: 500, height: 500 }, true),
            });
            (0, vitest_1.expect)(registry.findWindowAtPoint(100, 100)).toBeNull();
        });
    });
    (0, vitest_1.describe)('change signal', () => {
        (0, vitest_1.it)('emits on create and remove with the window ID', () => {
            const changes = [];
            registry.onChange((c) => changes.push(c));
            const id = registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            registry.remove(id);
            (0, vitest_1.expect)(changes).toEqual([
                { type: 'created', windowId: 'w1' },
                { type: 'removed', windowId: 'w1' },
            ]);
        });
        (0, vitest_1.it)('onChange returns an unsubscribe that stops further notifications', () => {
            const listener = vitest_1.vi.fn();
            const unsubscribe = registry.onChange(listener);
            unsubscribe();
            registry.create({ windowId: 'w1', browserWindow: makeWindow() });
            (0, vitest_1.expect)(listener).not.toHaveBeenCalled();
        });
    });
});
