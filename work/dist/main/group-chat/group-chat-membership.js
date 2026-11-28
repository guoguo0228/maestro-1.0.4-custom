'use strict';

// This module is copied to dist/main/group-chat/group-chat-membership.js.
function sourceIds(value, allowSingle = false) {
    const ids = allowSingle && typeof value === 'string' ? [value] : value;
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim())) {
        throw new Error('请选择有效的 Maestro 智能体。');
    }
    return [...new Set(ids)];
}

function validateChatId(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('群聊 ID 无效。');
}

// Called INSIDE the existing per-chat metadata write queue as well as on read paths.
function findExisting(members, name, sourceId) {
    const linked = sourceId && members.find(m => m.sourceSessionId === sourceId);
    if (linked) return linked;
    const namesake = members.find(m => m.name === name);
    if (namesake && sourceId && namesake.sourceSessionId !== sourceId) {
        throw new Error('群内已有同名成员「' + name + '」。请先重命名其中一个智能体，再添加。');
    }
    return namesake;
}

function readableError(error) {
    const text = String(error?.message || error);
    if (text.startsWith('No agent with ID ')) return '该智能体已不存在，请刷新列表。';
    if (text.includes('is a terminal agent')) return '纯终端会话无法加入群聊。';
    if (text.includes('Agent list is not available')) return '智能体列表尚未就绪，请重试。';
    return text;
}

async function addSelected(chat, ids, { prepare, addById, load, emit }) {
    const results = [];
    const confirmed = new Map(chat.participants.map(member => [member.sessionId, member]));
    let context;
    let unavailable;
    try {
        context = await prepare(chat);
    } catch (error) {
        unavailable = readableError(error);
    }
    for (const id of ids) {
        try {
            if (unavailable) throw new Error(unavailable);
            const { participant, alreadyMember } = await addById(chat.id, id, context);
            confirmed.set(participant.sessionId, participant);
            results.push({ id, name: participant.name, status: alreadyMember ? 'alreadyMember' : 'added' });
        } catch (error) {
            results.push({ id, status: 'failed', error: readableError(error) });
        }
    }
    // A failed UI refresh must not make a successfully created room look uncreated.
    let latest = chat;
    let refreshError;
    try {
        latest = await load(chat.id);
        if (!latest) throw new Error('群聊已被删除。');
        // A GUID add can commit metadata before a subsequent log write fails.
        // Report the durable membership and keep the notification failure visible.
        for (const row of results) {
            if (row.status !== 'failed') continue;
            const member = latest.participants.find(candidate => candidate.sourceSessionId === row.id);
            if (member) {
                row.status = 'alreadyMember';
                row.name = member.name;
                row.warning = '成员已在群内，后续操作未完成：' + row.error;
                delete row.error;
            }
        }
        // Normal additions already broadcast via addParticipantFromSession. Reconcile
        // even on an idempotent retry, for a client that missed the earlier event.
        if (!results.some(r => r.status === 'added')) emit(chat.id, latest.participants);
    } catch (error) {
        if (!latest || latest === chat) latest = { ...chat, participants: [...confirmed.values()] };
        refreshError = readableError(error);
    }
    return { chat: latest, report: { results, ...(refreshError && { refreshError }) } };
}

module.exports = { sourceIds, validateChatId, findExisting, addSelected };

