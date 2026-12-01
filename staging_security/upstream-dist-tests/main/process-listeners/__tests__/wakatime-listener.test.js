"use strict";
/**
 * Tests for WakaTime heartbeat listener.
 * Verifies that data and thinking-chunk events trigger heartbeats for interactive sessions,
 * query-complete events trigger heartbeats for batch/auto-run,
 * tool-execution events accumulate file paths for file-level heartbeats,
 * usage events flush file heartbeats for interactive sessions (debounced),
 * and exit events clean up sessions and pending file data.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const path = __importStar(require("path"));
const wakatime_listener_1 = require("../wakatime-listener");
(0, vitest_1.describe)('WakaTime Listener', () => {
    let mockProcessManager;
    let mockWakaTimeManager;
    let mockSettingsStore;
    let eventHandlers;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        eventHandlers = new Map();
        let eventCounter = 0;
        mockProcessManager = {
            on: vitest_1.vi.fn((event, handler) => {
                const key = eventHandlers.has(event) ? `${event}:${++eventCounter}` : event;
                eventHandlers.set(key, handler);
            }),
            get: vitest_1.vi.fn(),
        };
        mockWakaTimeManager = {
            sendHeartbeat: vitest_1.vi.fn().mockResolvedValue(undefined),
            sendFileHeartbeats: vitest_1.vi.fn().mockResolvedValue(undefined),
            removeSession: vitest_1.vi.fn(),
        };
        mockSettingsStore = {
            get: vitest_1.vi.fn((key, defaultValue) => {
                if (key === 'wakatimeEnabled')
                    return true;
                return defaultValue;
            }),
            onDidChange: vitest_1.vi.fn(),
        };
    });
    (0, vitest_1.it)('should register data, thinking-chunk, tool-execution, query-complete, usage, and exit event listeners', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('data', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('thinking-chunk', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('tool-execution', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('query-complete', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('usage', vitest_1.expect.any(Function));
        (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('exit', vitest_1.expect.any(Function));
    });
    (0, vitest_1.it)('should send heartbeat on data event for AI sessions', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-abc',
            toolType: 'claude-code',
            cwd: '/home/user/project',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
            projectPath: '/home/user/project',
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-abc', 'some output data');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-abc', 'project', '/home/user/project', { source: undefined, isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should send heartbeat on thinking-chunk event', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-thinking',
            toolType: 'claude-code',
            cwd: '/home/user/project',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
            projectPath: '/home/user/project',
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('thinking-chunk');
        handler?.('session-thinking', 'reasoning text...');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-thinking', 'project', '/home/user/project', { source: undefined, isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should skip heartbeat on data event for terminal sessions', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-terminal',
            toolType: 'terminal',
            cwd: '/home/user',
            pid: 1234,
            isTerminal: true,
            startTime: Date.now(),
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-terminal', 'terminal output');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should skip heartbeat on data event when process not found', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue(undefined);
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-unknown', 'data');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should fall back to cwd when projectPath is missing on data event', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-no-path',
            toolType: 'codex',
            cwd: '/home/user/fallback',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-no-path', 'output');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-no-path', 'fallback', '/home/user/fallback', { source: undefined, isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should send heartbeat on query-complete with projectPath and source', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('query-complete');
        const queryData = {
            sessionId: 'session-abc',
            agentType: 'claude-code',
            source: 'user',
            startTime: Date.now(),
            duration: 5000,
            projectPath: '/home/user/project',
            tabId: 'My Project Tab',
        };
        handler?.('session-abc', queryData);
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-abc', 'project', '/home/user/project', { source: 'user', isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should fallback to sessionId when projectPath is missing on query-complete', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('query-complete');
        const queryData = {
            sessionId: 'session-fallback',
            agentType: 'claude-code',
            source: 'user',
            startTime: Date.now(),
            duration: 1000,
        };
        handler?.('session-fallback', queryData);
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-fallback', 'session-fallback', undefined, { source: 'user', isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should forward querySource auto on data event', () => {
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-auto',
            toolType: 'claude-code',
            cwd: '/home/user/project',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
            projectPath: '/home/user/project',
            querySource: 'auto',
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-auto', 'output');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-auto', 'project', '/home/user/project', { source: 'auto', isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should forward source auto on query-complete', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('query-complete');
        const queryData = {
            sessionId: 'session-auto',
            agentType: 'claude-code',
            source: 'auto',
            startTime: Date.now(),
            duration: 5000,
            projectPath: '/home/user/project',
        };
        handler?.('session-auto', queryData);
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalledWith('session-auto', 'project', '/home/user/project', { source: 'auto', isRemote: false, origin: 'desktop' });
    });
    (0, vitest_1.it)('should remove session on exit event', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('exit');
        handler?.('session-exit-123');
        (0, vitest_1.expect)(mockWakaTimeManager.removeSession).toHaveBeenCalledWith('session-exit-123');
    });
    (0, vitest_1.it)('should skip heartbeat on data event when WakaTime is disabled', () => {
        mockSettingsStore.get.mockImplementation((key, defaultValue) => {
            if (key === 'wakatimeEnabled')
                return false;
            return defaultValue;
        });
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-abc',
            toolType: 'claude-code',
            cwd: '/home/user/project',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
            projectPath: '/home/user/project',
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('data');
        handler?.('session-abc', 'some output data');
        (0, vitest_1.expect)(mockProcessManager.get).not.toHaveBeenCalled();
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should skip heartbeat on thinking-chunk event when WakaTime is disabled', () => {
        mockSettingsStore.get.mockImplementation((key, defaultValue) => {
            if (key === 'wakatimeEnabled')
                return false;
            return defaultValue;
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('thinking-chunk');
        handler?.('session-thinking', 'reasoning...');
        (0, vitest_1.expect)(mockProcessManager.get).not.toHaveBeenCalled();
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should skip heartbeat on query-complete event when WakaTime is disabled', () => {
        mockSettingsStore.get.mockImplementation((key, defaultValue) => {
            if (key === 'wakatimeEnabled')
                return false;
            return defaultValue;
        });
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        const handler = eventHandlers.get('query-complete');
        const queryData = {
            sessionId: 'session-abc',
            agentType: 'claude-code',
            source: 'user',
            startTime: Date.now(),
            duration: 5000,
            projectPath: '/home/user/project',
        };
        handler?.('session-abc', queryData);
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should react to onDidChange for wakatimeEnabled', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        // Verify onDidChange was registered
        (0, vitest_1.expect)(mockSettingsStore.onDidChange).toHaveBeenCalledWith('wakatimeEnabled', vitest_1.expect.any(Function));
        // Simulate runtime toggle: disable WakaTime
        const changeCallback = mockSettingsStore.onDidChange.mock.calls[0][1];
        changeCallback(false);
        vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
            sessionId: 'session-abc',
            toolType: 'claude-code',
            cwd: '/home/user/project',
            pid: 1234,
            isTerminal: false,
            startTime: Date.now(),
            projectPath: '/home/user/project',
        });
        const handler = eventHandlers.get('data');
        handler?.('session-abc', 'output');
        (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('should subscribe to wakatimeDetailedTracking changes', () => {
        (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
        (0, vitest_1.expect)(mockSettingsStore.onDidChange).toHaveBeenCalledWith('wakatimeDetailedTracking', vitest_1.expect.any(Function));
    });
    (0, vitest_1.describe)('tool-execution file collection', () => {
        let toolExecutionHandler;
        let queryCompleteHandler;
        (0, vitest_1.beforeEach)(() => {
            // Enable both wakatime and detailed tracking
            mockSettingsStore.get.mockImplementation((key, defaultValue) => {
                if (key === 'wakatimeEnabled')
                    return true;
                if (key === 'wakatimeDetailedTracking')
                    return true;
                return defaultValue;
            });
            (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
            toolExecutionHandler = eventHandlers.get('tool-execution');
            queryCompleteHandler = eventHandlers.get('query-complete');
        });
        (0, vitest_1.it)('should accumulate file paths from write tool executions', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/src/index.ts' } },
                timestamp: 1000,
            });
            // Trigger query-complete to flush
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/home/user/project/src/index.ts', timestamp: 1000 }], 'project', '/home/user/project', { source: 'user', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should forward auto source to sendFileHeartbeats on query-complete', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/src/index.ts' } },
                timestamp: 1000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'auto',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/home/user/project/src/index.ts', timestamp: 1000 }], 'project', '/home/user/project', { source: 'auto', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should ignore non-write tool executions', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Read',
                state: { input: { file_path: '/home/user/project/src/index.ts' } },
                timestamp: 1000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should deduplicate file paths keeping latest timestamp', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Edit',
                state: { input: { file_path: '/home/user/project/src/app.ts' } },
                timestamp: 1000,
            });
            toolExecutionHandler('session-1', {
                toolName: 'Edit',
                state: { input: { file_path: '/home/user/project/src/app.ts' } },
                timestamp: 2000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/home/user/project/src/app.ts', timestamp: 2000 }], 'project', '/home/user/project', { source: 'user', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should resolve relative file paths using projectPath', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: 'src/utils.ts' } },
                timestamp: 1000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: path.resolve('/home/user/project', 'src/utils.ts'), timestamp: 1000 }], 'project', '/home/user/project', { source: 'user', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should not resolve already-absolute file paths', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/absolute/path/file.ts' } },
                timestamp: 1000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/absolute/path/file.ts', timestamp: 1000 }], 'project', '/home/user/project', { source: 'user', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should clear pending files after flushing on query-complete', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // First query-complete should flush
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledTimes(1);
            // Second query-complete should NOT call sendFileHeartbeats (already flushed)
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledTimes(1);
        });
        (0, vitest_1.it)('should skip tool-execution collection when wakatime is disabled', () => {
            // Disable wakatime via onDidChange callback
            const enabledCallback = mockSettingsStore.onDidChange.mock.calls.find((c) => c[0] === 'wakatimeEnabled')[1];
            enabledCallback(false);
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // Re-enable for query-complete to fire
            enabledCallback(true);
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should skip tool-execution collection when detailed tracking is disabled', () => {
            // Disable detailed tracking via onDidChange callback
            const detailedCallback = mockSettingsStore.onDidChange.mock.calls.find((c) => c[0] === 'wakatimeDetailedTracking')[1];
            detailedCallback(false);
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should not flush file heartbeats on query-complete when detailed tracking is disabled', () => {
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // Disable detailed tracking before query-complete
            const detailedCallback = mockSettingsStore.onDidChange.mock.calls.find((c) => c[0] === 'wakatimeDetailedTracking')[1];
            detailedCallback(false);
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            // Regular heartbeat should still be sent
            (0, vitest_1.expect)(mockWakaTimeManager.sendHeartbeat).toHaveBeenCalled();
            // But file heartbeats should not
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('exit cleanup of pending files', () => {
        (0, vitest_1.it)('should clean up pending files on exit', () => {
            mockSettingsStore.get.mockImplementation((key, defaultValue) => {
                if (key === 'wakatimeEnabled')
                    return true;
                if (key === 'wakatimeDetailedTracking')
                    return true;
                return defaultValue;
            });
            (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
            const toolExecutionHandler = eventHandlers.get('tool-execution');
            const exitHandler = eventHandlers.get('exit');
            const queryCompleteHandler = eventHandlers.get('query-complete');
            // Accumulate a file
            toolExecutionHandler('session-1', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // Exit cleans up
            exitHandler('session-1');
            // query-complete should not find any pending files
            queryCompleteHandler('session-1', {
                sessionId: 'session-1',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('usage-based file flush', () => {
        let toolExecutionHandler;
        let usageHandler;
        let queryCompleteHandler;
        let exitHandler;
        const usageStats = {
            inputTokens: 100,
            outputTokens: 50,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            totalCostUsd: 0.01,
            contextWindow: 200000,
        };
        (0, vitest_1.beforeEach)(() => {
            vitest_1.vi.useFakeTimers();
            // Enable both wakatime and detailed tracking
            mockSettingsStore.get.mockImplementation((key, defaultValue) => {
                if (key === 'wakatimeEnabled')
                    return true;
                if (key === 'wakatimeDetailedTracking')
                    return true;
                return defaultValue;
            });
            vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
                sessionId: 'session-interactive',
                toolType: 'claude-code',
                cwd: '/home/user/project',
                pid: 1234,
                isTerminal: false,
                startTime: Date.now(),
                projectPath: '/home/user/project',
            });
            (0, wakatime_listener_1.setupWakaTimeListener)(mockProcessManager, mockWakaTimeManager, mockSettingsStore);
            toolExecutionHandler = eventHandlers.get('tool-execution');
            usageHandler = eventHandlers.get('usage');
            queryCompleteHandler = eventHandlers.get('query-complete');
            exitHandler = eventHandlers.get('exit');
        });
        (0, vitest_1.afterEach)(() => {
            vitest_1.vi.useRealTimers();
        });
        (0, vitest_1.it)('should flush file heartbeats after usage event debounce', () => {
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/src/app.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            // Should NOT have flushed yet (debounce pending)
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
            // Advance past debounce delay
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/home/user/project/src/app.ts', timestamp: 1000 }], 'project', '/home/user/project', { source: undefined, isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should debounce multiple rapid usage events into one flush', () => {
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // Fire usage three times in quick succession
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(200);
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(200);
            // Add another file between usage events
            toolExecutionHandler('session-interactive', {
                toolName: 'Edit',
                state: { input: { file_path: '/home/user/project/b.ts' } },
                timestamp: 2000,
            });
            usageHandler('session-interactive', usageStats);
            // Still not flushed
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
            // Advance past the final debounce
            vitest_1.vi.advanceTimersByTime(500);
            // Should flush once with both files
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledTimes(1);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith(vitest_1.expect.arrayContaining([
                { filePath: '/home/user/project/a.ts', timestamp: 1000 },
                { filePath: '/home/user/project/b.ts', timestamp: 2000 },
            ]), 'project', '/home/user/project', { source: undefined, isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should not double-flush when query-complete fires after usage accumulation', () => {
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // usage fires (starts debounce timer)
            usageHandler('session-interactive', usageStats);
            // Before debounce fires, query-complete fires (batch scenario)
            queryCompleteHandler('session-interactive', {
                sessionId: 'session-interactive',
                agentType: 'claude-code',
                source: 'user',
                startTime: 0,
                duration: 5000,
                projectPath: '/home/user/project',
            });
            // query-complete already flushed
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledTimes(1);
            // Advance past debounce -- should NOT flush again
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledTimes(1);
        });
        (0, vitest_1.it)('should skip usage flush when no pending files exist', () => {
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should skip usage flush when wakatime is disabled', () => {
            const enabledCallback = mockSettingsStore.onDidChange.mock.calls.find((c) => c[0] === 'wakatimeEnabled')[1];
            enabledCallback(false);
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            // Re-enable so usage handler runs, but no files accumulated
            enabledCallback(true);
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should skip usage flush when detailed tracking is disabled', () => {
            const detailedCallback = mockSettingsStore.onDidChange.mock.calls.find((c) => c[0] === 'wakatimeDetailedTracking')[1];
            detailedCallback(false);
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should resolve relative file paths using managedProcess.projectPath', () => {
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: 'src/utils.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: path.resolve('/home/user/project', 'src/utils.ts'), timestamp: 1000 }], 'project', '/home/user/project', { source: undefined, isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should fall back to cwd when projectPath is missing', () => {
            vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
                sessionId: 'session-interactive',
                toolType: 'claude-code',
                cwd: '/home/user/fallback',
                pid: 1234,
                isTerminal: false,
                startTime: Date.now(),
            });
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: 'src/utils.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: path.resolve('/home/user/fallback', 'src/utils.ts'), timestamp: 1000 }], 'fallback', '/home/user/fallback', { source: undefined, isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should clean up usage flush timer on exit', () => {
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            // Exit before debounce fires
            exitHandler('session-interactive');
            // Advance past debounce -- should NOT flush
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should forward querySource auto on usage flush', () => {
            vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
                sessionId: 'session-interactive',
                toolType: 'claude-code',
                cwd: '/home/user/project',
                pid: 1234,
                isTerminal: false,
                startTime: Date.now(),
                projectPath: '/home/user/project',
                querySource: 'auto',
            });
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).toHaveBeenCalledWith([{ filePath: '/home/user/project/a.ts', timestamp: 1000 }], 'project', '/home/user/project', { source: 'auto', isRemote: false, origin: 'desktop' });
        });
        (0, vitest_1.it)('should skip flush for terminal sessions', () => {
            vitest_1.vi.mocked(mockProcessManager.get).mockReturnValue({
                sessionId: 'session-interactive',
                toolType: 'terminal',
                cwd: '/home/user',
                pid: 1234,
                isTerminal: true,
                startTime: Date.now(),
            });
            toolExecutionHandler('session-interactive', {
                toolName: 'Write',
                state: { input: { file_path: '/home/user/project/a.ts' } },
                timestamp: 1000,
            });
            usageHandler('session-interactive', usageStats);
            vitest_1.vi.advanceTimersByTime(500);
            (0, vitest_1.expect)(mockWakaTimeManager.sendFileHeartbeats).not.toHaveBeenCalled();
        });
    });
});
