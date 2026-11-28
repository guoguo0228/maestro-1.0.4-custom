'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { openArchive } = require('./read-asar.cjs');
const { paths, transform } = require('./patch.cjs');
const build = require('./test-build.cjs').openTestBuild();
const membership = build.membership;
const read = key => build.read(paths[key]);

function declaration(source, name) {
    const regex = new RegExp('^(?:async )?function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?^\\}', 'm');
    const match = source.match(regex);
    assert.ok(match, name);
    return match[0];
}

function compile(source, names, bindings) {
    return Function(...Object.keys(bindings), source + '\nreturn {' + names.join(',') + '}')(...Object.values(bindings));
}

// Exercise the installed code paths with an isolated Electron bridge and directory.
// No test can reach a provider. Missing mocks (including any attempt to send a prompt) throw.
async function roomFixture(t) {
    const dir = await fs.mkdtemp(path.join(__dirname, '.membership-test-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const sessions = [
        {id:'id-c',name:'Codex',toolType:'codex',cwd:dir,customModel:'source-model'},
        {id:'id-a',name:'Antigravity',toolType:'antigravity',cwd:dir},
        {id:'id-d',name:'DeepSeek Harness',toolType:'deepseek-harness',cwd:dir},
        {id:'id-other',name:'Codex',toolType:'codex',cwd:dir},
        {id:'id-term',name:'Terminal',toolType:'terminal',cwd:dir}
    ];
    const logger = {logger:{debug(){},info(){},warn(){}}};
    const uuid = {v4:randomUUID};
    const flags = {disabled:false};
    const queue = compile(declaration(build.read('dist/shared/keyedWriteQueue.js'),'createKeyedWriteQueue'),['createKeyedWriteQueue'],{});
    const jsonUtils = {};
    Function('exports', build.read('dist/shared/jsonUtils.js'))(jsonUtils);
    const atomicStore = {};
    Function('exports', 'require', build.read('dist/main/utils/atomic-json-store.js'))(atomicStore, key => {
        if (key === '../../shared/keyedWriteQueue') return queue;
        if (key === '../../shared/jsonUtils') return jsonUtils;
        if (key === 'fs/promises') return fs;
        throw Error('Unexpected file-store dependency: ' + key);
    });
    const storageNames = ['createGroupChat','validateGroupWorkspace','getGroupChatDir','getMetadataPath','getImagesDir','getLogPath','sanitizeChatName','addParticipantToChat','updateGroupChat','updateParticipant','loadGroupChat'];
    const storage = compile(storageNames.map(key => declaration(read('storage'),key)).join('\n'),storageNames, {
        fs, path, uuid_1:uuid, capabilities_1:{hasCapability:()=>true}, require:()=>membership, getGroupChatsDir:()=>dir,
        enqueueWrite:queue.createKeyedWriteQueue().enqueue, atomic_json_store_1:atomicStore
    });
    const modSource = build.read('dist/main/group-chat/group-chat-moderator.js');
    const moderator = compile(['spawnModerator','isModeratorActive'].map(key=>declaration(modSource,key)).join('\n'),['spawnModerator','isModeratorActive'],{
        os:require('node:os'),activeModeratorSessions:new Map(),LOG_CONTEXT:'test', logger_1:logger,
        touchSession(){},group_chat_storage_1:storage
    });
    const agent = compile(declaration(read('agent'),'addParticipant'),['addParticipant'],{
        uuid_1:uuid,logger_1:logger,group_chat_storage_1:storage,group_chat_moderator_1:moderator,
        require:()=>membership,recentlyRemovedParticipants:new Set(),getParticipantKey:(id,n)=>id+':'+n
    });
    const events = [], system = [];
    const emitters = {emitParticipantsChanged:(id,p)=>events.push({id,participants:p})};
    const routerNames = ['addParticipantFromSession','addParticipantByAgentId','backfillParticipantSourceIds'];
    const router = compile(routerNames.map(key=>declaration(read('router'),key)).join('\n'),routerNames,{
        group_chat_storage_1:storage,group_chat_agent_1:agent,getSessionsCallback:()=>sessions,getAgentConfigCallback:()=>({}),
        getCustomEnvVarsCallback:()=>({}),sshStore:null,groupChat_1:{groupChatEmitters:emitters}, logger_1:logger,LOG_CONTEXT:'test',
        group_chat_types_1:{getMentionNameForContext:n=>n,findAgentForParticipantName:(n,all)=>all.filter(s=>s.name===n).length===1?all.find(s=>s.name===n):undefined},
        announceToChat:async(id,p,content)=>{system.push({id,content});await fs.appendFile(p,content+'\n');}
    });
    const handlers = new Map(), invocations = [];
    const register = read('handlers').split('function registerGroupChatHandlers(deps) {')[1].split('    // List all group chats')[0];
    const {install} = compile('function install(deps){'+register+'\n}', ['install'], {
        require:()=>membership, exports:{groupChatEmitters:emitters},
        keyedWriteQueue_1:queue, safe_send_1:{createSafeSend:()=>()=>{}},logger_1:logger,LOG_CONTEXT:'test',
        electron_1:{ipcMain:{handle:(channel,fn)=>handlers.set(channel,fn)}}, ipcHandler_1:{withIpcErrorLogging:(opts,fn)=>fn},
        handlerOpts:()=>({}), group_chat_storage_1:storage,group_chat_router_1:router,group_chat_moderator_1:moderator,
        areGroupChatProviderProcessesDisabled:()=>flags.disabled,assertGroupChatProviderProcessesEnabled:()=>{if(flags.disabled)throw Error('当前模式不支持启动智能体');}
    });
    install({getProcessManager:()=>({}),getAgentDetector:()=>({})});
    const api = compile(declaration(read('preload'),'createGroupChatApi'),['createGroupChatApi'],{
        import_electron14:{ipcRenderer:{invoke:(channel,...args)=>{
            invocations.push([channel,...args]);return handlers.get(channel)(...args);
        }}}
    }).createGroupChatApi();
    return {dir,sessions,storage,moderator,agent,router,api,flags,events,system,invocations};
}

test('archive patch is deterministic and all nine selected build files parse', t=>{
    const ar = openArchive(process.env.MAESTRO_TEST_BASE_ASAR);
    t.after(()=>ar.close());
    const output = transform(ar.read);
    const second = transform(ar.read);
    assert.deepEqual(output,second);
    assert.equal(output.size,9);
    for(const p of output.keys()){
        const text=build.read(p);
        const check=spawnSync(process.execPath,['--input-type='+ (p.includes('/renderer/')?'module':'commonjs'),'--check'],{input:text,encoding:'utf8'});
        assert.equal(check.status,0,p+'\n'+check.stderr);
    }
    const drifted = p=>p===paths.preload?ar.read(p).replace('...workspacePath === void 0','...changed === void 0'):ar.read(p);
    assert.throws(()=>transform(drifted),/exactly one/);
    const sharedFile = p=>p===paths.index?'// concurrent feature 1\n'+ar.read(p):ar.read(p);
    assert.ok(transform(sharedFile).get(paths.index).startsWith('// concurrent feature 1\n'));
});

test('actual preload/create handler preserves positions 5 and 6, initial partial successes and disk state',async t=>{
    const f=await roomFixture(t);
    const requested=['id-c','id-c','deleted','id-other','id-term','id-a','id-d'];
    const chat=await f.api.create('新群','codex',{},false,undefined,requested);
    assert.deepEqual(f.invocations[0].slice(5),[undefined,requested]);
    assert.equal(chat.requireIdleParticipants,false);
    assert.equal(chat.workspacePath,undefined);
    assert.ok(chat.moderatorSessionId);
    const report=chat.initialParticipantResult;
    assert.deepEqual(report.results.map(x=>x.status),['added','failed','failed','failed','added','added']);
    assert.match(report.results[2].error,/同名/);
    assert.equal(chat.participants.length,3);
    assert.ok(chat.participants.every(p=>p.sessionId && p.sourceSessionId && !p.agentSessionId && !p.customModel));
    assert.equal(f.system.length,3);
    const saved=await f.storage.loadGroupChat(chat.id);
    assert.equal(saved.initialParticipantResult,undefined);
    assert.deepEqual(saved.participants,chat.participants);
    assert.deepEqual(f.events.at(-1).participants,chat.participants);
    const other=await f.api.create('有目录','codex',undefined,true,f.dir,['id-a']);
    assert.equal(other.workspacePath,f.dir);
    const legacy=await f.api.create('旧签名','codex',undefined,true);
    assert.equal(f.invocations.at(-1).length,5);
    assert.deepEqual(legacy.participants,[]);
    assert.ok(!('initialParticipantResult' in legacy));
    const oldWorkspace=await f.api.create('仅工作区','codex',undefined,true,f.dir);
    assert.equal(f.invocations.at(-1).length,6);
    assert.equal(oldWorkspace.workspacePath,f.dir);
    assert.deepEqual((await f.api.addParticipantsByAgentIds(chat.id,'id-c')).results.map(x=>x.status),['alreadyMember']);
    assert.equal(f.system.length,4);
    assert.deepEqual(f.events.at(-1).participants,chat.participants);
    await assert.rejects(()=>f.api.addParticipantsByAgentIds('../', 'id-c'),/群聊 ID/);
    const before=await fs.readdir(f.dir);
    await assert.rejects(()=>f.api.create('非法','codex',undefined,true,undefined,{}),/有效/);
    await assert.rejects(()=>f.api.create('非法目录','codex',undefined,true,'relative',['id-c']),/绝对路径/);
    assert.deepEqual(await fs.readdir(f.dir),before);
});

test('concurrent CLI / desktop add and mention use atomic source identity and announce once',async t=>{
    const f=await roomFixture(t);
    const chat=await f.api.create('并发','codex');
    const result=await Promise.all([
        f.router.addParticipantByAgentId(chat.id,'id-c',{}),
        f.router.addParticipantByAgentId(chat.id,'id-c',{}),
        f.api.addParticipantsByAgentIds(chat.id,'id-c')
    ]);
    assert.equal(f.system.length,1);
    assert.equal((await f.storage.loadGroupChat(chat.id)).participants.length,1);
    assert.equal(result.filter(v=>v.alreadyMember===false || v.results?.[0].status==='added').length,1);
    await assert.rejects(()=>f.router.addParticipantFromSession(chat.id,f.sessions[3],{}),/同名/);
    const other=await f.api.create('同名并行','codex');
    const race=await Promise.allSettled(['id-c','id-other'].map(id=>f.router.addParticipantByAgentId(other.id,id,{})));
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
    assert.match(String(race.find(r=>r.status==='rejected').reason),/同名/);
    assert.equal(f.system.filter(e=>e.id===other.id).length,1);
    f.sessions[0].name='已改名';
    const renamed=await f.api.addParticipantsByAgentIds(chat.id,'id-c');
    assert.equal(renamed.results[0].status,'alreadyMember');
    assert.equal((await f.storage.loadGroupChat(chat.id)).participants[0].name,'Codex');
});

test('failed moderator registration keeps the created room and permits retry; legacy member retains local overrides',async t=>{
    const f=await roomFixture(t);
    f.flags.disabled=true;
    const chat=await f.api.create('重试','codex',undefined,true,undefined,['id-d']);
    assert.equal(chat.initialParticipantResult.results[0].status,'failed');
    assert.ok(await f.storage.loadGroupChat(chat.id));
    f.flags.disabled=false;
    const retry=await f.api.addParticipantsByAgentIds(chat.id,'id-d');
    assert.equal(retry.results[0].status,'added');
    const old={name:'Antigravity',sessionId:'legacy-record',agentId:'antigravity',customModel:'room-override',customEffort:'high'};
    await f.storage.addParticipantToChat(chat.id,old);
    const resolve=await f.api.addParticipantsByAgentIds(chat.id,'id-a');
    assert.equal(resolve.results[0].status,'alreadyMember');
    const saved=(await f.storage.loadGroupChat(chat.id)).participants.find(p=>p.name===old.name);
    assert.deepEqual(saved,{...old,sourceSessionId:'id-a'});
    assert.equal(f.system.length,1);
});

test('persisted add with failed notification is reported as present; refresh errors retain confirmed successes',async ()=>{
    const member={name:'Codex',sourceSessionId:'one',sessionId:'stored-id'};
    const chat={id:'room',participants:[]};
    const deps={prepare:async()=>({}), emit(){},
        addById:async()=>{throw Error('系统通知写入失败');},
        load:async()=>({...chat,participants:[member]})};
    const notice=await membership.addSelected(chat,['one'],deps);
    assert.equal(notice.report.results[0].status,'alreadyMember');
    assert.match(notice.report.results[0].warning,/系统通知写入失败/);
    const refresh=await membership.addSelected(chat,['one'],{...deps,
        addById:async()=>({participant:member,alreadyMember:false}),load:async()=>{throw Error('暂时无法读取');}});
    assert.deepEqual(refresh.chat.participants,[member]);
    assert.equal(refresh.report.refreshError,'暂时无法读取');
});
test.after(()=>build.close());

