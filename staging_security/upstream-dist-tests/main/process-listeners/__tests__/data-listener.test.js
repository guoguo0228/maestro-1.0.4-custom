"use strict";
/**
 * Tests for data listener.
 * Handles process output data including group chat buffering and web broadcasting.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const data_listener_1 = require("../data-listener");
(0, vitest_1.describe)('Data Listener', () => {
    let mockProcessManager;
    let mockSafeSend;
    let mockGetWebServer;
    let mockWebServer;
    let mockOutputBuffer;
    let mockOutputParser;
    let mockDebugLog;
    let mockPatterns;
    let eventHandlers;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        eventHandlers = new Map();
        mockSafeSend = vitest_1.vi.fn();
        mockWebServer = {
            broadcastToSessionClients: vitest_1.vi.fn(),
        };
        mockGetWebServer = vitest_1.vi.fn().mockReturnValue(mockWebServer);
        mockOutputBuffer = {
            appendToGroupChatBuffer: vitest_1.vi.fn().mockReturnValue(100),
            getGroupChatBufferedOutput: vitest_1.vi.fn().mockReturnValue('test output'),
            clearGroupChatBuffer: vitest_1.vi.fn(),
        };
        mockOutputParser = {
            extractTextFromStreamJson: vitest_1.vi.fn().mockReturnValue('parsed response'),
            parseParticipantSessionId: vitest_1.vi.fn().mockReturnValue(null),
        };
        mockDebugLog = vitest_1.vi.fn();
        mockPatterns = {
            REGEX_MODERATOR_SESSION: /^group-chat-(.+)-moderator-/,
            REGEX_MODERATOR_SESSION_TIMESTAMP: /^group-chat-(.+)-moderator-\d+$/,
            REGEX_AI_SUFFIX: /-ai-.+$/,
            REGEX_AI_TAB_ID: /-ai-(.+?)(?:-fp-\d+)?$/,
            REGEX_BATCH_SESSION: /-batch-\d+$/,
            REGEX_SYNOPSIS_SESSION: /-synopsis-\d+$/,
        };
        mockProcessManager = {
            on: vitest_1.vi.fn((event, handler) => {
                eventHandlers.set(event, handler);
            }),
        };
    });
    const setupListener = () => {
        (0, data_listener_1.setupDataListener)(mockProcessManager, {
            safeSend: mockSafeSend,
            getWebServer: mockGetWebServer,
            outputBuffer: mockOutputBuffer,
            outputParser: mockOutputParser,
            debugLog: mockDebugLog,
            patterns: mockPatterns,
        });
    };
    (0, vitest_1.describe)('Event Registration', () => {
        (0, vitest_1.it)('should register the data event listener', () => {
            setupListener();
            (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('data', vitest_1.expect.any(Function));
        });
    });
    (0, vitest_1.describe)('Regular Process Data', () => {
        (0, vitest_1.it)('should forward data to renderer for non-group-chat sessions', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('regular-session-123', 'test output');
            // process:data is coalesced (~16ms); flush via the exit boundary.
            eventHandlers.get('exit')?.('regular-session-123');
            (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:data', 'regular-session-123', 'test output');
        });
        (0, vitest_1.it)('should broadcast to web clients for AI sessions with UUID tab IDs', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('51cee651-6629-4de8-abdd-1c1540555f2d-ai-73aaeb23-6673-45a4-8fdf-c769802f79bb', 'test output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalledWith('51cee651-6629-4de8-abdd-1c1540555f2d', vitest_1.expect.objectContaining({
                type: 'session_output',
                sessionId: '51cee651-6629-4de8-abdd-1c1540555f2d',
                tabId: '73aaeb23-6673-45a4-8fdf-c769802f79bb',
                data: 'test output',
                source: 'ai',
            }));
        });
        (0, vitest_1.it)('should extract base session ID correctly from UUID format', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('a053b4b3-95af-46cc-aaa4-3d37785038be-ai-66fc905c-3062-4192-9a84-d239af5fc826', 'test output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalledWith('a053b4b3-95af-46cc-aaa4-3d37785038be', vitest_1.expect.objectContaining({
                sessionId: 'a053b4b3-95af-46cc-aaa4-3d37785038be',
                tabId: '66fc905c-3062-4192-9a84-d239af5fc826',
            }));
        });
    });
    (0, vitest_1.describe)('Moderator Output Buffering', () => {
        (0, vitest_1.it)('should buffer moderator output instead of forwarding', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            const sessionId = 'group-chat-test-chat-123-moderator-abc123';
            handler?.(sessionId, 'moderator output');
            (0, vitest_1.expect)(mockOutputBuffer.appendToGroupChatBuffer).toHaveBeenCalledWith(sessionId, 'moderator output');
            (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should extract group chat ID from moderator session', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            const sessionId = 'group-chat-my-chat-id-moderator-12345';
            handler?.(sessionId, 'test');
            (0, vitest_1.expect)(mockDebugLog).toHaveBeenCalledWith('GroupChat:Debug', vitest_1.expect.stringContaining('my-chat-id'));
        });
        (0, vitest_1.it)('should warn when buffer size exceeds limit', () => {
            mockOutputBuffer.appendToGroupChatBuffer = vitest_1.vi.fn().mockReturnValue(15 * 1024 * 1024); // 15MB
            setupListener();
            const handler = eventHandlers.get('data');
            const sessionId = 'group-chat-test-chat-123-moderator-abc123';
            handler?.(sessionId, 'large output');
            (0, vitest_1.expect)(mockDebugLog).toHaveBeenCalledWith('GroupChat:Debug', vitest_1.expect.stringContaining('WARNING: Buffer size'));
        });
    });
    (0, vitest_1.describe)('Participant Output Buffering', () => {
        (0, vitest_1.beforeEach)(() => {
            mockOutputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue({
                groupChatId: 'test-chat-123',
                participantName: 'TestAgent',
            });
        });
        (0, vitest_1.it)('should buffer participant output instead of forwarding', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 'participant output');
            (0, vitest_1.expect)(mockOutputBuffer.appendToGroupChatBuffer).toHaveBeenCalledWith(sessionId, 'participant output');
            (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should warn when participant buffer size exceeds limit', () => {
            mockOutputBuffer.appendToGroupChatBuffer = vitest_1.vi.fn().mockReturnValue(15 * 1024 * 1024); // 15MB
            setupListener();
            const handler = eventHandlers.get('data');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 'large output');
            (0, vitest_1.expect)(mockDebugLog).toHaveBeenCalledWith('GroupChat:Debug', vitest_1.expect.stringContaining('WARNING: Buffer size'));
        });
    });
    (0, vitest_1.describe)('Group Chat Cross-Domain Containment', () => {
        // Regression: if a sessionId starts with GROUP_CHAT_PREFIX but does NOT
        // match any recognized moderator/participant shape (e.g. malformed ID,
        // unknown variant, or a regex tightening rejecting a legacy format),
        // the data MUST be dropped, NOT forwarded to the regular process:data
        // channel or the web broadcast path. Otherwise group-chat transcript
        // bytes leak into the renderer/web-client stream - the suspected root
        // cause of "group chat bled into cue pipeline output".
        (0, vitest_1.it)('drops unrecognized group-chat session data instead of forwarding', () => {
            // Moderator regex won't match (no "-moderator-" anywhere).
            // parseParticipantSessionId mock returns null for anything below.
            mockOutputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue(null);
            setupListener();
            const handler = eventHandlers.get('data');
            // Shape starts with group-chat- but matches neither moderator nor
            // the participant parser (mocked to null).
            handler?.('group-chat-something-weird-shape', 'secret transcript bytes');
            (0, vitest_1.expect)(mockSafeSend).not.toHaveBeenCalled();
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).not.toHaveBeenCalled();
            (0, vitest_1.expect)(mockOutputBuffer.appendToGroupChatBuffer).not.toHaveBeenCalled();
            (0, vitest_1.expect)(mockDebugLog).toHaveBeenCalledWith('GroupChat:Debug', vitest_1.expect.stringContaining('unrecognized group-chat sessionId shape'));
        });
        (0, vitest_1.it)('still forwards non-group-chat data normally', () => {
            mockOutputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue(null);
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('plain-session', 'plain data');
            eventHandlers.get('exit')?.('plain-session');
            (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:data', 'plain-session', 'plain data');
        });
    });
    (0, vitest_1.describe)('Web Broadcast Filtering', () => {
        (0, vitest_1.it)('should broadcast PTY terminal output as terminal_data', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-terminal', 'terminal output');
            eventHandlers.get('exit')?.('session-123-terminal');
            // Should broadcast as terminal_data (for xterm.js in web client)
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalledWith('session-123', vitest_1.expect.objectContaining({
                type: 'terminal_data',
                sessionId: 'session-123',
                data: 'terminal output',
            }));
            // Should NOT broadcast as session_output
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).not.toHaveBeenCalledWith(vitest_1.expect.anything(), vitest_1.expect.objectContaining({ type: 'session_output' }));
            // Should still forward to renderer
            (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:data', 'session-123-terminal', 'terminal output');
        });
        (0, vitest_1.it)('should skip batch session output using regex pattern', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-batch-1234567890', 'batch output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should skip synopsis session output using regex pattern', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-synopsis-1234567890', 'synopsis output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should NOT skip sessions with "batch" in UUID (false positive prevention)', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            // Session ID with "batch" in the UUID but not matching the pattern -batch-{digits}
            handler?.('session-batch-uuid-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'output');
            // Should broadcast because it doesn't match the -batch-\d+$ pattern
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalled();
        });
        (0, vitest_1.it)('should broadcast when no web server is available', () => {
            mockGetWebServer = vitest_1.vi.fn().mockReturnValue(null);
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'test output');
            eventHandlers.get('exit')?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890');
            // Should still forward to renderer
            (0, vitest_1.expect)(mockSafeSend).toHaveBeenCalledWith('process:data', 'session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'test output');
            // But not broadcast (no web server)
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('Message ID Generation', () => {
        (0, vitest_1.it)('should generate unique message IDs for broadcasts', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'output 1');
            handler?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'output 2');
            const calls = mockWebServer.broadcastToSessionClients.mock.calls;
            const msgId1 = calls[0][1].msgId;
            const msgId2 = calls[1][1].msgId;
            (0, vitest_1.expect)(msgId1).toBeDefined();
            (0, vitest_1.expect)(msgId2).toBeDefined();
            (0, vitest_1.expect)(msgId1).not.toBe(msgId2);
        });
        (0, vitest_1.it)('should include timestamp in message ID', () => {
            const beforeTime = Date.now();
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'test output');
            const msgId = mockWebServer.broadcastToSessionClients.mock.calls[0][1].msgId;
            const timestamp = parseInt(msgId.split('-')[0], 10);
            (0, vitest_1.expect)(timestamp).toBeGreaterThanOrEqual(beforeTime);
            (0, vitest_1.expect)(timestamp).toBeLessThanOrEqual(Date.now());
        });
    });
    (0, vitest_1.describe)('Source Detection', () => {
        (0, vitest_1.it)('should identify AI source from session ID', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123-ai-a1b2c3d4-e5f6-7890-abcd-ef1234567890', 'ai output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalledWith(vitest_1.expect.anything(), vitest_1.expect.objectContaining({ source: 'ai' }));
        });
        (0, vitest_1.it)('should identify terminal source for non-AI sessions', () => {
            setupListener();
            const handler = eventHandlers.get('data');
            handler?.('session-123', 'terminal output');
            (0, vitest_1.expect)(mockWebServer.broadcastToSessionClients).toHaveBeenCalledWith(vitest_1.expect.anything(), vitest_1.expect.objectContaining({ source: 'terminal' }));
        });
    });
});
