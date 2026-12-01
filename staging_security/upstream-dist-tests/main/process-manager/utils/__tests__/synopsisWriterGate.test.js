"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const events_1 = require("events");
const vitest_1 = require("vitest");
const synopsisWriterGate_1 = require("../synopsisWriterGate");
function makeRegistry(initial) {
    const processes = new Map(initial.map((p) => [p.sessionId, p]));
    const emitter = new events_1.EventEmitter();
    const exit = (sessionId) => {
        processes.delete(sessionId);
        emitter.emit('exit', sessionId, 0);
    };
    const registry = {
        getAll: vitest_1.vi.fn(() => Array.from(processes.values())),
        get: vitest_1.vi.fn((id) => processes.get(id)),
        kill: vitest_1.vi.fn((id) => {
            exit(id);
            return true;
        }),
        on: vitest_1.vi.fn((event, fn) => {
            emitter.on(event, fn);
            return registry;
        }),
        off: vitest_1.vi.fn((event, fn) => {
            emitter.off(event, fn);
            return registry;
        }),
    };
    return { registry, exit, emitter };
}
(0, vitest_1.describe)('awaitSynopsisWriters', () => {
    (0, vitest_1.beforeEach)(() => vitest_1.vi.useFakeTimers());
    (0, vitest_1.afterEach)(() => vitest_1.vi.useRealTimers());
    (0, vitest_1.it)('returns at once when no synopsis holds the provider session', async () => {
        const { registry } = makeRegistry([
            { sessionId: 'agent-1-ai-tab-1', agentSessionId: 'thread-a' },
            { sessionId: 'agent-1-synopsis-123', agentSessionId: 'thread-b' },
        ]);
        const result = await (0, synopsisWriterGate_1.awaitSynopsisWriters)(registry, 'thread-a');
        (0, vitest_1.expect)(result).toEqual({ waitedFor: [], killed: [], elapsedMs: 0 });
        (0, vitest_1.expect)(registry.on).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('waits for a synopsis resuming the same session to exit', async () => {
        const { registry, exit, emitter } = makeRegistry([
            { sessionId: 'agent-1-synopsis-123', agentSessionId: 'thread-a' },
        ]);
        let settled = false;
        const pending = (0, synopsisWriterGate_1.awaitSynopsisWriters)(registry, 'thread-a').then((r) => {
            settled = true;
            return r;
        });
        await vitest_1.vi.advanceTimersByTimeAsync(5000);
        (0, vitest_1.expect)(settled).toBe(false);
        exit('agent-1-synopsis-123');
        const result = await pending;
        (0, vitest_1.expect)(result.waitedFor).toEqual(['agent-1-synopsis-123']);
        (0, vitest_1.expect)(result.killed).toEqual([]);
        (0, vitest_1.expect)(registry.kill).not.toHaveBeenCalled();
        (0, vitest_1.expect)(emitter.listenerCount('exit')).toBe(0);
    });
    (0, vitest_1.it)('kills a synopsis that outlives the wait', async () => {
        const { registry } = makeRegistry([
            { sessionId: 'agent-1-synopsis-123', agentSessionId: 'thread-a' },
        ]);
        const pending = (0, synopsisWriterGate_1.awaitSynopsisWriters)(registry, 'thread-a', {
            waitMs: 1000,
            killGraceMs: 500,
        });
        await vitest_1.vi.advanceTimersByTimeAsync(1000);
        const result = await pending;
        (0, vitest_1.expect)(registry.kill).toHaveBeenCalledWith('agent-1-synopsis-123');
        (0, vitest_1.expect)(result.killed).toEqual(['agent-1-synopsis-123']);
    });
    (0, vitest_1.it)('does not wait on a non-synopsis process holding the session', async () => {
        const { registry } = makeRegistry([
            { sessionId: 'agent-1-ai-tab-1', agentSessionId: 'thread-a' },
            { sessionId: 'agent-1-batch-123', agentSessionId: 'thread-a' },
        ]);
        const result = await (0, synopsisWriterGate_1.awaitSynopsisWriters)(registry, 'thread-a');
        (0, vitest_1.expect)(result.waitedFor).toEqual([]);
    });
});
