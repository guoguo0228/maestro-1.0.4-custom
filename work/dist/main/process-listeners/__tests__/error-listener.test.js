"use strict";
/**
 * Tests for error listener.
 * Handles agent errors (auth expired, token exhaustion, rate limits, etc.).
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const error_listener_1 = require("../error-listener");
(0, vitest_1.describe)('Error Listener', () => {
    let mockProcessManager;
    let mockSafeSend;
    let mockLogger;
    let mockFlushPendingData;
    let eventHandlers;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        eventHandlers = new Map();
        mockSafeSend = vitest_1.vi.fn();
        mockFlushPendingData = vitest_1.vi.fn();
        mockLogger = {
            info: vitest_1.vi.fn(),
            error: vitest_1.vi.fn(),
            warn: vitest_1.vi.fn(),
            debug: vitest_1.vi.fn(),
        };
        mockProcessManager = {
            on: vitest_1.vi.fn((event, handler) => {
                eventHandlers.set(event, handler);
            }),
        };
    });
    (0, vitest_1.it)('should register the agent-error event listener', () => {
        (0, error_listener_1.setupErrorListener)(mockProcessManager, { safeSend: mockSafeSend, logger: mockLogger }, mockFlushPendingData);
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('agent-error', vitest_1.expect.any(Function));
    });
    (0, vitest_1.it)('should log agent error and forward to renderer', () => {
        (0, error_listener_1.setupErrorListener)(mockProcessManager, { safeSend: mockSafeSend, logger: mockLogger }, mockFlushPendingData);
        const handler = eventHandlers.get('agent-error');
        const testSessionId = 'test-session-123';
        const testAgentError = {
            type: 'auth_expired',
            agentId: 'claude-code',
            message: 'Authentication token has expired',
            recoverable: true,
            timestamp: Date.now(),
        };
        handler?.(testSessionId, testAgentError);
        (0, vitest_1.expect)(mockLogger.info).toHaveBeenCalledWith('Agent error detected: auth_expired', 'AgentError', vitest_1.expect.objectContaining({
            sessionId: testSessionId,
            agentId: 'claude-code',
            errorType: 'auth_expired',
            message: 'Authentication token has expired',
            recoverable: true,
        }));
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('agent:error', testSessionId, testAgentError);
    });
    // The renderer reads output that lands after an error as the agent having
    // recovered and erases the error, so the output the turn produced has to be
    // released before the error is sent.
    (0, vitest_1.it)("releases the session's buffered output before forwarding the error", () => {
        (0, error_listener_1.setupErrorListener)(mockProcessManager, { safeSend: mockSafeSend, logger: mockLogger }, mockFlushPendingData);
        const testAgentError = {
            type: 'auth_expired',
            agentId: 'claude-code',
            message: 'Authentication failed',
            recoverable: true,
            timestamp: Date.now(),
        };
        eventHandlers.get('agent-error')?.('session-1-ai-tab-1', testAgentError);
        (0, vitest_1.expect)(mockFlushPendingData).toHaveBeenCalledTimes(1);
        (0, vitest_1.expect)(mockFlushPendingData).toHaveBeenCalledWith('session-1-ai-tab-1');
        (0, vitest_1.expect)(mockFlushPendingData.mock.invocationCallOrder[0]).toBeLessThan(vitest_1.vi.mocked(mockSafeSend).mock.invocationCallOrder[0]);
    });
    (0, vitest_1.it)('should handle token exhaustion errors', () => {
        (0, error_listener_1.setupErrorListener)(mockProcessManager, { safeSend: mockSafeSend, logger: mockLogger }, mockFlushPendingData);
        const handler = eventHandlers.get('agent-error');
        const testSessionId = 'session-456';
        const testAgentError = {
            type: 'token_exhaustion',
            agentId: 'codex',
            message: 'Token limit exceeded',
            recoverable: false,
            timestamp: Date.now(),
        };
        handler?.(testSessionId, testAgentError);
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('agent:error', testSessionId, testAgentError);
    });
    (0, vitest_1.it)('should handle rate limit errors', () => {
        (0, error_listener_1.setupErrorListener)(mockProcessManager, { safeSend: mockSafeSend, logger: mockLogger }, mockFlushPendingData);
        const handler = eventHandlers.get('agent-error');
        const testSessionId = 'session-789';
        const testAgentError = {
            type: 'rate_limited',
            agentId: 'opencode',
            message: 'Rate limit exceeded, retry after 60 seconds',
            recoverable: true,
            timestamp: Date.now(),
        };
        handler?.(testSessionId, testAgentError);
        (0, vitest_1.expect)(mockLogger.info).toHaveBeenCalledWith('Agent error detected: rate_limited', 'AgentError', vitest_1.expect.objectContaining({
            sessionId: testSessionId,
            errorType: 'rate_limited',
        }));
        (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('agent:error', testSessionId, testAgentError);
    });
});
