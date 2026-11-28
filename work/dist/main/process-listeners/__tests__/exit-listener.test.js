"use strict";
/**
 * Tests for exit listener.
 * Handles process exit events including group chat moderator/participant exits.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const exit_listener_1 = require("../exit-listener");
(0, vitest_1.describe)('Exit Listener', () => {
    let mockProcessManager;
    let mockDeps;
    let eventHandlers;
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
            powerManager: {
                addBlockReason: vitest_1.vi.fn(),
                removeBlockReason: vitest_1.vi.fn(),
            },
            groupChatEmitters: {
                emitStateChange: vitest_1.vi.fn(),
                emitParticipantState: vitest_1.vi.fn(),
                emitParticipantsChanged: vitest_1.vi.fn(),
                emitModeratorUsage: vitest_1.vi.fn(),
                emitMessage: vitest_1.vi.fn(),
            },
            groupChatRouter: {
                routeModeratorResponse: vitest_1.vi.fn().mockResolvedValue(undefined),
                routeAgentResponse: vitest_1.vi.fn().mockResolvedValue(undefined),
                markParticipantResponded: vitest_1.vi.fn().mockResolvedValue(undefined),
                settleGroupChatToIdle: vitest_1.vi.fn(),
                spawnModeratorSynthesis: vitest_1.vi.fn().mockResolvedValue(undefined),
                getGroupChatReadOnlyState: vitest_1.vi.fn().mockReturnValue(false),
                respawnParticipantWithRecovery: vitest_1.vi.fn().mockResolvedValue(undefined),
                clearActiveParticipantTaskSession: vitest_1.vi.fn(),
                clearModeratorResponseTimeout: vitest_1.vi.fn(),
            },
            groupChatStorage: {
                loadGroupChat: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
                updateGroupChat: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
                updateParticipant: vitest_1.vi.fn().mockResolvedValue(createMockGroupChat()),
            },
            sessionRecovery: {
                needsSessionRecovery: vitest_1.vi.fn().mockReturnValue(false),
                initiateSessionRecovery: vitest_1.vi.fn().mockResolvedValue(true),
            },
            outputBuffer: {
                appendToGroupChatBuffer: vitest_1.vi.fn().mockReturnValue(100),
                getGroupChatBufferedOutput: vitest_1.vi.fn().mockReturnValue('{"type":"text","text":"test output"}'),
                clearGroupChatBuffer: vitest_1.vi.fn(),
            },
            outputParser: {
                extractTextFromStreamJson: vitest_1.vi.fn().mockReturnValue('parsed response'),
                parseParticipantSessionId: vitest_1.vi.fn().mockReturnValue(null),
            },
            getProcessManager: () => mockProcessManager,
            getAgentDetector: () => ({
                detectAgents: vitest_1.vi.fn(),
            }),
            getWebServer: () => null,
            logger: {
                info: vitest_1.vi.fn(),
                error: vitest_1.vi.fn(),
                warn: vitest_1.vi.fn(),
                debug: vitest_1.vi.fn(),
            },
            debugLog: vitest_1.vi.fn(),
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
        (0, exit_listener_1.setupExitListener)(mockProcessManager, mockDeps);
    };
    (0, vitest_1.describe)('Event Registration', () => {
        (0, vitest_1.it)('should register the exit event listener', () => {
            setupListener();
            (0, vitest_1.expect)(mockProcessManager.on).toHaveBeenCalledWith('exit', vitest_1.expect.any(Function));
        });
    });
    (0, vitest_1.describe)('Regular Process Exit', () => {
        (0, vitest_1.it)('should forward exit event to renderer for non-group-chat sessions', () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('regular-session-123', 0);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:exit', 'regular-session-123', 0, undefined);
        });
        (0, vitest_1.it)('should forward the kill signal to the renderer when the process was signalled', () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('regular-session-123', 0, 9);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:exit', 'regular-session-123', 0, 9);
        });
        (0, vitest_1.it)('should remove power block for non-group-chat sessions', () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('regular-session-123', 0);
            (0, vitest_1.expect)(mockDeps.powerManager.removeBlockReason).toHaveBeenCalledWith('session:regular-session-123');
        });
    });
    (0, vitest_1.describe)('Group Chat Cross-Domain Containment', () => {
        // Regression: if a sessionId starts with GROUP_CHAT_PREFIX but does NOT
        // match either the moderator branch or the participant-parse branch,
        // the exit handler MUST drop it - never forwarding to process:exit,
        // never broadcasting to web clients, and never calling
        // cueEngine.notifyAgentCompleted. Otherwise a mis-shaped group-chat
        // sessionId leaks into the regular exit channel and fires Cue's
        // agent.completed subscriptions spuriously with group-chat provenance.
        (0, vitest_1.it)('drops unrecognized group-chat session exit without forwarding or notifying Cue', () => {
            const notifyAgentCompleted = vitest_1.vi.fn();
            const hasCompletionSubscribers = vitest_1.vi.fn().mockReturnValue(true);
            mockDeps = {
                ...mockDeps,
                isCueEnabled: () => true,
                getCueEngine: () => ({
                    notifyAgentCompleted,
                    hasCompletionSubscribers,
                }),
            };
            // parseParticipantSessionId returns null → participant branch skipped.
            // The sessionId has no "-moderator-" → moderator branch skipped.
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue(null);
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('group-chat-something-unrecognized', 0);
            (0, vitest_1.expect)(mockDeps.safeSend).not.toHaveBeenCalled();
            (0, vitest_1.expect)(notifyAgentCompleted).not.toHaveBeenCalled();
            (0, vitest_1.expect)(hasCompletionSubscribers).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('notifies Cue for regular (non-group-chat) session exit', () => {
            const notifyAgentCompleted = vitest_1.vi.fn();
            const hasCompletionSubscribers = vitest_1.vi.fn().mockReturnValue(true);
            mockDeps = {
                ...mockDeps,
                isCueEnabled: () => true,
                getCueEngine: () => ({
                    notifyAgentCompleted,
                    hasCompletionSubscribers,
                }),
            };
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('plain-session-xyz', 0);
            (0, vitest_1.expect)(mockDeps.safeSend).toHaveBeenCalledWith('process:exit', 'plain-session-xyz', 0, undefined);
            (0, vitest_1.expect)(notifyAgentCompleted).toHaveBeenCalledWith('plain-session-xyz', {
                status: 'completed',
                exitCode: 0,
            });
        });
        (0, vitest_1.it)('passes only status+exitCode to Cue (no stdout leakage path)', () => {
            // Defensive: the exit-listener call shape is the load-bearing
            // invariant behind the "no stdout fallback" audit in cue-engine.ts.
            // If this test fails because someone added a stdout field, the
            // corresponding cue-completion-chains regression test must also be
            // updated.
            const notifyAgentCompleted = vitest_1.vi.fn();
            const hasCompletionSubscribers = vitest_1.vi.fn().mockReturnValue(true);
            mockDeps = {
                ...mockDeps,
                isCueEnabled: () => true,
                getCueEngine: () => ({
                    notifyAgentCompleted,
                    hasCompletionSubscribers,
                }),
            };
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('plain-session-xyz', 1);
            (0, vitest_1.expect)(notifyAgentCompleted).toHaveBeenCalledTimes(1);
            const [, completionData] = notifyAgentCompleted.mock.calls[0];
            (0, vitest_1.expect)(Object.keys(completionData).sort()).toEqual(['exitCode', 'status']);
            (0, vitest_1.expect)(completionData.stdout).toBeUndefined();
        });
    });
    (0, vitest_1.describe)('Participant Exit', () => {
        (0, vitest_1.beforeEach)(() => {
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue({
                groupChatId: 'test-chat-123',
                participantName: 'TestAgent',
            });
        });
        (0, vitest_1.it)('should parse and route participant response on exit', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.routeAgentResponse).toHaveBeenCalledWith('test-chat-123', 'TestAgent', 'parsed response', vitest_1.expect.anything());
            });
        });
        (0, vitest_1.it)('should mark participant as responded after successful routing', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.markParticipantResponded).toHaveBeenCalledWith('test-chat-123', 'TestAgent');
            });
        });
        // The room being finished and synthesis being able to run are two
        // different facts. When they were gated on one condition, a missing
        // process manager or agent detector skipped the state clear along with
        // the spawn, and the room stayed on 'agent-working' forever - which the
        // quit dialog then reported as a running group chat.
        (0, vitest_1.it)('settles the room to idle when it is the last participant but synthesis cannot run', async () => {
            mockDeps.groupChatRouter.markParticipantResponded.mockReturnValue(true);
            mockDeps.getAgentDetector = (() => undefined);
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.settleGroupChatToIdle).toHaveBeenCalledWith('test-chat-123');
            });
            (0, vitest_1.expect)(mockDeps.groupChatRouter.spawnModeratorSynthesis).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('still spawns synthesis, and does not settle, when it can run', async () => {
            mockDeps.groupChatRouter.markParticipantResponded.mockReturnValue(true);
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.spawnModeratorSynthesis).toHaveBeenCalled();
            });
            // Synthesis owns the room from here; settling now would clear the
            // state while the moderator is about to start thinking.
            (0, vitest_1.expect)(mockDeps.groupChatRouter.settleGroupChatToIdle).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('does not settle the room while other participants are still pending', async () => {
            mockDeps.groupChatRouter.markParticipantResponded.mockReturnValue(false);
            mockDeps.getAgentDetector = (() => undefined);
            setupListener();
            const handler = eventHandlers.get('exit');
            handler?.('group-chat-test-chat-123-participant-TestAgent-abc123', 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.markParticipantResponded).toHaveBeenCalled();
            });
            (0, vitest_1.expect)(mockDeps.groupChatRouter.settleGroupChatToIdle).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should clear output buffer after processing', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.outputBuffer.clearGroupChatBuffer).toHaveBeenCalledWith(sessionId);
            });
        });
        (0, vitest_1.it)('should not route when buffered output is empty', async () => {
            mockDeps.outputBuffer.getGroupChatBufferedOutput = vitest_1.vi.fn().mockReturnValue('');
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            // Give async operations time to complete
            await new Promise((resolve) => setTimeout(resolve, 50));
            (0, vitest_1.expect)(mockDeps.groupChatRouter.routeAgentResponse).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should not route when parsed text is empty', async () => {
            mockDeps.outputParser.extractTextFromStreamJson = vitest_1.vi.fn().mockReturnValue('   ');
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            // Give async operations time to complete
            await new Promise((resolve) => setTimeout(resolve, 50));
            (0, vitest_1.expect)(mockDeps.groupChatRouter.routeAgentResponse).not.toHaveBeenCalled();
        });
    });
    (0, vitest_1.describe)('Session Recovery', () => {
        (0, vitest_1.beforeEach)(() => {
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue({
                groupChatId: 'test-chat-123',
                participantName: 'TestAgent',
            });
            mockDeps.sessionRecovery.needsSessionRecovery = vitest_1.vi.fn().mockReturnValue(true);
        });
        (0, vitest_1.it)('should initiate session recovery when needed', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.sessionRecovery.initiateSessionRecovery).toHaveBeenCalledWith('test-chat-123', 'TestAgent');
            });
        });
        (0, vitest_1.it)('should respawn participant after recovery initiation', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.respawnParticipantWithRecovery).toHaveBeenCalledWith('test-chat-123', 'TestAgent', vitest_1.expect.anything(), vitest_1.expect.anything());
            });
        });
        (0, vitest_1.it)('should clear buffer before initiating recovery', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.outputBuffer.clearGroupChatBuffer).toHaveBeenCalledWith(sessionId);
            });
        });
        (0, vitest_1.it)('should not mark participant as responded when recovery succeeds', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            // Wait for async operations
            await new Promise((resolve) => setTimeout(resolve, 50));
            // When recovery succeeds, markParticipantResponded should NOT be called
            // because the recovery spawn will handle that
            (0, vitest_1.expect)(mockDeps.groupChatRouter.markParticipantResponded).not.toHaveBeenCalled();
        });
        (0, vitest_1.it)('should mark participant as responded when recovery fails', async () => {
            mockDeps.groupChatRouter.respawnParticipantWithRecovery = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('Recovery failed'));
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.markParticipantResponded).toHaveBeenCalledWith('test-chat-123', 'TestAgent');
            });
        });
        (0, vitest_1.it)('should emit recovery system message when recovery starts', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitMessage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                    from: 'system',
                    content: vitest_1.expect.stringContaining('Creating a new session'),
                }));
            });
        });
        (0, vitest_1.it)('should emit failure message when recovery fails', async () => {
            mockDeps.groupChatRouter.respawnParticipantWithRecovery = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('Recovery failed'));
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitMessage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                    from: 'system',
                    content: vitest_1.expect.stringContaining('Failed to create new session'),
                }));
            });
        });
    });
    (0, vitest_1.describe)('Moderator Exit', () => {
        (0, vitest_1.it)('should route moderator response on exit', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.routeModeratorResponse).toHaveBeenCalledWith('test-chat-123', 'parsed response', vitest_1.expect.anything(), vitest_1.expect.anything(), false);
            });
        });
        (0, vitest_1.it)('should clear moderator buffer after processing', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.outputBuffer.clearGroupChatBuffer).toHaveBeenCalledWith(sessionId);
            });
        });
        (0, vitest_1.it)('should handle synthesis sessions correctly', async () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-synthesis-1234567890';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.routeModeratorResponse).toHaveBeenCalled();
            });
        });
        (0, vitest_1.it)('should clear moderator response timeout on exit', () => {
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            (0, vitest_1.expect)(mockDeps.groupChatRouter.clearModeratorResponseTimeout).toHaveBeenCalledWith('test-chat-123');
        });
        (0, vitest_1.it)('should emit system message and idle when moderator exits with no buffered output', async () => {
            mockDeps.outputBuffer.getGroupChatBufferedOutput = vitest_1.vi.fn().mockReturnValue(undefined);
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitMessage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                from: 'system',
                content: vitest_1.expect.stringContaining('exited without producing output'),
            }));
            (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitStateChange).toHaveBeenCalledWith('test-chat-123', 'idle');
        });
        (0, vitest_1.it)('should emit system message and idle when moderator output parses to empty string', async () => {
            mockDeps.outputParser.extractTextFromStreamJson = vitest_1.vi.fn().mockReturnValue('   ');
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitMessage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                    from: 'system',
                    content: vitest_1.expect.stringContaining('no visible output'),
                }));
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitStateChange).toHaveBeenCalledWith('test-chat-123', 'idle');
            });
        });
        (0, vitest_1.it)('should emit system message and idle when moderator response processing fails', async () => {
            mockDeps.groupChatStorage.loadGroupChat = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('Storage unavailable'));
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-moderator-1234567890';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitMessage).toHaveBeenCalledWith('test-chat-123', vitest_1.expect.objectContaining({
                    from: 'system',
                    content: vitest_1.expect.stringContaining('Failed to process moderator response'),
                }));
                (0, vitest_1.expect)(mockDeps.groupChatEmitters.emitStateChange).toHaveBeenCalledWith('test-chat-123', 'idle');
            });
        });
    });
    (0, vitest_1.describe)('Error Handling', () => {
        (0, vitest_1.beforeEach)(() => {
            mockDeps.outputParser.parseParticipantSessionId = vitest_1.vi.fn().mockReturnValue({
                groupChatId: 'test-chat-123',
                participantName: 'TestAgent',
            });
        });
        (0, vitest_1.it)('should log error when routing fails', async () => {
            mockDeps.groupChatRouter.routeAgentResponse = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('Route failed'));
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.logger.error).toHaveBeenCalled();
            });
        });
        (0, vitest_1.it)('should attempt fallback parsing when primary parsing fails', async () => {
            // First call throws, second call (fallback) succeeds
            mockDeps.outputParser.extractTextFromStreamJson = vitest_1.vi
                .fn()
                .mockImplementationOnce(() => {
                throw new Error('Parse error');
            })
                .mockReturnValueOnce('fallback parsed response');
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                // Should have been called twice: once with agentType, once without (fallback)
                (0, vitest_1.expect)(mockDeps.outputParser.extractTextFromStreamJson).toHaveBeenCalledTimes(2);
            });
        });
        (0, vitest_1.it)('should still mark participant as responded after routing error', async () => {
            mockDeps.groupChatRouter.routeAgentResponse = vitest_1.vi
                .fn()
                .mockRejectedValue(new Error('Route failed'));
            mockDeps.outputParser.extractTextFromStreamJson = vitest_1.vi
                .fn()
                .mockReturnValueOnce('parsed response')
                .mockReturnValueOnce('fallback response');
            setupListener();
            const handler = eventHandlers.get('exit');
            const sessionId = 'group-chat-test-chat-123-participant-TestAgent-abc123';
            handler?.(sessionId, 0);
            await vitest_1.vi.waitFor(() => {
                (0, vitest_1.expect)(mockDeps.groupChatRouter.markParticipantResponded).toHaveBeenCalledWith('test-chat-123', 'TestAgent');
            });
        });
    });
});
