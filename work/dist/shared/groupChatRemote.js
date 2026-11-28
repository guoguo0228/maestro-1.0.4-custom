"use strict";
/**
 * @file groupChatRemote.ts
 * @description Wire shapes and pure helpers for driving a group chat from outside
 * the desktop window (maestro-cli and the web/mobile client, over the WebSocket
 * bridge). The renderer answers these requests; main only relays them.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.toRemoteGroupChatState = toRemoteGroupChatState;
exports.withParticipantMentions = withParticipantMentions;
const group_chat_types_1 = require("./group-chat-types");
function toRemoteGroupChatState(chat, state, messages = []) {
    return {
        id: chat.id,
        topic: chat.name,
        participants: chat.participants.map((p) => ({
            sessionId: p.sessionId,
            name: p.name,
            toolType: p.agentId,
        })),
        messages: messages.map((m, index) => ({
            id: `${m.timestamp}-${index}`,
            participantId: m.from,
            participantName: m.from,
            content: m.content,
            timestamp: Date.parse(m.timestamp) || 0,
            role: m.from === 'user' ? 'user' : 'assistant',
        })),
        isActive: state !== 'idle',
        state,
        moderatorAgentId: chat.moderatorAgentId,
        archived: chat.archived,
    };
}
/**
 * Build the opening message for a remotely started chat: every participant
 * the body does not already @mention is mentioned up front, because a mention
 * is what makes the router add an agent (with its SSH, custom args and env)
 * to the chat.
 */
function withParticipantMentions(body, participantNames) {
    const mentioned = (0, group_chat_types_1.extractAllMentions)(body, participantNames);
    const missing = participantNames.filter((name) => !mentioned.some((m) => (0, group_chat_types_1.mentionMatches)(m, name)));
    if (missing.length === 0)
        return body;
    const prefix = missing.map((name) => `@${(0, group_chat_types_1.normalizeMentionName)(name)}`).join(' ');
    return `${prefix}\n\n${body}`;
}
