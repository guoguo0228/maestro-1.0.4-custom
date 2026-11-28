"use strict";
/**
 * Tests for usage listener.
 * Handles token/cost statistics from AI responses.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const usage_listener_1 = require("../usage-listener");
(0, vitest_1.describe)('Usage Listener', () => {
    let mockProcessManager;
    let mockDeps;
    let eventHandlers;
    const createMockUsageStats = (overrides = {}) => ({
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadInputTokens: 200,
        cacheCreationInputTokens: 100,
        totalCostUsd: 0.05,
        contextWindow: 100000,
        ...overrides,
    });
    // Create a minimal mock group chat
    const createMockGroupChat = () => ({
        id: 'test-chat-123',
        name: 'Test Chat',
        moderatorAgentId: 'claude-code',
        moderatorSessionId: 'group-chat-test-chat-123-moderator',
        participants: [
            {
                name: 'TestAgent',
                agentId: 'claude-code',
                sessionId: 'group-chat-test-chat-123-participant-TestAgent-abc123',
                addedAt: Date.now(),
            },
        ],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        logPath: '/tmp/test-chat.log',
        imagesDir: '/tmp/test-chat-images',
    });
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        eventHandlers = new Map();
        mockProcessManager = {
            on: vitest_1.vi.fn((event, handler) => {
                eventHandlers.set(event, handler);
            }),
        };
        mockDeps = {
            safeSend: vitest_1.vi.fn(),
            logger: {
                info: vitest_1.vi.fn(),
                error: vitest_1.vi.fn(),
                warn: vitest_1.vi.fn(),
                debug: vitest_1.vi.fn(),
            },
            groupChatEmitters: {
                emitParticipantsChanged: vitest_1.vi.fn(),
                emitModeratorUsage: vitest_1.vi.fn(),
            },
            groupChatStorage: {
                loadGroupChat: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
                updateGroupChat: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
                updateParticipant: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
            },
            outputParser: {
                extractTextFromStreamJson: vitest_1.vi.fn().mockReturnValue('parsed response'),
                parseParticipantSessionId: vitest_1.vi.fn().mockReturnValue(null),
            },
            usageAggregator: {
                calculateContextTokens: vitest_1.vi.fn().mockReturnValue(1800),
            },
            patterns: {
                REGEX_MODERATOR_SESSION: /^group-chat-(.+)-moderator-/,
                REGEX_MODERATOR_SESSION_TIMESTAMP: /^group-chat-(.+)-moderator-\d+$/,
                REGEX_AI_SUFFIX: /-ai-.+$/,
                REGEX_AI_TAB_ID: /-ai-(.+?)(?:-fp-\d+)?$/,
                REGEX_BATCH_SESSION: /-batch-\d+$/,
                REGEX_SYNOPSIS_SESSION: /-synopsis-\d+$/,
            },
        };
    });
    const setupListener = () => {
        (0, usage_listener_1.setupUsageListener)(mockProcessManager, mockDeps);
    };
    (0, vitest_1.describe)('Event Registration', () => {
        (0, vitest_1.it)('should register the usage event listener', () => {
            setupListener();
            (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('usage', vitest_1.expect.any(Function));
        });
    });
    (0, vitest_1.describe)('Regular Process Usage', () => {
        (0, vitest_1.it)('should forward usage stats to renderer', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('regular-session-123', usageStats);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:usage', 'regular-session-123', usageStats);
        });
    });
    (0, vitest_1.describe)('Participant Usage', () => {
        (0, vitest_1.beforeEach)(() => {
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue({
                groupChatId: 'test-chat-123',
                participantName: 'TestAgent',
            });
        });
        (0, vitest_1.it)('should update participant with usage stats', async () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatStorage.updateParticipant).toHaveBeenCalledWith('test-chat-123', 'TestAgent', vitest_1.expect.objectContaining({
                    contextUsage: vitest_1.expect.any(Number),
                    tokenCount: 1800,
                    totalCost: 0.05,
                }));
            });
        });
        (0, vitest_1.it)('should calculate context usage percentage correctly', async () => {
            mockDeps.usageAggregator.calculateContextTokens = vitest_1.vi.fn().mockReturnValue(50000); // 50% of 100000
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats({ contextWindow: 100000 });
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatStorage.updateParticipant).toHaveBeenCalledWith('test-chat-123', 'TestAgent', vitest_1.expect.objectContaining({
                    contextUsage: 50,
                }));
            });
        });
        (0, vitest_1.it)('should handle zero context window gracefully', async () => {
            // When contextWindow is 0, it falls back to 200000 default
            // With calculateContextTokens returning 1800, expect (1800/200000)*100 = ~1%
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats({ contextWindow: 0 });
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatStorage.updateParticipant).toHaveBeenCalledWith('test-chat-123', 'TestAgent', vitest_1.expect.objectContaining({
                    contextUsage: 1, // 1800/200000 * 100 = 0.9%, rounded to 1%
                }));
            });
        });
        (0, vitest_1.it)('should emit participants changed after update', async () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitParticipantsChanged).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.any(Array));
            });
        });
        (0, vitest_1.it)('should use updateParticipant return value instead of loading chat again (DB caching)', async () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitParticipantsChanged).toHaveBeenCalled();
            });
            // Verify we didn't make a redundant loadGroupChat call
            // The code should use the return value from updateParticipant directly
            (0, vitest_1.expect)(mockDeps.groupChatStorage.loadGroupChat).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should pass exact participants from updateParticipant return value', async () => {
            const specificParticipants = [
                { name: 'Agent1', agentId: 'claude-code', sessionId: 'session-1', addedAt: 1000 },
                { name: 'Agent2', agentId: 'codex', sessionId: 'session-2', addedAt: 2000 },
            ];
            mockDeps.groupChatStorage.updateParticipant = vitest_1.vi.fn().mockResolvedValue({
                ...createMockGroupChat(),
                participants: specificParticipants,
            });
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitParticipantsChanged).toHaveBeenCalledWith('test-chat-123', specificParticipants);
            });
        });
        (0, vitest_1.it)('should handle empty participants array from updateParticipant', async () => {
            mockDeps.groupChatStorage.updateParticipant = vitest_1.vi.fn().mockResolvedValue({
                ...createMockGroupChat(),
                participants: [],
            });
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitParticipantsChanged).toHaveBeenCalledWith('test-chat-123', []);
            });
        });
        (0, vitest_1.it)('should handle undefined emitParticipantsChanged gracefully (optional chaining)', async () => {
            mockDeps.groupChatEmitters.emitParticipantsChanged = undefined;
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            // Should not throw
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatStorage.updateParticipant).toHaveBeenCalled();
            });
            // No error should be logged for the optional emitter
            (0, vitest_1.expect)(mockDeps.logger.error).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should log error when participant update fails', async () => {
            mockDeps.groupChatStorage.updateParticipant = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('DB error'));
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.logger.error).toHaveBeenCalledWith('[GroupChat] Failed to update participant usage', 'ProcessListener', vitest_1.expect.objectContaining({
                    error: 'Error: DB error',
                    participant: 'TestAgent',
                }));
            });
        });
        (0, vitest_1.it)('should still forward to renderer for participant usage', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:usage', 'group-chat-test-chat-123-participant-TestAgent-abc123', usageStats);
        });
    });
    (0, vitest_1.describe)('Moderator Usage', () => {
        (0, vitest_1.it)('should emit moderator usage for moderator sessions', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-moderator-1234567890', usageStats);
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitModeratorUsage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                contextUsage: vitest_1.expect.any(Number),
                totalCost: 0.05,
                tokenCount: 1800,
            }));
        });
        (0, vitest_1.it)('should calculate moderator context usage correctly', () => {
            mockDeps.usageAggregator.calculateContextTokens = vitest_1.vi.fn().mockReturnValue(25000); // 25% of 100000
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats({ contextWindow: 100000 });
            handler?.('group-chat-test-chat-123-moderator-1234567890', usageStats);
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitModeratorUsage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                contextUsage: 25,
            }));
        });
        (0, vitest_1.it)('should still forward to renderer for moderator usage', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-moderator-1234567890', usageStats);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:usage', 'group-chat-test-chat-123-moderator-1234567890', usageStats);
        });
        (0, vitest_1.it)('should handle synthesis moderator sessions', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            handler?.('group-chat-test-chat-123-moderator-synthesis-1234567890', usageStats);
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitModeratorUsage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.any(Object));
        });
    });
    (0, vitest_1.describe)('Usage with Reasoning Tokens', () => {
        (0, vitest_1.it)('should handle usage stats with reasoning tokens', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats({ reasoningTokens: 1000 });
            handler?.('regular-session-123', usageStats);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:usage', 'regular-session-123', vitest_1.expect.objectContaining({ reasoningTokens: 1000 }));
        });
    });
    (0, vitest_1.describe)('Performance Optimization', () => {
        (0, vitest_1.it)('should skip participant parsing for non-group-chat sessions (prefix check)', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            // Regular session ID doesn't start with 'group-chat-'
            handler?.('regular-session-123', usageStats);
            // parseParticipantSessionId should NOT be called for non-group-chat sessions
            (0, vitest_1.expect)(mockDeps.outputParser.parseParticipantSessionId).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should only parse participant session ID for group-chat sessions', () => {
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue(null);
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            // Group chat session ID starts with 'group-chat-'
            handler?.('group-chat-test-123-participant-Agent-abc', usageStats);
            // parseParticipantSessionId SHOULD be called for group-chat sessions
            (0, vitest_1.expect)(mockDeps.outputParser.parseParticipantSessionId).toHaveBeenCalledWith('group-chat-test-123-participant-Agent-abc');
        });
        (0, vitest_1.it)('should skip moderator regex for non-group-chat sessions', () => {
            setupListener();
            const handler = eventHandlers.get('usage');
            const usageStats = createMockUsageStats();
            // Process many non-group-chat sessions - should be fast since regex is skipped
            for (let i = 0; i < 100; i++) {
                handler?.(`regular-session-${i}`, usageStats);
            }
            // Moderator usage should NOT be emitted for any regular sessions
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitModeratorUsage).not.toHaveBeenCalled();
            // But all should still forward to renderer
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledTimes(100);
        });
    });
});
