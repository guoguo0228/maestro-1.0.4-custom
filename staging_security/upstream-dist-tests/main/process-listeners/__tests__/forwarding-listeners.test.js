"use strict";
/**
 * Tests for forwarding listeners.
 * These listeners simply forward process events to the renderer via IPC.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const forwarding_listeners_1 = require("../forwarding-listeners");
(0, vitest_1.describe)('Forwarding Listeners', () => {
    let mockProcessManager;
    let mockSafeSend;
    let eventHandlers;
    let mockDeps;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        vitest_1.vi.useFakeTimers();
        eventHandlers = new Map();
        mockSafeSend = vitest_1.vi.fn();
        mockDeps = {
            safeSend: mockSafeSend,
            getWebServer: () => null,
            patterns: {
                REGEX_AI_SUFFIX: /-ai-.+$/,
                REGEX_AI_TAB_ID: /-ai-(.+?)(?:-fp-\d+)?$/,
            },
        };
        mockProcessManager = {
            on: vitest_1.vi.fn((event, handler) => {
                eventHandlers.set(event, handler);
            }),
        };
    });
    (0, vitest_1.afterEach)(() => {
        vitest_1.vi.useRealTimers();
    });
    (0, vitest_1.it)('should register all forwarding event listeners', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('slash-commands', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('thinking-chunk', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('tool-execution', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('stderr', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('query-complete', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('exit', vitest_1.expect.any(Function));
    });
    (0, vitest_1.it)('should forward slash-commands events to renderer', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('slash-commands');
        const testSessionId = 'test-session-123';
        const testCommands = ['/help', '/clear'];
        handler?.(testSessionId, testCommands);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:slash-commands', testSessionId, testCommands);
    });
    (0, vitest_1.it)('should buffer thinking-chunk events and flush after the coalesce window', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('thinking-chunk');
        const testSessionId = 'test-session-123';
        handler?.(testSessionId, 'think');
        handler?.(testSessionId, 'ing...');
        // Nothing should have been sent yet - chunks are still buffered.
        (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
        // Advance past the flush interval; the buffered content should arrive
        // as a single coalesced send.
        vitest_1.vi.advanceTimersByTime(50);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledTimes(1);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', testSessionId, 'thinking...');
    });
    (0, vitest_1.it)('should flush thinking-chunk buffer immediately when the size cap is hit', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('thinking-chunk');
        const testSessionId = 'test-session-123';
        // 8KB threshold - push a payload that exceeds it in a single chunk.
        const big = 'x'.repeat(9 * 1024);
        handler?.(testSessionId, big);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledTimes(1);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', testSessionId, big);
    });
    (0, vitest_1.it)('should keep thinking-chunk buffers per session', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('thinking-chunk');
        handler?.('session-a', 'a-content');
        handler?.('session-b', 'b-content');
        vitest_1.vi.advanceTimersByTime(50);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledTimes(2);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', 'session-a', 'a-content');
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', 'session-b', 'b-content');
    });
    (0, vitest_1.it)('should flush pending thinking-chunk content on query-complete', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const thinking = eventHandlers.get('thinking-chunk');
        const queryComplete = eventHandlers.get('query-complete');
        const testSessionId = 'test-session-123';
        thinking?.(testSessionId, 'tail');
        (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
        queryComplete?.(testSessionId, {});
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', testSessionId, 'tail');
    });
    (0, vitest_1.it)('should flush pending thinking-chunk content on exit', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const thinking = eventHandlers.get('thinking-chunk');
        const exitHandler = eventHandlers.get('exit');
        const testSessionId = 'test-session-123';
        thinking?.(testSessionId, 'final-bit');
        exitHandler?.(testSessionId, 0);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:thinking-chunk', testSessionId, 'final-bit');
    });
    (0, vitest_1.it)('should ignore empty thinking-chunk content', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('thinking-chunk');
        handler?.('test-session', '');
        vitest_1.vi.advanceTimersByTime(50);
        (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should forward tool-execution events to renderer', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('tool-execution');
        const testSessionId = 'test-session-123';
        const testToolExecution = { tool: 'read_file', status: 'completed' };
        handler?.(testSessionId, testToolExecution);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:tool-execution', testSessionId, testToolExecution);
    });
    (0, vitest_1.it)('should emit a metadata-only tool.executed plugin event alongside the renderer forward', () => {
        const emitPluginEvent = vitest_1.vi.fn();
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, { ...mockDeps, emitPluginEvent });
        const handler = eventHandlers.get('tool-execution');
        const testSessionId = 'test-session-123';
        const toolEvent = {
            toolName: 'read_file',
            toolCallId: 'call-7',
            timestamp: 1700000000000,
            state: { status: 'completed', input: { path: '/secret' }, output: 'file contents' },
        };
        handler?.(testSessionId, toolEvent);
        // (a) renderer forward is unchanged - still the full tool event.
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:tool-execution', testSessionId, toolEvent);
        // (b) plugin event carries name + timing only, never the state blob.
        (0, vitest_1.expect)(emitPluginEvent).toHaveBeenCalledTimes(1);
        const event = emitPluginEvent.mock.calls[0][0];
        (0, vitest_1.expect)(event.topic).toBe('tool.executed');
        (0, vitest_1.expect)(event.payload).toEqual({
            sessionId: testSessionId,
            toolName: 'read_file',
            toolCallId: 'call-7',
            timestamp: 1700000000000,
            phase: 'completed',
        });
        (0, vitest_1.expect)(event.payload).not.toHaveProperty('state');
        (0, vitest_1.expect)(JSON.stringify(event.payload)).not.toContain('/secret');
    });
    (0, vitest_1.it)('should omit phase when the tool state carries no status string', () => {
        const emitPluginEvent = vitest_1.vi.fn();
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, { ...mockDeps, emitPluginEvent });
        eventHandlers.get('tool-execution')?.('s1', {
            toolName: 'bash',
            timestamp: 5,
            state: 'raw-string-state',
        });
        (0, vitest_1.expect)(emitPluginEvent.mock.calls[0][0].payload).toEqual({
            sessionId: 's1',
            toolName: 'bash',
            timestamp: 5,
        });
    });
    (0, vitest_1.it)('should not throw when no plugin event emitter is injected', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('tool-execution');
        (0, vitest_1.expect)(() => handler?.('s1', { toolName: 'read_file', timestamp: 1, state: { status: 'running' } })).not.toThrow();
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:tool-execution', 's1', vitest_1.expect.objectContaining({ toolName: 'read_file' }));
    });
    (0, vitest_1.it)('should forward stderr events to renderer', () => {
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        const handler = eventHandlers.get('stderr');
        const testSessionId = 'test-session-123';
        const testStderr = 'Error: something went wrong';
        handler?.(testSessionId, testStderr);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:stderr', testSessionId, testStderr);
    });
    (0, vitest_1.it)('does NOT forward command-exit - that moved to the data listener', () => {
        // `process:command-exit` has to be sent AFTER the coalesced process:data
        // buffer is flushed, or a fast command's output arrives after its own exit
        // and gets dropped. This module is registered BEFORE the data listener, so
        // forwarding it from here would always beat that flush. See
        // data-listener.ts and its test for the ordering guarantee.
        (0, forwarding_listeners_1.setupForwardingListeners)(mockProcessManager, mockDeps);
        (0, vitest_1.expect)(eventHandlers.get('command-exit')).toBeUndefined();
        (0, vitest_1.expect)(mockProcessManager.on).not.toHaveBeenCalledWith('command-exit', vitest_1.expect.any(Function));
    });
});
