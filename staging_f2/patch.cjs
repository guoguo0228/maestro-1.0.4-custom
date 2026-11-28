'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { openArchive } = require('./read-asar.cjs');

const paths = {
    handlers: 'dist/main/ipc/handlers/groupChat.js',
    router: 'dist/main/group-chat/group-chat-router.js',
    agent: 'dist/main/group-chat/group-chat-agent.js',
    storage: 'dist/main/group-chat/group-chat-storage.js',
    preload: 'dist/main/preload.js',
    index: 'dist/renderer/assets/index-Bvvul4zH.js',
    modal: 'dist/renderer/assets/Modal-MwE3lmzN.js',
    membership: 'dist/main/group-chat/group-chat-membership.js',
    picker: 'dist/renderer/assets/group-chat-members.mjs',
};

function edit(file, original, edits) {
    let text = original;
    for (const [before, after] of edits) {
        const first = text.indexOf(before);
        if (first < 0 || text.indexOf(before, first + before.length) >= 0) {
            throw new Error(file + ': expected exactly one occurrence of ' + before.slice(0, 100));
        }
        text = text.slice(0, first) + after + text.slice(first + before.length);
    }
    return text;
}

const bindings = `    const membership = require("../../group-chat/group-chat-membership");
    const roster = {
        load: group_chat_storage_1.loadGroupChat,
        async prepare(chat) {
            assertGroupChatProviderProcessesEnabled();
            const manager = getProcessManager();
            if (!manager) throw new Error('进程管理器尚未就绪，请重试。');
            if (!group_chat_moderator_1.isModeratorActive(chat.id)) {
                await group_chat_moderator_1.spawnModerator(chat, manager);
            }
            return { manager, detector: getAgentDetector() ?? undefined };
        },
        addById: (id, sourceId, ctx) => group_chat_router_1.addParticipantByAgentId(id, sourceId, ctx.manager, ctx.detector),
        emit: (id, members) => exports.groupChatEmitters.emitParticipantsChanged?.(id, members),
    };
    electron_1.ipcMain.handle('groupChat:addParticipantsByAgentIds', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('addParticipantsByAgentIds'), async (id, sources) => {
        membership.validateChatId(id);
        const ids = membership.sourceIds(sources, true);
        return roomSetup.enqueue(id, async () => {
            const chat = await roster.load(id);
            if (!chat) throw new Error('群聊已不存在。');
            const { report } = await membership.addSelected(chat, ids, roster);
            return report;
        });
    }));
`;
const jsx = '(0,$.jsx)';
const drawerChildren = 'g===`participants`?(0,$.jsxs)(`div`,{className:`flex-1 overflow-y-auto p-3 space-y-3`,children:[';
const renderWrappers = `function F2MemberList(props){return Q.createElement(F2List,{...props,React:Q,sessions:Y(s=>s.sessions)})}
function F2MemberModal(props){return Q.createElement(F2Dialog,{...props,React:Q,Modal:lp,Footer:wd,priority:Li.NEW_GROUP_CHAT,sessions:Y(s=>s.sessions),add:window.maestro.groupChat.addParticipantsByAgentIds})}
`;
const button = jsx + '(`button`,{type:`button`,className:`rounded border px-3 py-1.5 text-sm hover:bg-white/5`,style:{color:e.colors.accent,borderColor:e.colors.border},onClick:()=>setF2Room(t),children:`添加智能体`})';

function transform(read) {
    const output = new Map();
    function patch(key, edits) { output.set(paths[key], edit(paths[key], read(paths[key]), edits)); }
    patch('storage', [[
        'if (chat.participants.some((p) => p.name === participant.name)) {',
        'if (require("./group-chat-membership").findExisting(chat.participants, participant.name, participant.sourceSessionId)) {'
    ]]);
    patch('agent', [
        ['_customEnvVars, sessionOverrides, _sshStore) {', '_customEnvVars, sessionOverrides, _sshStore, withStatus = false) {'],
        ['chat.participants.find((p) => p.name === name || (!!sourceSessionId && p.sourceSessionId === sourceSessionId))', 'require("./group-chat-membership").findExisting(chat.participants, name, sourceSessionId)'],
        ['return existingParticipant;', 'return withStatus ? { participant: existingParticipant, alreadyMember: true } : existingParticipant;'],
        ['await (0, group_chat_storage_1.addParticipantToChat)(groupChatId, participant);',
            `const saved = await (0, group_chat_storage_1.addParticipantToChat)(groupChatId, participant);
    const stored = require("./group-chat-membership").findExisting(saved.participants, name, sourceSessionId);
    if (stored.sessionId !== sessionId) return withStatus ? { participant: stored, alreadyMember: true } : stored;`],
        ['    return participant;\n}', '    return withStatus ? { participant, alreadyMember: false } : participant;\n}']
    ]);
    patch('router', [
        ['async function addParticipantFromSession(groupChatId, session, processManager, agentDetector)', 'async function addParticipantFromSession(groupChatId, session, processManager, agentDetector, withStatus = false)'],
        ['const participant = await (0, group_chat_agent_1.addParticipant)(groupChatId, session.name', 'const result = await (0, group_chat_agent_1.addParticipant)(groupChatId, session.name'],
        ['}, sshStore ?? undefined);\n    // Emit participant changed event', '}, sshStore ?? undefined, true);\n    // Emit participant changed event'],
        ['    return participant;\n}\n/**\n * Add the agent with this exact GUID', '    return withStatus ? result : result.participant;\n}\n/**\n * Add the agent with this exact GUID'],
        ['const participant = await addParticipantFromSession(groupChatId, session, processManager, agentDetector);',
            `const result = await addParticipantFromSession(groupChatId, session, processManager, agentDetector, true);
    if (result.alreadyMember) return result;
    const participant = result.participant;`],
        ['(groupChatId, participant.name, { sourceSessionId: session.id });', '(groupChatId, participant.name, { sourceSessionId: session.id }, participant.sessionId);']
    ]);
    patch('handlers', [
        ['    // ========== Storage Handlers ==========', bindings + '    // ========== Storage Handlers =========='],
        ['async (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath) => {', 'async (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, initialParticipantIds) => {'],
        ['        const chat = await (0, group_chat_storage_1.createGroupChat)', '        const ids = initialParticipantIds === undefined ? [] : membership.sourceIds(initialParticipantIds);\n        const chat = await (0, group_chat_storage_1.createGroupChat)'],
        ['        // Initialize the moderator immediately', `        if (ids.length) {
            const { chat: updated, report } = await roomSetup.enqueue(chat.id, () => membership.addSelected(chat, ids, roster));
            return { ...updated, initialParticipantResult: report };
        }
        // Initialize the moderator immediately`]
    ]);
    patch('preload', [
        ['create: (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath) =>', 'create: (name, moderatorAgentId, moderatorConfig, requireIdleParticipants, workspacePath, initialParticipantIds) =>'],
        ['...workspacePath === void 0 ? [] : [workspacePath]', '...(initialParticipantIds !== undefined ? [workspacePath, initialParticipantIds] : workspacePath === undefined ? [] : [workspacePath])'],
        ['    addParticipant: (id, name, agentId, cwd)', '    addParticipantsByAgentIds: (id, sources) => import_electron14.ipcRenderer.invoke("groupChat:addParticipantsByAgentIds", id, sources),\n    addParticipant: (id, name, agentId, cwd)']
    ]);
    patch('index', [
        ['function nN(e){let{mode:t,theme:n,isOpen:r,onClose:i}=e,', 'import {MemberList as F2List,AddMembersDialog as F2Dialog} from "./group-chat-members.mjs";\n' + renderWrappers +
            'function nN(e){let[f2Ids,setF2Ids]=(0,Q.useState)([]);let{mode:t,theme:n,isOpen:r,onClose:i}=e,'],
        ['e.onCreate(o.trim(),M.selectedAgent,n,w,...m?[m]:[])', 'e.onCreate(o.trim(),M.selectedAgent,n,w,...f2Ids.length?[m||void 0,f2Ids]:m?[m]:[])'],
        ['[o,M.selectedAgent,N,t,e,a,w,m,h,v,u,i]', '[o,M.selectedAgent,N,t,e,a,w,m,h,v,u,i,f2Ids]'],
        ['(0,$.jsxs)(`div`,{className:`mb-6`,children:[(0,$.jsx)(ou,{id:`group-chat-workspace`',
            'V&&' + jsx + '(F2MemberList,{theme:n,selected:f2Ids,onChange:setF2Ids,title:`初始群聊成员`,disabled:u}),(0,$.jsxs)(`div`,{className:`mb-6`,children:[(0,$.jsx)(ou,{id:`group-chat-workspace`'],
        ['moderatorOnly:S=!1}){let C=pf(e=>e.participantLiveOutput)', 'moderatorOnly:S=!1}){let[f2Room,setF2Room]=(0,Q.useState)(null);(0,Q.useEffect)(()=>{setF2Room(null)},[t,g,o]);let C=pf(e=>e.participantLiveOutput)'],
        [drawerChildren, drawerChildren + button + ',f2Room===t&&' + jsx + '(F2MemberModal,{theme:e,groupChatId:t,members:n,onClose:()=>setF2Room(null)},t),'],
        ['`请主持人添加智能体。`', button]
    ]);
    patch('modal', [
        ['async(e,t,n,r,i)=>{let{setGroupChats:a}=X.getState(),{closeModal:o}=J.getState();try{let c=await window.maestro.groupChat.create(e,t,n,r,...i===void 0?[]:[i]);',
            'async(e,t,n,r,i,ids)=>{let{setGroupChats:a}=X.getState(),{closeModal:o}=J.getState();try{let {initialParticipantResult:report,...c}=await window.maestro.groupChat.create(e,t,n,r,...ids!==void 0?[i,ids]:i===void 0?[]:[i]);'],
        ['o(`newGroupChat`),s(c.id)}catch(e){if(i)throw e;',
            'o(`newGroupChat`),s(c.id);if(report){let message=f2FailureMessage(report,H.getState().sessions);if(message)B({type:`error`,title:`群聊已创建`,message:message+`。可在「群聊成员」中重试。`})}}catch(e){if(i||ids?.length)throw e;'],
        ['const __vite__mapDeps=', 'import {failureMessage as f2FailureMessage} from "./group-chat-members.mjs";\nconst __vite__mapDeps=']
    ]);
    output.set(paths.membership, fs.readFileSync(path.join(__dirname, 'group-chat-membership.cjs'), 'utf8'));
    output.set(paths.picker, fs.readFileSync(path.join(__dirname, 'group-chat-members.mjs'), 'utf8'));
    return output;
}

module.exports = { paths, transform };

// Phase 1 produces a path-preserving overlay inside this staging folder.
async function buildOverlay(args) {
    const {createHash} = require('node:crypto');
    const {BASE} = require('./read-asar.cjs');
    const digest = data => createHash('sha256').update(data).digest('hex');
    if (args.length && (args.length !== 2 || args[0] !== '--from')) {
        throw new Error('Usage: node patch.cjs [--from <input-tree>]');
    }
    const hash = createHash('sha256');
    for await (const block of fs.createReadStream(BASE)) hash.update(block);
    const baseSha256 = hash.digest('hex');
    if (baseSha256 !== '36dec3014a1af0009a7bd869c0ca30528b0b75a8d2d72407cc4f2aa8c5e91864') {
        throw new Error('1.0.4 基线 ASAR 的 SHA-256 不匹配。');
    }
    const archive = openArchive(BASE);
    try {
        const inputTree = args.length ? path.resolve(args[1]) : null;
        const originals = new Map();
        const output = transform(relative => {
            const original = inputTree ? fs.readFileSync(path.join(inputTree, relative), 'utf8') : archive.read(relative);
            originals.set(relative, original);
            return original;
        });
        const files = [];
        for (const [relative, content] of output) {
            if (!originals.has(relative) && inputTree && fs.existsSync(path.join(inputTree, relative))) {
                throw new Error('新增文件路径已存在：' + relative);
            }
            files.push({path: relative, inputSha256: originals.has(relative) ? digest(originals.get(relative)) : null, outputSha256: digest(content)});
        }
        for (const [relative, content] of output) {
            const target = path.join(__dirname, 'overlay', relative);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content);
        }
        fs.writeFileSync(path.join(__dirname,'overlay-manifest.json'), JSON.stringify({baseSha256, files}, null, 2) + '\n');
        console.log('Prepared ' + output.size + ' overlay files in staging_f2/overlay');
    } finally { archive.close(); }
}

if (require.main === module) buildOverlay(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});

