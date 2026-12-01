"use strict";
/**
 * Tests for the Group Chat liveness listener.
 *
 * This listener is the only thing that re-arms the router's per-turn silence
 * budgets, so its wiring IS the fix: miss an event here and the budget silently
 * degrades back into the wall-clock timeout that killed working participants.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const noteGroupChatActivity = vitest_1.vi.fn();
vitest_1.vi.mock('../../group-chat/group-chat-router', () => ({
    noteGroupChatActivity: (sessionId) => noteGroupChatActivity(sessionId),
}));
const group_chat_liveness_listener_1 = require("../group-chat-liveness-listener");
const agent_liveness_1 = require("../../utils/agent-liveness");
const MODERATOR_SESSION = 'group-chat-abc-moderator-1';
const PARTICIPANT_SESSION = 'group-chat-abc-participant-rc-1';
(0, vitest_1.describe)('Group Chat liveness listener', () => {
    let handlers;
    let processManager;
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        handlers = new Map();
        processManager = {
            on: vitest_1.vi.fn((event, handler) => {
                handlers.set(event, handler);
            }),
        };
        (0, group_chat_liveness_listener_1.setupGroupChatLivenessListener)(processManager);
    });
    // `data` alone is a hard deadline for stream-json agents, which emit nothing
    // on it until the turn is completely finished.
    (0, vitest_1.it)('subscribes to every shared liveness event plus raw-stdout', () => {
        for (const event of agent_liveness_1.AGENT_LIVENESS_EVENTS) {
            (0, vitest_1.expect)(handlers.has(event)).toBe(true);
        }
        (0, vitest_1.expect)(handlers.has('raw-stdout')).toBe(true);
    });
    vitest_1.it.each([...agent_liveness_1.AGENT_LIVENESS_EVENTS, 'raw-stdout'])('reports a participant turn as alive on %s', (event) => {
        handlers.get(event)?.(PARTICIPANT_SESSION, 'chunk');
        (0, vitest_1.expect)(noteGroupChatActivity).toHaveBeenCalledWith(PARTICIPANT_SESSION);
    });
    (0, vitest_1.it)('reports a moderator turn as alive too', () => {
        handlers.get('raw-stdout')?.(MODERATOR_SESSION, 'chunk');
        (0, vitest_1.expect)(noteGroupChatActivity).toHaveBeenCalledWith(MODERATOR_SESSION);
    });
    (0, vitest_1.it)('ignores sessions that are not group chats', () => {
        handlers.get('raw-stdout')?.('some-agent-session-ai-1', 'chunk');
        handlers.get('data')?.('another-session', 'chunk');
        (0, vitest_1.expect)(noteGroupChatActivity).not.toHaveBeenCalled();
    });
});
